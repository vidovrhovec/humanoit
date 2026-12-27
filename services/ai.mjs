// OpenAI-compatible chat and image proxy. Keys stay in the local key store;
// the browser never sees them. Endpoints follow the OpenAI wire format:
// POST {endpoint}/chat/completions and POST {endpoint}/images/generations,
// both with a Bearer key. Any OpenAI-compatible provider works (OpenAI,
// OpenRouter, vLLM, llama.cpp server, Ollama's OpenAI layer, …).
import {keyStore} from './api-keys.mjs'
import {localAi} from './ai-local.mjs'

const limit=64*1024

// A validation failure carries a 400; a provider failure a 502.
class AiError extends Error{
  constructor(message,statusCode=400){super(message);this.statusCode=statusCode}
}

function base(value,field){
  const trimmed=typeof value==='string'?value.trim():''
  if(!trimmed)throw new AiError(field+' is not set — open Settings → AI providers.')
  let url
  try{url=new URL(trimmed)}catch{throw new AiError(field+' is not a valid URL.')}
  if(url.protocol!=='https:'&&url.protocol!=='http:')throw new AiError(field+' must be http(s).')
  return url.href.replace(/\/+$/,'')
}
function chatUrl(value){
  const trimmed=base(value,'AI chat endpoint')
  return /\/chat\/completions$/.test(trimmed)?trimmed:trimmed+'/chat/completions'
}
function imageUrl(value){
  const trimmed=base(value,'AI image endpoint')
  return /\/images\/generations$/.test(trimmed)?trimmed:trimmed+'/images/generations'
}

async function readBody(req){
  const chunks=[]
  let size=0
  for await(const chunk of req){
    size+=chunk.length
    if(size>limit)throw new AiError('Request too large.')
    chunks.push(chunk)
  }
  if(!chunks.length)throw new AiError('Expected a JSON body.')
  try{return JSON.parse(Buffer.concat(chunks).toString('utf8'))}
  catch{throw new AiError('Expected a JSON body.')}
}

export function createAiService(fetcher=fetch,store=keyStore(),hooks={}){
  async function post(url,key,body){
    const response=await fetcher(url,{
      method:'POST',
      headers:{'Content-Type':'application/json',Authorization:'Bearer '+key},
      body:JSON.stringify(body),
    })
    const text=await response.text()
    if(!response.ok)throw new AiError('Provider '+response.status+': '+text.slice(0,200),502)
    try{return JSON.parse(text)}
    catch{throw new AiError('Provider returned no JSON.',502)}
  }
  async function chat(messages){
    const data=store.read()
    if(!data.aiChatKey)throw new AiError('AI chat key is not set — open Settings → AI providers.')
    if(hooks.beforeChat)await hooks.beforeChat()
    try{
      const payload=await post(chatUrl(data.aiChatEndpoint),data.aiChatKey,
        {model:data.aiChatModel||'gpt-4o-mini',messages,temperature:0.4})
      const message=payload.choices?.[0]?.message
      if(!message)throw new AiError('Chat provider returned no message.',502)
      return {content:typeof message.content==='string'?message.content:'',toolCalls:message.tool_calls??[]}
    }finally{if(hooks.afterChat)await hooks.afterChat()}
  }
  // SDXL and gpt-image-1 are trained at 1024 px. Omitting `size` makes the
  // local sd-server fall back to 512, where SDXL collapses to silhouettes,
  // so always state the native square explicitly.
  const DEFAULT_SIZE='1024x1024'
  async function image(prompt,options={}){
    const data=store.read()
    if(!data.aiImageKey)throw new AiError('AI image key is not set — open Settings → AI providers.')
    if(hooks.beforeImage)await hooks.beforeImage()
    const size=/^\d{3,4}x\d{3,4}$/.test(options.size??'')?options.size:DEFAULT_SIZE
    try{
      const payload=await post(imageUrl(data.aiImageEndpoint),data.aiImageKey,
        {model:data.aiImageModel||'gpt-image-1',prompt,n:1,size})
      const first=payload.data?.[0]
      if(typeof first?.b64_json==='string')return 'data:image/png;base64,'+first.b64_json
      if(typeof first?.url==='string'){
        const response=await fetcher(first.url)
        const buffer=Buffer.from(await response.arrayBuffer())
        return 'data:image/png;base64,'+buffer.toString('base64')
      }
      throw new AiError('Image provider returned no image.',502)
    }finally{if(hooks.afterImage)await hooks.afterImage()}
  }
  return {chat,image}
}

export function aiMiddleware(service){
  return async(req,res)=>{
    res.setHeader('Cache-Control','no-store')
    res.setHeader('Content-Type','application/json')
    const fail=(code,error)=>{res.statusCode=code;res.end(JSON.stringify({error}))}
    try{
      const body=await readBody(req)
      if(req.url==='/chat'||req.url==='/'){
        const messages=Array.isArray(body.messages)
          ?body.messages.filter(message=>message&&typeof message.content==='string').slice(-40)
          :[]
        if(!messages.length)throw new AiError('Expected a messages array.')
        return res.end(JSON.stringify(await service.chat(messages)))
      }
      if(req.url==='/image'){
        if(typeof body.prompt!=='string'||!body.prompt.trim())throw new AiError('Expected a prompt.')
        return res.end(JSON.stringify({image:await service.image(body.prompt.trim(),{size:body.size})}))
      }
      fail(404,'Unknown AI request.')
    }catch(error){
      fail(error.statusCode??400,error.message??'AI request failed.')
    }
  }
}

function setup({middlewares}){
  middlewares.use('/api/humanoit/ai',aiMiddleware(createAiService(fetch,keyStore(),{
    // A local endpoint is started on demand so the first render also loads
    // the model; cloud endpoints skip the hook entirely.
    beforeChat:()=>localAi.load('chat'),
    afterChat:()=>localAi.touch('chat'),
    beforeImage:()=>localAi.load('image'),
    afterImage:()=>localAi.touch('image')})))
}
export const aiService={name:'humanoit-ai',configureServer:setup,configurePreviewServer:setup}
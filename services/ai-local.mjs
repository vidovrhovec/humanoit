// Local AI runtime manager. Ollama serves the chat model and the
// stable-diffusion.cpp server serves images, both under one user-owned
// directory. Install, model download, load and unload are tracked background
// jobs so the editor can drive them and the AI tab can show progress.
import {spawn} from 'node:child_process'
import {createWriteStream,existsSync,mkdirSync,readFileSync,readdirSync,renameSync} from 'node:fs'
import {homedir} from 'node:os'
import {join} from 'node:path'

export const CHAT_MODEL='qwen3:14b'
export const IMAGE_MODEL='sd_xl_base_1.0.safetensors'
const OLLAMA_URL='https://github.com/ollama/ollama/releases/download/v0.40.26/ollama-linux-amd64.tar.zst'
const SD_URL='https://github.com/leejet/stable-diffusion.cpp/releases/download/master-1352-400a530/sd-master-400a530-bin-Linux-Ubuntu-24.04-x86_64-cuda12.zip'
const SDXL_URL='https://huggingface.co/stabilityai/stable-diffusion-xl-base-1.0/resolve/main/sd_xl_base_1.0.safetensors'
export const CHAT_PORT=11434
export const IMAGE_PORT=8080

export function aiLocalPaths(home=process.env.HUMANOIT_AI_HOME||join(homedir(),'.local','share','humanoit-ai')){
  return {home,bin:join(home,'bin'),models:join(home,'models'),checkpoints:join(home,'models','checkpoints'),
    logs:join(home,'logs'),server:join(home,'sd','sd-server'),ollama:join(home,'bin','ollama')}
}

function fresh(name){return {name,phase:'idle',progress:0,note:'',error:null}}

export function createAiLocal({fetcher=fetch,spawner=spawn,paths=aiLocalPaths()}={}){
  const jobs=new Map(),children=new Map()
  const job=name=>jobs.get(name)??jobs.set(name,fresh(name)).get(name)
  const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))
  async function probe(url){
    try{const response=await fetcher(url,{signal:AbortSignal.timeout(2000)});return response.ok}
    catch{return false}
  }
  async function chatModels(){
    try{
      const response=await fetcher('http://127.0.0.1:'+CHAT_PORT+'/api/tags',{signal:AbortSignal.timeout(2000)})
      if(!response.ok)return []
      const body=await response.json()
      return (body.models??[]).map(entry=>entry.name)
    }catch{return []}
  }
  function start(name,command,args,env={}){
    const entry=job(name)
    entry.phase='running';entry.progress=0;entry.note='';entry.error=null
    mkdirSync(paths.logs,{recursive:true})
    const child=spawner(command,args,{cwd:paths.home,env:{...process.env,...env},stdio:['ignore','pipe','pipe']})
    children.set(name,child)
    child.stdout?.on('data',chunk=>{
      const text=String(chunk)
      const percent=text.match(/(\d{1,3})\s*%/)
      if(percent)entry.progress=Math.min(100,Number(percent[1]))
      entry.note=text.trim().split('\n').slice(-2).join(' | ').slice(0,200)
    })
    child.stderr?.on('data',chunk=>{entry.note=String(chunk).trim().split('\n').slice(-2).join(' | ').slice(0,200)})
    const closed=new Promise(resolve=>child.on('close',code=>{
      children.delete(name)
      entry.phase=code===0?'done':'failed'
      entry.note=code===0?'Finished.':'Exited with code '+code
      resolve(code)
    }))
    child.on('error',error=>{children.delete(name);entry.phase='failed';entry.error=error.message;entry.note=error.message})
    return {child,closed}
  }
  async function download(name,url,file){
    const entry=job(name)
    entry.phase='running';entry.progress=0;entry.error=null
    mkdirSync(join(file,'..'),{recursive:true})
    try{
      const response=await fetcher(url,{redirect:'follow'})
      if(!response.ok)throw Error('Download failed with '+response.status)
      const total=Number(response.headers.get('content-length')||0)
      const temporary=file+'.part'
      const sink=createWriteStream(temporary)
      let seen=0
      for await(const chunk of response.body){
        sink.write(Buffer.from(chunk))
        seen+=chunk.length
        if(total)entry.progress=Math.round(seen/total*100)
        entry.note=(seen/1e6).toFixed(1)+' MB'
      }
      await new Promise(resolve=>sink.end(resolve))
      renameSync(temporary,file)
      entry.phase='done';entry.progress=100;entry.note='Stored in '+file
    }catch(error){entry.phase='failed';entry.error=error.message}
  }
  async function install(){
    mkdirSync(paths.home,{recursive:true})
    if(!existsSync(paths.ollama))
      start('ollama-install','bash',['-c',`curl -sSL -o /tmp/ollama.tar.zst ${OLLAMA_URL} && tar -xf /tmp/ollama.tar.zst -C ${paths.home}`]).closed
    if(!existsSync(paths.server))
      start('sd-install','bash',['-c',`curl -sSL -o /tmp/sdserver.zip ${SD_URL} && mkdir -p ${paths.home}/sd && unzip -oq /tmp/sdserver.zip -d ${paths.home}/sd`]).closed
    return {started:true}
  }
  async function pullChat(){
    if(!(await load('chat')))return {loaded:false}
    start('chat-pull',paths.ollama,['pull',CHAT_MODEL])
    return {model:CHAT_MODEL,started:true}
  }
  async function downloadImage(){
    await download('image-model',SDXL_URL,join(paths.checkpoints,IMAGE_MODEL))
    return {model:IMAGE_MODEL,stored:existsSync(join(paths.checkpoints,IMAGE_MODEL))}
  }
  async function load(kind){
    if(children.has(kind))return true
    if(kind==='chat'){
      // An external serve (or an earlier manual launch) already answers.
      if(await probe('http://127.0.0.1:'+CHAT_PORT+'/api/tags'))return true
      if(!existsSync(paths.ollama))return false
      start('chat-serve',paths.ollama,['serve'],{OLLAMA_HOST:'127.0.0.1:'+CHAT_PORT})
      for(let attempt=0;attempt<40;attempt++){
        if(await probe('http://127.0.0.1:'+CHAT_PORT+'/api/tags'))return true
        if(!children.has('chat-serve'))return false
        await sleep(1500)
      }
      return false
    }
    if(await probe('http://127.0.0.1:'+IMAGE_PORT+'/v1/models'))return true
    if(!existsSync(paths.server)||!existsSync(join(paths.checkpoints,IMAGE_MODEL)))return false
    // A resident chat model would starve the diffusion weights; free it
    // first — the stop overlaps with the server's own weight load.
    const resident=await chatModels()
    if(resident.length)start('chat-unload',paths.ollama,['stop',resident.includes(CHAT_MODEL)?CHAT_MODEL:resident[0]])
    start('image-serve',paths.server,['--listen-port',String(IMAGE_PORT),'--model-dir',paths.models,
      '-m',join(paths.checkpoints,IMAGE_MODEL)])
    for(let attempt=0;attempt<60;attempt++){
      if(await probe('http://127.0.0.1:'+IMAGE_PORT+'/v1/models'))return true
      if(!children.has('image-serve'))return false
      await sleep(2000)
    }
    return false
  }
  async function unload(kind){
    const child=children.get(kind)
    children.delete(kind)
    let stopped=!!child
    child?.kill('SIGTERM')
    // A server started by an earlier Companion is still answering; its
    // weights hold VRAM until the process leaves, so find and stop it too.
    if(!child&&await probe(kind==='chat'?'http://127.0.0.1:'+CHAT_PORT+'/api/tags':'http://127.0.0.1:'+IMAGE_PORT+'/v1/models'))
      stopped=stray(kind==='chat'?paths.ollama:paths.server,kind==='chat'?'serve':null)||stopped
    // An external serve keeps the model resident; stop it so VRAM frees.
    if(kind==='chat'&&existsSync(paths.ollama))start('chat-unload',paths.ollama,['stop',CHAT_MODEL])
    return {unloaded:stopped||kind==='chat',kind}
  }
  // Linux-only best effort: find a process whose argv contains our binary.
  function stray(binary,marker){
    try{
      for(const pid of readdirSync('/proc')){
        if(!/^\d+$/.test(pid)||Number(pid)===process.pid)continue
        try{
          const argv=readFileSync('/proc/'+pid+'/cmdline','utf8').split('\0')
          if(!argv.some(part=>part===binary||part.startsWith(binary)))continue
          if(marker&&!argv.includes(marker))continue
          process.kill(Number(pid),'SIGTERM')
          return true
        }catch{}
      }
    }catch{}
    return false
  }
  // Companion exit must not leave a model holding the GPU.
  function shutdown(){
    for(const child of children.values())try{child.kill('SIGTERM')}catch{}
    children.clear()
  }
  async function status(){
    const models=await chatModels()
    const image=await probe('http://127.0.0.1:'+IMAGE_PORT+'/v1/models')
    return {
      paths:{home:paths.home,models:paths.models},
      ollama:{installed:existsSync(paths.ollama),running:models.length>0||children.has('chat-serve'),model:CHAT_MODEL,downloaded:models.includes(CHAT_MODEL),models},
      image:{installed:existsSync(paths.server),running:image,model:IMAGE_MODEL,downloaded:existsSync(join(paths.checkpoints,IMAGE_MODEL))},
      jobs:[...jobs.values()],
    }
  }
  return {install,pullChat,downloadImage,load,unload,status,paths,shutdown}
}

// One manager per Companion process: the AI proxy and the ai-local routes
// must share the same child processes so a model loads once.
export const localAi=createAiLocal()

export function aiLocalMiddleware(service){
  return async(req,res)=>{
    res.setHeader('Cache-Control','no-store')
    res.setHeader('Content-Type','application/json')
    const fail=(code,error)=>{res.statusCode=code;res.end(JSON.stringify({error}))}
    const {method}=req
    try{
      if(req.url==='/status')return res.end(JSON.stringify(await service.status()))
      if(method!=='POST')return fail(405,'Expected POST.')
      const chunks=[]
      let size=0
      for await(const chunk of req){
        size+=chunk.length
        if(size>8192)return fail(413,'Request too large.')
        chunks.push(chunk)
      }
      let body={}
      try{body=JSON.parse(Buffer.concat(chunks).toString('utf8')||'{}')}catch{return fail(400,'Expected JSON.')}
      if(req.url==='/install')return res.end(JSON.stringify(await service.install()))
      if(req.url==='/pull')return res.end(JSON.stringify(await service.pullChat()))
      if(req.url==='/download')return res.end(JSON.stringify(await service.downloadImage()))
      if(req.url==='/load'){
        if(body.kind!=='chat'&&body.kind!=='image')return fail(400,'Expected kind chat or image.')
        return res.end(JSON.stringify({loaded:await service.load(body.kind),kind:body.kind}))
      }
      if(req.url==='/unload'){
        if(body.kind!=='chat'&&body.kind!=='image')return fail(400,'Expected kind chat or image.')
        return res.end(JSON.stringify(await service.unload(body.kind)))
      }
      return fail(404,'Unknown local AI request.')
    }catch(error){fail(error.statusCode??500,error.message??'Local AI request failed.')}
  }
}

function setup({middlewares}){
  middlewares.use('/api/humanoit/ai-local',aiLocalMiddleware(localAi))
}
export const aiLocalService={name:'humanoit-ai-local',configureServer:setup,configurePreviewServer:setup}

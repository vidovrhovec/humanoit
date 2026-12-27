// Node tests for the OpenAI-compatible AI proxy: key store fields, endpoint
// wiring, Bearer auth and the middleware contract. No network, no DOM.
import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {keyStore} from '../../services/api-keys.mjs'
import {createAiService,aiMiddleware} from '../../services/ai.mjs'

function stream(body){
  const data=Buffer.from(JSON.stringify(body))
  let sent=false
  return {[Symbol.asyncIterator](){
    return {next:async()=>{
      if(sent)return {done:true}
      sent=true
      return {done:false,value:data}
    }}
  }}
}
function fakeRes(){
  return {
    statusCode:200,headers:{},
    setHeader(name,value){this.headers[name]=value},
    end(data){this.payload=data},
  }
}
function stubFetch(calls,reply){
  return (url,options)=>{
    calls.push({url,options})
    return Promise.resolve(reply(url,options))
  }
}
const jsonReply=value=>({ok:true,status:200,text:async()=>JSON.stringify(value)})

async function fixture(t){
  const dir=await mkdtemp(join(tmpdir(),'humanoit-ai-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  return keyStore(dir)
}

test('The key store carries OpenAI-compatible endpoints, keys and models',async t=>{
  const store=await fixture(t)
  const status=store.save({
    aiChatEndpoint:'https://chat.test/v1',aiChatKey:'sk-chat',aiChatModel:'model-a',
    aiImageEndpoint:'https://image.test/v1',aiImageKey:'sk-image',aiChatEnabled:true,
  })
  assert.equal(status.aiChat,true)
  assert.equal(status.aiImage,true)
  const data=store.read()
  assert.equal(data.aiChatEndpoint,'https://chat.test/v1')
  assert.equal(data.aiChatModel,'model-a')
  assert.throws(()=>store.save({aiChatEndpoint:'notaurl'}),/Invalid/)
  assert.throws(()=>store.save({aiChatKey:'sk with space'}),/Invalid/)
  assert.throws(()=>store.save({aiChatEnabled:'yes'}),/Invalid/)
})

test('Chat calls the OpenAI completions endpoint with the stored Bearer key',async t=>{
  const store=await fixture(t)
  store.save({aiChatEndpoint:'https://chat.test/v1',aiChatKey:'sk-chat',aiChatModel:'model-a'})
  const calls=[]
  const service=createAiService(stubFetch(calls,(url,options)=>
    jsonReply({choices:[{message:{content:'hello',tool_calls:[{id:'1',function:{name:'humanoit_set_pose',arguments:'{}'}}]}}]})),store)
  const result=await service.chat([{role:'user',content:'pose the character'}])
  assert.equal(result.content,'hello')
  assert.equal(result.toolCalls.length,1)
  assert.equal(calls[0].url,'https://chat.test/v1/chat/completions')
  assert.equal(calls[0].options.headers.Authorization,'Bearer sk-chat')
  const body=JSON.parse(calls[0].options.body)
  assert.equal(body.model,'model-a')
  assert.equal(body.messages[0].content,'pose the character')
})

test('A missing chat key refuses before any request',async t=>{
  const store=await fixture(t)
  const calls=[]
  const service=createAiService(stubFetch(calls,()=>jsonReply({})),store)
  await assert.rejects(service.chat([{role:'user',content:'hi'}]),/not set/)
  assert.equal(calls.length,0)
})

test('Image calls return a data URL from b64 or a fetched URL',async t=>{
  const store=await fixture(t)
  store.save({aiImageEndpoint:'https://image.test/v1',aiImageKey:'sk-image',aiImageModel:'img-model'})
  const calls=[]
  const b64=createAiService(stubFetch(calls,url=>
    url.endsWith('/images/generations')?jsonReply({data:[{b64_json:'QUJD'}]}):jsonReply({})),store)
  assert.equal(await b64.image('nude reference'),'data:image/png;base64,QUJD')
  assert.equal(calls[0].url,'https://image.test/v1/images/generations')
  const byUrl=createAiService(stubFetch(calls,(url,options)=>
    url.endsWith('/images/generations')
      ?jsonReply({data:[{url:'https://cdn.test/a.png'}]})
      :{ok:true,status:200,arrayBuffer:async()=>Buffer.from([1,2,3])}),store)
  assert.equal(await byUrl.image('nude reference'),'data:image/png;base64,AQID')
})

test('The middleware serves chat, image and rejects unknown routes',async t=>{
  const store=await fixture(t)
  store.save({aiChatEndpoint:'https://chat.test/v1',aiChatKey:'sk-chat',aiImageEndpoint:'https://image.test/v1',aiImageKey:'sk-image'})
  const service=createAiService(stubFetch([],url=>
    url.endsWith('/chat/completions')?jsonReply({choices:[{message:{content:'ok'}}]}):jsonReply({data:[{b64_json:'QUJD'}]})),store)
  const middleware=aiMiddleware(service)
  const post=(url,body)=>{const req=stream(body);req.url=url;return req}
  const chatRes=fakeRes()
  await middleware(post('/chat',{messages:[{role:'user',content:'hi'}]}),chatRes)
  assert.equal(chatRes.statusCode,200)
  assert.equal(JSON.parse(chatRes.payload).content,'ok')
  const imageRes=fakeRes()
  await middleware(post('/image',{prompt:'nude'}),imageRes)
  assert.equal(JSON.parse(imageRes.payload).image,'data:image/png;base64,QUJD')
  const missingRes=fakeRes()
  await middleware(post('/image',{}),missingRes)
  assert.equal(missingRes.statusCode,400)
  const unknownRes=fakeRes()
  await middleware(post('/nope',{}),unknownRes)
  assert.equal(unknownRes.statusCode,404)
})
test('after hooks fire so a local model can release VRAM when the request ends',async t=>{
  const store=await fixture(t)
  store.save({aiChatEndpoint:'https://chat.test/v1',aiChatKey:'sk-chat',aiImageEndpoint:'https://image.test/v1',aiImageKey:'sk-image'})
  const events=[]
  const hooks={
    beforeChat:()=>events.push('beforeChat'),afterChat:()=>events.push('afterChat'),
    beforeImage:()=>events.push('beforeImage'),afterImage:()=>events.push('afterImage'),
  }
  const service=createAiService(stubFetch([],url=>
    url.endsWith('/chat/completions')?jsonReply({choices:[{message:{content:'ok'}}]}):jsonReply({data:[{b64_json:'QUJD'}]})),store,hooks)
  await service.chat([{role:'user',content:'hi'}])
  await service.image('nude')
  assert.deepEqual(events,['beforeChat','afterChat','beforeImage','afterImage'])
})

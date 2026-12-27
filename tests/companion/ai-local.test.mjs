// Local AI manager: status, guarded load and unload behave without touching
// the real machine, and install only spawns when a runtime is missing.
import test from 'node:test'
import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import {mkdirSync,writeFileSync} from 'node:fs'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {aiLocalPaths,createAiLocal,CHAT_MODEL,IMAGE_MODEL,MESH_FILES} from '../../services/ai-local.mjs'

function fakeChild(){
  const child=new EventEmitter()
  child.stdout=new EventEmitter()
  child.stderr=new EventEmitter()
  child.killed=false
  child.kill=()=>{child.killed=true;child.emit('close',0);return true}
  return child
}
function deadFetch(){return async()=>{throw Error('offline')}}

test('status reports every runtime as missing on a fresh directory',async t=>{
  const root=await mkdtemp(join(tmpdir(),'humanoit-ai-local-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const service=createAiLocal({fetcher:deadFetch(),spawner:()=>fakeChild(),paths:aiLocalPaths(root)})
  const state=await service.status()
  assert.equal(state.ollama.installed,false)
  assert.equal(state.ollama.running,false)
  assert.equal(state.ollama.downloaded,false)
  assert.equal(state.image.installed,false)
  assert.equal(state.image.downloaded,false)
  assert.equal(state.mesh.installed,false)
  assert.equal(state.mesh.downloaded,false)
  assert.equal(state.mesh.running,false)
  assert.deepEqual(state.jobs,[])
})

test('load refuses kinds the machine cannot serve yet',async t=>{
  const root=await mkdtemp(join(tmpdir(),'humanoit-ai-local-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const service=createAiLocal({fetcher:deadFetch(),spawner:()=>fakeChild(),paths:aiLocalPaths(root)})
  assert.equal(await service.load('chat'),false)
  assert.equal(await service.load('image'),false)
  assert.equal((await service.unload('chat')).unloaded,true,'chat unload always issues the stop')
  assert.equal((await service.unload('image')).unloaded,false)
})

test('loading image frees a resident chat model first',async t=>{
  const root=await mkdtemp(join(tmpdir(),'humanoit-ai-local-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const paths=aiLocalPaths(root)
  mkdirSync(join(paths.home,'sd'),{recursive:true})
  mkdirSync(paths.checkpoints,{recursive:true})
  writeFileSync(paths.server,'binary')
  writeFileSync(join(paths.checkpoints,IMAGE_MODEL),'weights')
  const spawned=[]
  let imageProbe=0
  const service=createAiLocal({
    fetcher:async url=>{
      if(String(url).includes(':11434/api/tags'))return {ok:true,json:async()=>({models:[{name:CHAT_MODEL}]})}
      if(String(url).includes(':'+8080))return {ok:imageProbe++>0}
      throw Error('offline')
    },
    spawner:(command,args)=>{spawned.push(args);return fakeChild()},
    paths,
  })
  assert.equal(await service.load('image'),true)
  assert.ok(spawned.some(args=>args[0]==='stop'&&args[1]===CHAT_MODEL),'resident chat model stopped')
  assert.ok(spawned.some(args=>args.includes('--listen-port')),'server started')
})

test('install spawns one bash job per missing runtime',async t=>{
  const root=await mkdtemp(join(tmpdir(),'humanoit-ai-local-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const spawned=[]
  const service=createAiLocal({fetcher:deadFetch(),spawner:(command,args,options)=>{
    spawned.push([command,args[0]])
    return fakeChild()
  },paths:aiLocalPaths(root)})
  assert.deepEqual(await service.install(),{started:true})
  assert.equal(spawned.length,3)
  assert.deepEqual(spawned.map(entry=>entry[0]),['bash','bash','bash'])
  const state=await service.status()
  assert.equal(state.jobs.filter(job=>job.phase==='running').length,3)
})

function meshPaths(root){
  const paths=aiLocalPaths(root)
  mkdirSync(paths.trellis,{recursive:true})
  mkdirSync(paths.meshModels,{recursive:true})
  writeFileSync(paths.meshServer,'binary')
  for(const file of MESH_FILES)writeFileSync(join(paths.meshModels,file),'weights')
  return paths
}

test('load mesh starts the TRELLIS server when the runtime and weights exist',async t=>{
  const root=await mkdtemp(join(tmpdir(),'humanoit-ai-local-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const paths=meshPaths(root)
  const spawned=[]
  let healthCalls=0
  const service=createAiLocal({
    fetcher:async url=>{
      if(String(url).includes(':8091/health'))return {ok:healthCalls++>0}
      throw Error('offline')
    },
    spawner:(command,args)=>{spawned.push([command,args]);return fakeChild()},
    paths,
  })
  assert.equal(await service.load('mesh'),true)
  assert.ok(spawned.some(([command,args])=>command===paths.meshServer&&args.includes('--models')&&args.includes('--res')),'trellis server started')
})

test('mesh sends the image to the resident server and returns a GLB data URL',async t=>{
  const root=await mkdtemp(join(tmpdir(),'humanoit-ai-local-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const paths=meshPaths(root)
  const calls=[]
  const service=createAiLocal({
    fetcher:async (url,options)=>{
      calls.push({url:String(url),options})
      if(String(url).includes(':8091/health'))return {ok:true}
      if(String(url).endsWith('/generate'))return {ok:true,arrayBuffer:async()=>new Uint8Array(200).fill(1).buffer}
      throw Error('offline')
    },
    spawner:()=>fakeChild(),
    paths,
  })
  const result=await service.mesh('data:image/png;base64,QUJD')
  assert.ok(result.startsWith('data:model/gltf-binary;base64,'),'glb data URL')
  const post=calls.find(call=>call.url.endsWith('/generate'))
  assert.equal(post.options.method,'POST')
  assert.ok(post.options.body instanceof FormData,'multipart image upload')
})

test('touch unloads the mesh server after the idle gap',async t=>{
  const root=await mkdtemp(join(tmpdir(),'humanoit-ai-local-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const paths=meshPaths(root)
  const before=process.env.HUMANOIT_AI_IDLE_MS
  process.env.HUMANOIT_AI_IDLE_MS='25'
  t.after(()=>{if(before===undefined)delete process.env.HUMANOIT_AI_IDLE_MS;else process.env.HUMANOIT_AI_IDLE_MS=before})
  const children=[]
  let healthCalls=0
  const service=createAiLocal({
    fetcher:async url=>{
      if(String(url).includes(':8091/health'))return {ok:healthCalls++>0}
      throw Error('offline')
    },
    spawner:()=>{const child=fakeChild();children.push(child);return child},
    paths,
  })
  assert.equal(await service.load('mesh'),true)
  assert.equal(children.length,1)
  service.touch('mesh')
  await new Promise(resolve=>setTimeout(resolve,120))
  assert.equal(children[0].killed,true,'the model freed itself from VRAM after the job')
})

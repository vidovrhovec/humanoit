// Local AI manager: status, guarded load and unload behave without touching
// the real machine, and install only spawns when a runtime is missing.
import test from 'node:test'
import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import {mkdirSync,writeFileSync} from 'node:fs'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {aiLocalPaths,createAiLocal,CHAT_MODEL,IMAGE_MODEL} from '../../services/ai-local.mjs'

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
  assert.equal(spawned.length,2)
  assert.deepEqual(spawned.map(entry=>entry[0]),['bash','bash'])
  const state=await service.status()
  assert.equal(state.jobs.filter(job=>job.phase==='running').length,2)
})

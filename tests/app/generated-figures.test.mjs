// Client helpers for generated characters: selection persistence, the
// library fetch contract and compose requests. No DOM is built here.
import test from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'

registerHooks({resolve(specifier,context,next){
  if(/\.css$/.test(specifier))return {url:'data:text/javascript,export default {}',format:'module',shortCircuit:true}
  return next(specifier,context)
}})
const storage=new Map()
globalThis.localStorage={getItem:k=>storage.has(k)?storage.get(k):null,setItem:(k,v)=>storage.set(k,String(v))}
const events=[]
globalThis.window={addEventListener:(name,fn)=>events.push({name,fn}),removeEventListener(){},dispatchEvent:e=>events.push({type:e.type})}
const calls=[]
globalThis.fetch=async(url,options)=>{calls.push({url,options});return {ok:true,status:200,json:async()=>({items:[{id:'woman-01',name:'Mira'}],faces:[{id:'woman-01',name:'Mira',kind:'woman'}],bodies:[{id:'woman-01',name:'Mira',kind:'woman'}]})}}

const {generatedSelection,setGeneratedSelection,generatedLibrary,composeGenerated,invalidateGenerated,generatedStatus}=await import('../../src/app/generated-figures.js')

test('selection persists only valid character IDs',()=>{
  assert.deepEqual(generatedSelection(),{head:null,body:null})
  setGeneratedSelection({head:'woman-01',body:'../bad'})
  assert.deepEqual(generatedSelection(),{head:'woman-01',body:null})
  assert.deepEqual(JSON.parse(storage.get('humanoit.generated.selection')),{head:'woman-01',body:null})
  setGeneratedSelection({head:'',body:'man-02'})
  assert.deepEqual(generatedSelection(),{head:null,body:'man-02'})
  assert.ok(events.some(e=>e.type==='humanoit-generated-changed'))
})

test('library is cached until invalidated and compose posts both IDs',async()=>{
  invalidateGenerated()
  calls.length=0
  const first=await generatedLibrary()
  const second=await generatedLibrary()
  assert.equal(first,second,'concurrent editor panels reuse the cached library')
  assert.equal(calls.filter(c=>c.url==='/api/humanoit/characters').length,1)
  assert.equal(first.faces[0].name,'Mira')
  invalidateGenerated()
  await generatedLibrary()
  assert.equal(calls.filter(c=>c.url==='/api/humanoit/characters').length,2)
  await assert.rejects(()=>composeGenerated('bad id','woman-01'),/generated head/)
  const result=await composeGenerated('woman-01','woman-01')
  assert.equal(result.faces[0].id,'woman-01')
  const post=calls.find(c=>c.url==='/api/humanoit/characters/compose')
  assert.equal(post.options.method,'POST')
  assert.deepEqual(JSON.parse(post.options.body),{head:'woman-01',body:'woman-01'})
})

test('status degrades to null when Companion is unreachable',async()=>{
  const saved=fetch
  globalThis.fetch=async()=>{throw Error('offline')}
  assert.equal(await generatedStatus(),null)
  globalThis.fetch=saved
})

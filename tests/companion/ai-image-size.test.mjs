// Image payload always states a native size: SDXL collapses to silhouettes
// when the server falls back to its 512 default.
import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {keyStore} from '../../services/api-keys.mjs'
import {createAiService} from '../../services/ai.mjs'
import {STYLE} from '../../src/app/ai-panel.js'

async function fixture(t){
  const dir=await mkdtemp(join(tmpdir(),'humanoit-ai-size-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const store=keyStore(dir)
  store.save({aiImageEndpoint:'https://image.test/v1',aiImageKey:'sk-image',aiImageModel:'img-model'})
  return store
}
const reply={ok:true,status:200,text:async()=>JSON.stringify({data:[{b64_json:'QUJD'}]})}

test('image requests carry the native 1024 size by default',async t=>{
  const store=await fixture(t)
  const bodies=[]
  const service=createAiService(async(url,options)=>{
    bodies.push(JSON.parse(options.body))
    return reply
  },store)
  await service.image('nude reference')
  assert.equal(bodies[0].size,'1024x1024')
  await service.image('nude reference',{size:'768x1024'})
  assert.equal(bodies[1].size,'768x1024')
  await service.image('nude reference',{size:'huge'})
  assert.equal(bodies[2].size,'1024x1024')
})

test('the house style line states full-body framing',()=>{
  assert.ok(STYLE.includes('head to toe'))
  assert.ok(STYLE.includes('entire figure in frame'))
})

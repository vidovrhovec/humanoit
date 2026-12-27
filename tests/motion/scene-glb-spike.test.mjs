// Glue tests for the GLB round-trip spike (engine contract proof). Synthetic
// fixtures only (AGENTS.md): the same 342-name rig and four-vertex skinned
// surface the scene preview tests use; stub hosts replace the DOM and the
// exporter/loader/clock are injectable. The node run exercises the real
// GLTFExporter/GLTFLoader pair, so the contract is proven without a browser.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {Bone,Euler,Quaternion} from 'three'
import {templates,templateRotations} from '../../src/posing/templates.js'
import {restFrame} from '../../src/motion/scene-preview.js'
import {createCharacterRig} from '../../src/motion/scene-preview-page.js'
import {exportCharacterGLB,importCharacterGLB,startGlbspike} from '../../src/motion/scene-glb-spike.js'

const needed=new Set(['pelvis','foot_l','foot_l_toe','foot_r','foot_r_toe'])
for(const template of Object.values(templates))
  for(const name of Object.keys(templateRotations(template)))needed.add(name)
const jointNames=[...needed]
while(jointNames.length<342)jointNames.push('joint_'+jointNames.length)
const parents=Int16Array.from({length:342},(_,i)=>i===0?-1:i-1)
const jointBase=new Float32Array(342*3)
for(let k=0;k<jointBase.length;k++)jointBase[k]=0.5+0.25*(k%5)
const jointRotation=new Float32Array(342*4)
{
  const q=new Quaternion()
  for(let i=0;i<342;i++)
    q.setFromEuler(new Euler(0.25*(i%3),0.5*(i%4),0.75*(i%5),'ZYX')).normalize().toArray(jointRotation,4*i)
}
const surface={
  jointNames,parents,jointBase,jointRotation,
  anchor:Float32Array.from([0,0,0,.1,0,0,0,.1,0,.1,.1,.1]),
  triangles:Uint32Array.from([0,1,2,1,2,3]),
  skinIndices:Uint16Array.from([0,1,2,3,0,1,2,3,0,1,2,3,0,1,2,3]),
  skinWeights:Float32Array.from([.25,.25,.25,.25,.25,.25,.25,.25,.25,.25,.25,.25,.25,.25,.25,.25]),
}
const WIDTH=342*9
const makePose=seed=>{
  const a=new Float32Array(WIDTH)
  for(let i=0;i<WIDTH;i++)a[i]=seed+0.25*(i%7)
  a[4]=seed*.1
  a[10]=seed*.05
  return a
}
const flatChannels={
  supine:makePose(1),reclinedPropped:makePose(2),
  supineRelaxed:makePose(3),sideLying:makePose(4),
}

// The exporter reads Blobs through FileReader in some node paths.
function stubFileReader(){
  const reader=globalThis.FileReader
  globalThis.FileReader=class {async readAsArrayBuffer(blob){this.result=await blob.arrayBuffer();this.onloadend()}}
  return ()=>{if(reader)globalThis.FileReader=reader;else delete globalThis.FileReader}
}

function stubEnvironment(){
  const queued=[],cancelled=[],rendered=[]
  return {
    host:{render(state){rendered.push(state)}},
    schedule(callback){queued.push(callback);return queued.length},
    cancel(handle){cancelled.push(handle)},
    now:()=>0,
    queued,cancelled,rendered,
  }
}
async function startSpike(overrides={}){
  const env=stubEnvironment()
  const spike=await startGlbspike(env.host,{
    loadBody:async()=>surface,
    channels:flatChannels,
    schedule:env.schedule,cancel:env.cancel,now:env.now,
    ...overrides,
  })
  return {env,spike}
}

test('The exporter returns binary GLTF with the glTF magic',async t=>{
  const restore=stubFileReader()
  t.after(restore)
  const rig=createCharacterRig(surface,{bindFrame:restFrame({joints:jointBase,rotations:jointRotation,parents})})
  const bytes=await exportCharacterGLB(rig.group)
  assert.ok(bytes instanceof ArrayBuffer,'binary GLTF')
  assert.deepEqual(Array.from(new Uint8Array(bytes.slice(0,4))),[0x67,0x6c,0x54,0x46],'glTF magic')
})

test('The round trip keeps both rigs, bone names and the scene frames',async t=>{
  const restore=stubFileReader()
  t.after(restore)
  const {env,spike}=await startSpike()
  assert.equal(spike.imported.length,2)
  for(const entry of spike.imported)
    assert.deepEqual(entry.bones.map(bone=>bone.name),jointNames,'bone names survive the export')
  const state=spike.step(2)
  assert.equal(state.time,2)
  assert.deepEqual(Object.keys(state.consumed).sort(),['ada','bo'])
  for(const entry of spike.imported)
    for(const bone of entry.bones)
      assert.ok(Number.isFinite(bone.position.x)&&Number.isFinite(bone.position.y),'finite bones')
  assert.ok(env.rendered.length>=1,'the observer host saw frames')
  spike.stop()
  assert.ok(spike.stopped)
  assert.ok(env.cancelled.length>=1,'the loop was cancelled')
})

test('Scrubbing to another instant yields another frame',async t=>{
  const restore=stubFileReader()
  t.after(restore)
  const {spike}=await startSpike()
  const early=spike.step(0.5),late=spike.step(2.5)
  const a=early.consumed.ada.rotations,b=late.consumed.ada.rotations
  assert.notDeepEqual(Array.from(a),Array.from(b),'pose scenes move between instants')
  spike.stop()
})

test('A drifting bone name rejects the import',async()=>{
  const restore=stubFileReader()
  try{
    await startSpike({loader:async()=>({
      scene:{},mesh:{},
      bones:[Object.assign(new Bone(),{name:'wrong'}),...jointNames.slice(1)],
      skeleton:{update(){}},
    })})
    assert.fail('name drift must reject')
  }catch(error){assert.ok(error instanceof RangeError,'RangeError: '+error.message)}
  finally{restore()}
})

test('A short imported rig rejects the import',async()=>{
  const restore=stubFileReader()
  try{
    await startSpike({loader:async()=>({scene:{},mesh:{},bones:[Object.assign(new Bone(),{name:'x'})],skeleton:{update(){}}})})
    assert.fail('bone count must reject')
  }catch(error){assert.ok(error instanceof RangeError,'RangeError: '+error.message)}
  finally{restore()}
})

test('The imported rig is one skinned mesh per character',async t=>{
  const restore=stubFileReader()
  t.after(restore)
  const {spike}=await startSpike()
  for(const entry of spike.imported){
    assert.ok(entry.mesh.isSkinnedMesh,'skinned mesh')
    assert.equal(entry.group.children.length,1,'the scene hangs under the named group')
  }
  spike.stop()
})

test('scene-glb.html carries the glbSpike entry shell and start.js routes it',async()=>{
  const html=await readFile(new URL('../../scene-glb.html',import.meta.url),'utf8')
  assert.ok(html.includes('data-entry="glbSpike"'),'entry attribute')
  const start=await readFile(new URL('../../src/start.js',import.meta.url),'utf8')
  assert.ok(start.includes("glbSpike:()=>import('./motion/scene-glb-spike.js')"),'route')
})
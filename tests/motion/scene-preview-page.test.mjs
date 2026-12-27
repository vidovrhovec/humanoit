// Glue tests for the scene preview page renderer (Route 2). Synthetic
// fixtures only (AGENTS.md): a 342-name rig covering every joint the
// bundled pose templates reference, plus the anchor parts the demo scene
// resolves against, and a four-vertex skinned surface. Stub hosts replace
// the DOM; loaders, schedulers and clocks are injected.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {Bone,Euler,Quaternion} from 'three'
import {parseScene} from '../../src/motion/scene-schema.js'
import {restFrame} from '../../src/motion/scene-preview.js'
import {templates,templateRotations} from '../../src/posing/templates.js'
import {
  anchorOffset,applyFrame,createCharacterRig,createSurfaceGeometry,scenePoseChannels,
  showFailure,snapshotFrame,startScenePreview,wrapTime,
} from '../../src/motion/scene-preview-page.js'

// The preview layout holds 342 joints (RG2). Real names first so the demo
// anchor ('foot_l' covering foot_l and foot_l_toe) resolves, then every
// template-referenced name, then padding.
const needed=new Set(['pelvis','foot_l','foot_l_toe','foot_r','foot_r_toe'])
for(const template of Object.values(templates))
  for(const name of Object.keys(templateRotations(template)))needed.add(name)
const jointNames=[...needed]
while(jointNames.length<342)jointNames.push('joint_'+jointNames.length)
// A chain hierarchy: the root is free, every child hangs off its parent.
const parents=Int16Array.from({length:342},(_,i)=>i===0?-1:i-1)
// The surface rest (AC4): readEpic exposes jointBase (3n rest positions)
// and jointRotation (4n unit rest quaternions); the synthetic fixture
// mirrors that shape — quarter-multiples and normalised Euler quaternions,
// exact in Float32.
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
// Flat pose channels in the configure layout (342*9 floats), quarter-
// multiples so every midpoint is exact in Float32. Translation slots:
// foot_l y is float 4, foot_l_toe y is float 10.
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

function stubEnvironment(){
  const queued=[],cancelled=[],rendered=[]
  return {
    host:{render(state){rendered.push(state)}},
    schedule(callback){queued.push(callback);return queued.length},
    cancel(handle){cancelled.push(handle)},
    now:()=>0,
    queued,cancelled,rendered,
    run(){const callback=queued.shift();callback()},
  }
}
async function startScene(overrides={}){
  const env=stubEnvironment()
  const playback=await startScenePreview(env.host,{
    loadBody:async()=>surface,
    channels:flatChannels,
    schedule:env.schedule,cancel:env.cancel,now:env.now,
    ...overrides,
  })
  return {env,playback}
}

// EC8 — the wrap period is the scene length, not a frame rounding.
test('Time wraps on the scene length, not a frame rounding (EC8)',()=>{
  assert.equal(wrapTime(6,6),0)
  assert.equal(wrapTime(6.5,6),0.5)
  assert.equal(wrapTime(12.25,6),0.25)
  assert.equal(wrapTime(-0.5,6),5.5)
})

// EC1 — non-finite time carries the scene's own RangeError.
test('Non-finite time carries the scene RangeError (EC1)',()=>{
  for(const t of [NaN,Infinity,-Infinity])assert.throws(()=>wrapTime(t,6),RangeError)
  assert.throws(()=>wrapTime(NaN,6),/finite/)
})

// EC9 — a degenerate length returns zero instead of dividing by zero.
test('A degenerate scene length returns zero, never a division (EC9)',()=>{
  assert.equal(wrapTime(3,0),0)
  assert.equal(wrapTime(3,-2),0)
})

// AC4 glue — the preview frame layout becomes per-bone local transforms.
test('Frames write per-joint transforms onto bones (AC4)',()=>{
  const bones=jointNames.map(name=>Object.assign(new Bone(),{name}))
  const frame={
    rotations:Float32Array.from({length:342*4},(_,k)=>k%4===0?1:k%4===1?.25:0),
    translations:Float32Array.from({length:342*3},(_,k)=>k*.01),
    scales:Float32Array.from({length:342*3},()=>1.1),
  }
  applyFrame(bones,frame)
  for(const i of [0,1,17,341]){
    assert.deepEqual(Array.from(bones[i].quaternion.toArray()),
      Array.from(frame.rotations.subarray(4*i,4*i+4)),'rotation joint '+i)
    assert.deepEqual(Array.from(bones[i].position.toArray()),
      Array.from(frame.translations.subarray(3*i,3*i+3)),'translation joint '+i)
    assert.deepEqual(Array.from(bones[i].scale.toArray()),
      Array.from(frame.scales.subarray(3*i,3*i+3)),'scale joint '+i)
  }
  assert.throws(()=>applyFrame(bones,{rotations:new Float32Array(4),translations:new Float32Array(3),scales:new Float32Array(3)}),RangeError)
})

// EC6 — a snapshot copies a reused sampler output before the next call.
test('A snapshot copies a reused sampler output (EC6)',()=>{
  const frame={rotations:new Float32Array([1,2,3,4]),translations:new Float32Array([5,6,7]),scales:new Float32Array([8,9,10])}
  const copy=snapshotFrame(frame)
  frame.rotations[0]=99;frame.translations[1]=98;frame.scales[2]=97
  assert.deepEqual(Array.from(copy.rotations),[1,2,3,4])
  assert.deepEqual(Array.from(copy.translations),[5,6,7])
  assert.deepEqual(Array.from(copy.scales),[8,9,10])
})

// AC8 — anchor offsets accumulate for the bound character only.
test('Anchor offsets accumulate for the bound character (AC8)',()=>{
  const anchors=[{a:'ada',b:'bo',partA:'foot_l',partB:'foot_l',offset:{x:.1,y:.2,z:.3}}]
  assert.deepEqual(anchorOffset(anchors,'bo'),{x:.1,y:.2,z:.3})
  assert.equal(anchorOffset(anchors,'ada'),null)
  assert.equal(anchorOffset([],'bo'),null)
  assert.equal(anchorOffset(undefined,'bo'),null)
})

// EC5 — an offset:null anchor leaves the character unshifted.
test('An offset:null anchor leaves the character unshifted (EC5)',()=>{
  assert.equal(anchorOffset([{a:'ada',b:'bo',partA:'foot_l',partB:'foot_l',offset:null}],'bo'),null)
})

// The runtime channel path compiles from the bundled templates.
test('Pose channels compile from the bundled templates against the rig',()=>{
  const map=scenePoseChannels(surface,['supine','sideLying'])
  assert.deepEqual(Object.keys(map).sort(),['sideLying','supine'])
  for(const a of Object.values(map)){
    assert.equal(a.length,342*9)
    assert.ok(a.every(Number.isFinite))
  }
  assert.notDeepEqual(map.supine,map.sideLying)
})

// AC4 — one Group per character: named hierarchy plus a bound SkinnedMesh.
test('A rig is one Group with a named hierarchy and a bound SkinnedMesh (AC4)',()=>{
  const rig=createCharacterRig(surface)
  assert.ok(rig.group.isGroup)
  assert.equal(rig.bones.length,342)
  assert.equal(rig.bones[0].name,jointNames[0])
  assert.equal(rig.bones[9].parent,rig.bones[8])
  assert.ok(rig.mesh.isSkinnedMesh)
  assert.ok(rig.group.children.includes(rig.mesh))
  assert.equal(rig.skeleton.bones.length,342)
  const geometry=createSurfaceGeometry(surface)
  assert.equal(geometry.attributes.position.count,4)
  assert.equal(geometry.index.count,6)
})

test('A mismatched hierarchy or surface is rejected',()=>{
  assert.throws(()=>createCharacterRig({...surface,parents:new Int16Array(9)}),RangeError)
  assert.throws(()=>createCharacterRig({...surface,jointNames:['pelvis']}),RangeError)
  assert.throws(()=>createCharacterRig({...surface,anchor:null}),RangeError)
})

test('A scene frame can serve as the bind pose',()=>{
  const frame={rotations:new Float32Array(342*4),translations:new Float32Array(342*3).fill(.05),scales:new Float32Array(342*3).fill(1)}
  const rig=createCharacterRig(surface,{bindFrame:frame})
  // The frame stores Float32 values; compare against the Float32 rounding.
  assert.equal(rig.bones[10].position.y,Math.fround(.05))
  assert.equal(rig.bones[10].scale.x,1)
})

// AC4 — startScenePreview passes the surface rest into the preview and
// binds both rigs with the zero-channel rest frame: at bind time the bone
// locals equal the rest exactly, and playback keeps them finite.
test('Rigs bind at the surface rest frame (AC4)',async()=>{
  const {playback}=await startScene()
  // The bind frame is the surface rest re-based into parent space — the same
  // source restFrame exposes, so the assertion mirrors the page's wiring.
  const bind=restFrame({joints:surface.jointBase,rotations:surface.jointRotation,parents:surface.parents})
  for(const rig of playback.rigs){
    for(const i of [0,1,17,341]){
      assert.deepEqual(Array.from(rig.bones[i].position.toArray()),
        Array.from(bind.translations.subarray(3*i,3*i+3)),'position joint '+i)
      assert.deepEqual(Array.from(rig.bones[i].quaternion.toArray()),
        Array.from(bind.rotations.subarray(4*i,4*i+4)),'quaternion joint '+i)
      assert.deepEqual(Array.from(rig.bones[i].scale.toArray()),[1,1,1],'scale joint '+i)
    }
  }
  // Playback still yields finite bones on top of the rest compose.
  const state=playback.step(1.5)
  assert.equal(state.time,1.5)
  for(const rig of playback.rigs)
    for(const bone of rig.bones){
      assert.ok(Number.isFinite(bone.position.x)&&Number.isFinite(bone.position.y),'position')
      assert.ok(Number.isFinite(bone.quaternion.x)&&Number.isFinite(bone.quaternion.w),'quaternion')
    }
  playback.stop()
})

// EC5 — a surface without rest data reaches createScenePreview and throws
// the rest RangeError; the page has no silent identity fallback.
test('A surface without rest data throws the rest RangeError (EC5)',async()=>{
  const env=stubEnvironment()
  const {jointBase,jointRotation,...bare}=surface
  await assert.rejects(startScenePreview(env.host,{
    loadBody:async()=>bare,channels:flatChannels,schedule:env.schedule,cancel:env.cancel,now:env.now,
  }),RangeError)
})

// AC4 — the page builds two THREE Groups and plays the demo scene through
// a stub host; the module imports in node without a document.
test('The page builds two THREE Groups and plays the demo scene (AC4)',async()=>{
  const {env,playback}=await startScene()
  assert.equal(playback.rigs.length,2)
  assert.deepEqual(playback.preview.characters.map(c=>c.id),['ada','bo'])
  assert.equal(playback.container.children.length,2)
  for(const rig of playback.rigs){
    assert.ok(rig.group.isGroup)
    assert.ok(rig.group.children.some(child=>child.isSkinnedMesh))
  }
  const state=playback.step(1.5)
  assert.equal(state.time,1.5)
  assert.equal(env.rendered.length,1)
  playback.stop()
  assert.equal(playback.stopped,true)
})

// AC4 — the rAF loop schedules ticks, renders through the host and dies on
// stop; a stale tick after stop changes nothing.
test('The playback loop schedules frames and renders through the host (AC4)',async()=>{
  const {env,playback}=await startScene()
  assert.equal(env.queued.length,1)
  env.run()
  assert.equal(env.rendered.length,1)
  assert.equal(env.queued.length,1)
  playback.stop()
  assert.equal(env.cancelled.length,1)
  env.run()
  assert.equal(env.rendered.length,1)
})

// AC8 at playback level — B's placement equals the anchor offsets of the
// same instant, resolved against the real rig names.
test('Character B is placed by the resolved anchor offsets (AC8)',async()=>{
  const {playback}=await startScene()
  const t=2
  const state=playback.step(t)
  const expected=anchorOffset(playback.preview.sample(t).anchors,'bo')
  assert.ok(expected!==null,'the demo anchor resolves on the synthetic rig')
  // B's placement (static partner layout) stacks under the anchor offset.
  const placement=playback.preview.characters[1]?.placement
  assert.deepEqual(playback.rigs[1].group.position.toArray(),
    [(placement?.x??0)+expected.x,(placement?.y??0)+expected.y,(placement?.z??0)+expected.z])
  assert.deepEqual(state.offset,expected)
  playback.stop()
})

// EC1 at playback level — a non-finite clock is clamped before sampling.
test('A non-finite clock never reaches the bones (EC1)',async()=>{
  const {playback}=await startScene()
  const state=playback.step(NaN)
  assert.equal(state.time,0)
  for(const rig of playback.rigs)
    for(const bone of rig.bones){
      assert.ok(Number.isFinite(bone.position.x),'position')
      assert.ok(Number.isFinite(bone.quaternion.x),'quaternion')
    }
  playback.stop()
})

// EC4 — a one-character scene renders one Group with no B placement.
test('A single-character scene renders one Group without a B offset (EC4)',async()=>{
  const solo=parseScene({version:0,characters:[{id:'solo',poses:['supine','sideLying']}]})
  const {playback}=await startScene({scene:solo,channels:{supine:makePose(5),sideLying:makePose(6)}})
  assert.equal(playback.rigs.length,1)
  assert.deepEqual(playback.preview.characters.map(c=>c.id),['solo'])
  const state=playback.step(1)
  assert.equal(state.offset,null)
  assert.deepEqual(playback.rigs[0].group.position.toArray(),[0,0,0])
  playback.stop()
})

// EC2 — a missing character pack rejects; the failure panel is node-safe.
test('A missing character pack rejects and the failure panel is node-safe (EC2)',async()=>{
  const env=stubEnvironment()
  await assert.rejects(startScenePreview(env.host,{
    loadBody:async()=>{throw Error('Local character files need preparation.')},
    schedule:env.schedule,cancel:env.cancel,now:env.now,
  }),/preparation/)
  assert.equal(showFailure({},Error('boom')),null)
})

// EC3 — a wrong joint count surfaces the 342-joint RangeError, no crash loop.
test('A wrong joint count surfaces the 342-joint RangeError (EC3)',async()=>{
  const env=stubEnvironment()
  await assert.rejects(startScenePreview(env.host,{
    loadBody:async()=>({...surface,jointNames:['pelvis','foot_l','foot_r','foot_l_toe']}),
    channels:flatChannels,schedule:env.schedule,cancel:env.cancel,now:env.now,
  }),/342/)
})

// EC7 — stop cancels once, double stop is idempotent, and a later start on
// the same host retires the previous playback.
test('Stop cancels the loop once, and a host swap replaces it (EC7)',async()=>{
  const env=stubEnvironment()
  const options=()=>({loadBody:async()=>surface,channels:flatChannels,schedule:env.schedule,cancel:env.cancel,now:env.now})
  const first=await startScenePreview(env.host,options())
  first.stop()
  first.stop()
  assert.equal(env.cancelled.length,1)
  assert.equal(first.stopped,true)
  assert.equal(first.container.children.length,0)
  const second=await startScenePreview(env.host,options())
  assert.equal(second.container.children.length,2)
  const third=await startScenePreview(env.host,options())
  assert.equal(second.stopped,true)
  assert.equal(env.cancelled.length,2)
  third.stop()
  assert.equal(env.cancelled.length,3)
})

// AC5 — the page shell carries the scene entry (structural read).
const repo=new URL('../../',import.meta.url)
test('scene-preview.html carries the scene entry shell (AC5)',async()=>{
  const html=await readFile(new URL('scene-preview.html',repo),'utf8')
  assert.ok(html.includes('<main id="app" data-entry="scene">'))
  assert.ok(html.includes('<script type="module" src="./src/start.js">'))
})

// AC6 — start.js routes the scene entry beside the untouched ones.
// start.js self-invokes start(), so it is source-scanned, not imported.
test('start.js routes the scene entry beside the untouched ones (AC6)',async()=>{
  const source=await readFile(new URL('src/start.js',repo),'utf8')
  assert.ok(source.includes("scene:()=>import('./motion/scene-preview-page.js')"))
  for(const key of ['editor','body','lab','face'])
    assert.ok(source.includes(key+':'),key+' entry missing')
})
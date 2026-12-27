import test from 'node:test'
import assert from 'node:assert/strict'
import {Euler,Quaternion} from 'three'
import {parseScene,createSceneSample} from '../../src/motion/scene-schema.js'
import {createScenePreview} from '../../src/motion/scene-preview.js'
import {DEMO_SCENE} from '../../src/motion/scene-preview-demo.js'
import {lyingFootIds} from '../../src/posing/templates.js'
import {contactDelta} from '../../src/posing/contact-pose.js'

// Synthetic fixtures (AGENTS.md), mirroring scene-schema.test.mjs: four
// joints -> 36 channel floats each. Translation slots: foot_l y is float 4,
// foot_l_toe y is float 10, foot_r y is float 7. Values stay in
// quarter-multiples so every midpoint is exact in Float32.
const jointNames=['pelvis','foot_l','foot_r','foot_l_toe']
const WIDTH=36
const makeChannels=(seed,{footLY=0,toeY=0}={})=>{
  const a=new Float32Array(WIDTH)
  for(let i=0;i<WIDTH;i++)a[i]=seed+0.25*(i%7)
  a[4]=footLY
  a[10]=toeY
  return a
}
// The demo scene's own pose ids, one channel set per pose.
const smallChannels={
  ada:{supine:makeChannels(1,{footLY:0.5,toeY:0.25}),reclinedPropped:makeChannels(2,{footLY:0.75,toeY:0.5})},
  bo:{supineRelaxed:makeChannels(3,{footLY:0.25,toeY:0}),sideLying:makeChannels(4,{footLY:0.5,toeY:0.25})},
}
const demo=parseScene(DEMO_SCENE)
const length=demo.characters[0].poses.reduce((total,s)=>total+s.seconds,0)

const finiteCheck=(arr,id,t)=>{
  assert.ok(arr instanceof Float32Array,'not a Float32Array for '+id+' at t='+t)
  for(const v of arr)assert.ok(Number.isFinite(v),'non-finite value for '+id+' at t='+t)
}

// AC1 — the bundled demo scene parses into exactly two lying characters.
test('The demo scene parses with two characters in lying/reclined poses (AC1)',()=>{
  assert.equal(demo.version,0)
  assert.deepEqual(demo.characters.map(c=>c.id),['ada','bo'])
  for(const char of demo.characters){
    assert.ok(char.poses.length>=1)
    for(const segment of char.poses){
      assert.ok(lyingFootIds.has(segment.pose),'not a lying or reclined pose: '+segment.pose)
      assert.ok(segment.seconds>0)
    }
  }
  // EC5 — the bundled data survives re-parsing and a JSON round trip.
  assert.deepEqual(parseScene(demo),demo)
  assert.deepEqual(parseScene(parseScene(demo)),demo)
  assert.deepEqual(parseScene(JSON.stringify(DEMO_SCENE)),demo)
})

test('The demo scene declares a contact anchor (AC3)',()=>{
  const anchors=demo.characters.flatMap(char=>char.contactAnchors)
  assert.ok(anchors.length>=1,'demo scene needs at least one contact anchor')
  assert.deepEqual(anchors[0],{a:'ada',b:'bo',partA:'foot_l',partB:'foot_l'})
})

// AC2 — both characters sample finite joints at t=0 and mid-scene.
test('createSceneSample yields finite joints for both characters (AC2)',()=>{
  const sample=createSceneSample(demo,{channels:smallChannels,jointNames}).sample
  for(const t of [0,1.5,3,4.5]){
    const out=sample(t)
    assert.deepEqual(Object.keys(out.characters),['ada','bo'],'characters missing at t='+t)
    for(const [id,arr] of Object.entries(out.characters)){
      assert.equal(arr.length,WIDTH,'wrong channel length for '+id+' at t='+t)
      finiteCheck(arr,id,t)
    }
  }
  assert.equal(length,6,'demo scene length')
  // EC6 — playback beyond length wraps per character, never clamps.
  assert.deepEqual(sample(0),sample(length))
  assert.deepEqual(sample(-0.5),sample(length-0.5))
  assert.deepEqual(sample(2*length),sample(0))
})

// AC3 — the declared anchor resolves to a non-null offset and is applied.
test('The demo anchor resolves to a non-null offset (AC3)',()=>{
  const out=createSceneSample(demo,{channels:smallChannels,jointNames}).sample(0)
  assert.equal(out.anchors.length,1)
  const anchor=out.anchors[0]
  const {offset}=anchor
  assert.ok(offset!==null,'anchor offset must resolve, not stay null')
  for(const axis of ['x','y','z'])assert.ok(Number.isFinite(offset[axis]),'non-finite offset.'+axis)
  // At t=0 both characters hold their first pose exactly; the sole-style
  // delta lifts B's lowest partB point up to A's partA height.
  const lowA=Math.min(smallChannels.ada.supine[4],smallChannels.ada.supine[10])
  const lowB=Math.min(smallChannels.bo.supineRelaxed[4],smallChannels.bo.supineRelaxed[10])
  const expected=contactDelta({positions:makeChannels(3,{footLY:0.25,toeY:0})},
    {i:1,sole:[1,3],vertices:null,weights:null,height:lowA})
  assert.equal(offset.y,expected.y)
  const b=out.characters.bo
  // partB 'foot_l' covers joints 1 and 3 (foot_l, foot_l_toe); the rest stays.
  assert.equal(b[4],smallChannels.bo.supineRelaxed[4]+offset.y)
  assert.equal(b[10],smallChannels.bo.supineRelaxed[10]+offset.y)
  assert.equal(b[7],smallChannels.bo.supineRelaxed[7],'non-anchor joints stay untouched')
  // Character A is untouched by the binding.
  assert.equal(out.characters.ada[4],smallChannels.ada.supine[4])
})

// AC5/EC1 — the adapter serves any character count, not only two.
const wideNames=['pelvis','foot_l','foot_r','foot_l_toe']
while(wideNames.length<342)wideNames.push('extra_'+wideNames.length)
const WIDE=342*9
const makeWide=seed=>{
  const a=new Float32Array(WIDE)
  for(let i=0;i<WIDE;i++)a[i]=seed+0.25*(i%7)
  return a
}
const wideChannels={
  ada:{supine:makeWide(1),reclinedPropped:makeWide(2)},
  bo:{supineRelaxed:makeWide(3),sideLying:makeWide(4)},
}

test('The adapter converts both characters into preview frames (AC5)',()=>{
  const preview=createScenePreview(demo,{channels:wideChannels,jointNames:wideNames})
  assert.equal(preview.length,6)
  assert.equal(preview.fps,30)
  assert.equal(preview.frames,Math.max(2,Math.ceil(6*30-1e-7)+1))
  assert.deepEqual(preview.characters.map(c=>c.id),['ada','bo'])
  const frame=preview.sample(0)
  for(const id of ['ada','bo']){
    const entry=frame.characters[id]
    assert.equal(entry.rotations.length,342*4,'rotation width for '+id)
    assert.equal(entry.translations.length,342*3,'translation width for '+id)
    assert.equal(entry.scales.length,342*3,'scale width for '+id)
    finiteCheck(entry.rotations,id,0)
    finiteCheck(entry.translations,id,0)
    finiteCheck(entry.scales,id,0)
  }
  // t=0 holds the first pose exactly: ZYX Euler -> quaternion, translation
  // through, 1+scale deltas — the previewClip conversion, joint by joint.
  const pose=wideChannels.ada.supine
  const euler=new Euler(0,0,0,'ZYX'),rotation=new Quaternion()
  const expectedRot=new Float32Array(4),expectedTr=new Float32Array(3),expectedSc=new Float32Array(3)
  for(const i of [0,1,17,341]){
    const k=9*i
    euler.set(pose[k+3],pose[k+4],pose[k+5],'ZYX')
    rotation.setFromEuler(euler).toArray(expectedRot,0)
    assert.deepEqual(frame.characters.ada.rotations.subarray(4*i,4*i+4),expectedRot,'rotation joint '+i)
    assert.deepEqual(frame.characters.ada.translations.subarray(3*i,3*i+3),pose.subarray(k,k+3),'translation joint '+i)
    assert.deepEqual(frame.characters.ada.scales.subarray(3*i,3*i+3),
      Float32Array.from([1+pose[k+6],1+pose[k+7],1+pose[k+8]]),'scale joint '+i)
  }
  // Anchor frames pass through, resolved against the real rig names.
  assert.equal(frame.anchors.length,1)
  assert.ok(frame.anchors[0].offset!==null)
  for(const axis of ['x','y','z'])assert.ok(Number.isFinite(frame.anchors[0].offset[axis]))
  // Mid-scene stays finite for both characters.
  const mid=preview.sample(3)
  for(const id of ['ada','bo'])finiteCheck(mid.characters[id].rotations,id,3)
  // EC6 — the wrap is exact.
  assert.deepEqual(preview.sample(0).characters.ada.rotations,preview.sample(6).characters.ada.rotations)
})

test('Per-character samplers wrap and stay finite (AC5, EC6)',()=>{
  const preview=createScenePreview(demo,{channels:wideChannels,jointNames:wideNames})
  const read=preview.characters[1].sampler()
  const first=read(0),wrapped=read(6),negative=read(-0.5)
  for(const [frame,t] of [[first,0],[wrapped,6],[negative,-0.5]]){
    finiteCheck(frame.rotations,'bo',t)
    finiteCheck(frame.translations,'bo',t)
    finiteCheck(frame.scales,'bo',t)
  }
  assert.deepEqual(first,wrapped)
  assert.deepEqual(first,negative)
})

test('A one-character scene samples through the adapter (EC1)',()=>{
  const solo=parseScene({version:0,characters:[{id:'solo',poses:['supine','sideLying']}]})
  const channels={solo:{supine:makeWide(5),sideLying:makeWide(6)}}
  const sampled=createSceneSample(solo,{channels,jointNames:wideNames})
  finiteCheck(sampled.sample(0).characters.solo,'solo',0)
  const preview=createScenePreview(solo,{channels,jointNames:wideNames})
  assert.deepEqual(preview.characters.map(c=>c.id),['solo'])
  const frame=preview.sample(1)
  finiteCheck(frame.characters.solo.rotations,'solo',1)
  assert.deepEqual(frame.anchors,[])
})

// EC2/EC7 — channel problems surface up front as RangeError.
test('Missing or mismatched channels are rejected up front (EC2, EC7)',()=>{
  assert.throws(()=>createSceneSample(demo,{channels:{ada:wideChannels.ada},jointNames:wideNames}),/bo/)
  assert.throws(()=>createScenePreview(demo,{channels:{ada:wideChannels.ada},jointNames:wideNames}),/bo/)
  assert.throws(()=>createSceneSample(demo,{channels:smallChannels,jointNames:wideNames}),RangeError)
  assert.throws(()=>createScenePreview(demo,{channels:wideChannels,jointNames}),/342/)
  assert.throws(()=>createScenePreview(demo,{channels:{},jointNames:wideNames}),RangeError)
  // Differing channel lengths for one character.
  const broken={...wideChannels,bo:{...wideChannels.bo,sideLying:new Float32Array(WIDE-9)}}
  assert.throws(()=>createScenePreview(demo,{channels:broken,jointNames:wideNames}),RangeError)
})

// EC3 — non-finite time propagates the scene RangeError.
test('Non-finite time propagates the scene RangeError (EC3)',()=>{
  const preview=createScenePreview(demo,{channels:wideChannels,jointNames:wideNames})
  for(const t of [NaN,Infinity,-Infinity]){
    assert.throws(()=>preview.sample(t),RangeError)
    assert.throws(()=>preview.sample(t),/finite/)
  }
  assert.throws(()=>preview.characters[0].sampler()(NaN),RangeError)
})

// EC4 — unresolvable anchor parts give offset:null, never a throw.
test('Unresolvable anchor parts stay null without throwing (EC4)',()=>{
  const ghost=parseScene({version:0,characters:[
    {id:'ada',poses:['supine'],contactAnchors:[{a:'ada',b:'bo',partA:'ghost',partB:'foot_l'}]},
    {id:'bo',poses:['sideLying']},
  ]})
  const channels={ada:{supine:makeWide(7)},bo:{sideLying:makeWide(8)}}
  const out=createSceneSample(ghost,{channels,jointNames:wideNames}).sample(0)
  assert.equal(out.anchors.length,1)
  assert.equal(out.anchors[0].offset,null)
  assert.equal(out.characters.bo[4],channels.bo.sideLying[4],'unbound joints stay untouched')
  const preview=createScenePreview(ghost,{channels,jointNames:wideNames})
  assert.equal(preview.sample(0).anchors[0].offset,null)
})
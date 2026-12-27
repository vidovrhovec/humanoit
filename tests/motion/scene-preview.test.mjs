import test from 'node:test'
import assert from 'node:assert/strict'
import {Euler,Quaternion} from 'three'
import {parseScene,createSceneSample} from '../../src/motion/scene-schema.js'
import {createScenePreview,restFrame} from '../../src/motion/scene-preview.js'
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

// AC5/AC2 — no rest given: the conversion stays the verbatim previewClip
// semantics (identity rest), joint by joint.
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

// Synthetic rest fixture (AGENTS.md): 342-joint rest positions and unit
// rest quaternions — the same shape readEpic exposes (jointBase 3n,
// jointRotation 4n). Positions stay in quarter-multiples so every midpoint
// is exact in Float32; rotations are normalised Euler quaternions.
const makeRest=seed=>{
  const joints=new Float32Array(342*3)
  for(let k=0;k<joints.length;k++)joints[k]=seed+0.25*(k%5)
  const rotations=new Float32Array(342*4)
  const q=new Quaternion()
  for(let i=0;i<342;i++)
    q.setFromEuler(new Euler(0.25*(i%3),0.5*(i%4),0.75*(i%5),'ZYX')).normalize().toArray(rotations,4*i)
  return {joints,rotations}
}

// AC1 — the rest bind composes into every sampled frame: position = rest
// position + channel translation, rotation = restQuat * quatFromEuler.
test('createScenePreview composes the rest bind into frames (AC1)',()=>{
  const rest=makeRest(2)
  const preview=createScenePreview(demo,{channels:wideChannels,jointNames:wideNames,rest})
  const frame=preview.sample(0)
  // t=0 holds the first pose exactly: compose the expectation the same way
  // the module does (Float32 rest values through the same three ops).
  const pose=wideChannels.ada.supine
  const euler=new Euler(0,0,0,'ZYX'),poseQuat=new Quaternion(),restQuat=new Quaternion()
  for(const i of [0,1,17,341]){
    const k=9*i
    euler.set(pose[k+3],pose[k+4],pose[k+5],'ZYX')
    poseQuat.setFromEuler(euler)
    const expectedRot=new Float32Array(4)
    restQuat.fromArray(rest.rotations,4*i).multiply(poseQuat).toArray(expectedRot,0)
    assert.deepEqual(frame.characters.ada.rotations.subarray(4*i,4*i+4),expectedRot,'rotation joint '+i)
    const expectedTr=Float32Array.from([rest.joints[3*i]+pose[k],rest.joints[3*i+1]+pose[k+1],rest.joints[3*i+2]+pose[k+2]])
    assert.deepEqual(frame.characters.ada.translations.subarray(3*i,3*i+3),expectedTr,'translation joint '+i)
    assert.deepEqual(frame.characters.ada.scales.subarray(3*i,3*i+3),
      Float32Array.from([1+pose[k+6],1+pose[k+7],1+pose[k+8]]),'scale joint '+i)
  }
  // EC4 — unit rest inputs compose to unit-norm quaternions within Float32
  // tolerance; no renormalisation is needed.
  for(const id of ['ada','bo']){
    const q=new Quaternion()
    for(let i=0;i<342;i++){
      q.fromArray(frame.characters[id].rotations,4*i)
      assert.ok(Math.abs(q.length()-1)<1e-5,'non-unit composed rotation for '+id+' joint '+i)
    }
  }
  // The sampler path composes identically to sample().
  const samplerFrame=preview.characters[0].sampler()(0)
  assert.deepEqual(samplerFrame.rotations,frame.characters.ada.rotations)
  assert.deepEqual(samplerFrame.translations,frame.characters.ada.translations)
})

// AC4 groundwork — the neutral bind frame comes from the same rest source,
// as independent copies with unit scales.
test('restFrame returns the neutral frame from the rest (AC4)',()=>{
  const rest=makeRest(2)
  const frame=restFrame(rest)
  assert.equal(frame.rotations.length,342*4)
  assert.equal(frame.translations.length,342*3)
  assert.equal(frame.scales.length,342*3)
  assert.deepEqual(frame.translations,Float32Array.from(rest.joints))
  assert.deepEqual(frame.rotations,Float32Array.from(rest.rotations))
  for(const v of frame.scales)assert.equal(v,1)
  // Independent copies: mutating the rest source afterwards does not leak in.
  rest.joints[0]=99
  assert.equal(frame.translations[0],makeRest(2).joints[0])
})

// AC3/EC2/EC3 — rest validation is up front: wrong lengths or non-finite
// values throw RangeError before any sampling, and a rest object missing
// its arrays throws too (EC5 — no silent identity fallback).
test('Rest lengths and values are validated up front (AC3, EC2, EC3)',()=>{
  const rest=makeRest(2)
  assert.throws(()=>createScenePreview(demo,{channels:wideChannels,jointNames:wideNames,rest:{joints:new Float32Array(342*3-9),rotations:rest.rotations}}),RangeError)
  assert.throws(()=>createScenePreview(demo,{channels:wideChannels,jointNames:wideNames,rest:{joints:rest.joints,rotations:new Float32Array(342*4-4)}}),RangeError)
  assert.throws(()=>createScenePreview(demo,{channels:wideChannels,jointNames:wideNames,rest:{}}),RangeError)
  const nonFinite=Float32Array.from(rest.joints);nonFinite[5]=NaN
  assert.throws(()=>createScenePreview(demo,{channels:wideChannels,jointNames:wideNames,rest:{joints:nonFinite,rotations:rest.rotations}}),/finite/)
  const badQuat=Float32Array.from(rest.rotations);badQuat[3]=Infinity
  assert.throws(()=>createScenePreview(demo,{channels:wideChannels,jointNames:wideNames,rest:{joints:rest.joints,rotations:badQuat}}),/finite/)
  assert.throws(()=>createScenePreview(demo,{channels:wideChannels,jointNames:wideNames,rest:{joints:undefined,rotations:undefined}}),RangeError)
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
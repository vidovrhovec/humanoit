import test from 'node:test'
import assert from 'node:assert/strict'
import {smoothstep,createPoseScene,poseScenes,previewClip} from '../../src/motion/pose-scene.js'
import {poseIds} from '../../src/posing/poses.js'
import {lyingFootIds} from '../../src/posing/templates.js'

// Synthetic fixtures (AGENTS.md): two joints -> 18 channel floats each.
// Values are multiples of 0.25 so every midpoint stays exact in Float32.
const makeChannels=(seed)=>{
  const a=new Float32Array(18)
  for(let i=0;i<a.length;i++)a[i]=seed+0.25*i
  return a
}
const channels={a:makeChannels(1),b:makeChannels(2),c:makeChannels(3)}
const scene=createPoseScene(
  [{pose:'a',seconds:2},{pose:'b',seconds:3},{pose:'c',seconds:5}],
  channels
)
const length=scene.length
const boundaries=[0,2,5] // cumulative segment starts; the wrap sits at length
const maxDiff=(x,y)=>x.reduce((max,v,i)=>Math.max(max,Math.abs(v-y[i])),0)

test('smoothstep clamps and eases like the routines ease (AC1 helper)',()=>{
  assert.equal(smoothstep(-1),0)
  assert.equal(smoothstep(2),1)
  assert.equal(smoothstep(0.5),0.5)
  assert.ok(Number.isNaN(smoothstep(NaN)),'NaN passes through like routines ease')
})

test('Every sampled t yields finite channels in the configure layout (AC2, AC7)',()=>{
  const sample=scene.sampler()
  const times=[]
  for(let i=0;i<240;i++)times.push((i/240)*length)
  for(const b of boundaries)times.push(b,b-1e-9,b+1e-9)
  times.push(length-1e-9)
  for(const t of times){
    const out=sample(t)
    assert.ok(out instanceof Float32Array,'not a Float32Array at t='+t)
    assert.equal(out.length,18,'wrong channel length at t='+t)
    for(const v of out)assert.ok(Number.isFinite(v),'non-finite channel at t='+t)
  }
})

test('Easing is continuous across every segment boundary (AC3)',()=>{
  const sample=scene.sampler()
  for(const b of boundaries){
    let prevDiff=Infinity
    for(const eps of [0.02,0.002]){
      const before=sample(b-eps),at=sample(b),after=sample(b+eps)
      const diff=Math.max(maxDiff(before,at),maxDiff(at,after))
      assert.ok(diff<prevDiff,'boundary '+b+' does not converge as eps shrinks')
      prevDiff=diff
      // Smoothstep endpoints have zero derivative: local slopes stay small.
      const slopeLeft=maxDiff(before,at)/eps
      const slopeRight=maxDiff(at,after)/eps
      assert.ok(slopeLeft<0.3&&slopeRight<0.3,'non-zero slope at boundary '+b+' (eps='+eps+')')
    }
    // t exactly on the boundary equals the pose starting there (weight 0).
    assert.deepEqual(sample(b),channels[b===0?'a':b===2?'b':'c'])
  }
})

test('The loop wrap is a smoothstep crossfade with matching slopes (AC4)',()=>{
  const sample=scene.sampler()
  let prevGap=Infinity
  for(const eps of [0.05,0.005]){
    const gap=maxDiff(sample(length-eps),sample(eps))
    assert.ok(gap<prevGap,'wrap gap does not shrink with eps')
    prevGap=gap
    // Slopes just before and just after the wrap are both ≈ 0 and comparable.
    const slopeBefore=maxDiff(sample(length-eps),sample(length-2*eps))/eps
    const slopeAfter=maxDiff(sample(eps),sample(2*eps))/eps
    assert.ok(slopeBefore<0.2&&slopeAfter<0.2,'wrap slopes too steep (eps='+eps+')')
    assert.ok(Math.abs(slopeBefore-slopeAfter)<0.1,'wrap slopes disagree (eps='+eps+')')
  }
  assert.ok(prevGap<1e-4,'wrap gap did not converge')
})

test('Blend amounts 0 and 50 produce exact endpoints and midpoints (AC5)',()=>{
  const sample=scene.sampler()
  // Weight 0 at the segment start: exactly segment A's channels.
  assert.deepEqual(sample(0),channels.a)
  // smoothstep(0.5)=0.5 at mid-segment: exact channel-wise midpoint of A and B.
  const mid=new Float32Array(18)
  for(let i=0;i<18;i++)mid[i]=(channels.a[i]+channels.b[i])/2
  assert.deepEqual(sample(1),mid)
})

test('Catalog scenes reference known poses with positive durations (AC6)',()=>{
  assert.ok(poseScenes.restSit&&poseScenes.lyingCycle)
  const known=new Set(poseIds)
  for(const [id,sc] of Object.entries(poseScenes)){
    assert.ok(sc.segments.length>0,'empty scene: '+id)
    for(const seg of sc.segments){
      assert.ok(known.has(seg.pose),'unknown pose in '+id+': '+seg.pose)
      assert.ok(seg.seconds>0,'non-positive seconds in '+id)
      if(id==='lyingCycle')assert.ok(lyingFootIds.has(seg.pose),'non-lying pose in cycle: '+seg.pose)
    }
  }
  assert.deepEqual(poseScenes.restSit.segments.map(s=>s.pose),['relaxed','sitting'])
  assert.deepEqual(poseScenes.lyingCycle.segments.map(s=>s.pose),
    ['supine','supineRelaxed','sideLying','prone','reclinedPropped'])
})

test('Empty segment lists are rejected (EC1)',()=>{
  assert.throws(()=>createPoseScene([],channels),RangeError)
  assert.throws(()=>createPoseScene(undefined,channels),RangeError)
})

test('Zero, negative and non-finite seconds are rejected (EC2)',()=>{
  for(const seconds of [0,-1,NaN,Infinity,-Infinity]){
    assert.throws(()=>createPoseScene([{pose:'a',seconds}],channels),RangeError)
  }
})

test('Poses missing from the channels map name the id (EC3)',()=>{
  assert.throws(()=>createPoseScene([{pose:'ghost',seconds:2}],channels),/ghost/)
})

test('Channel arrays must share a length and stay finite (EC4)',()=>{
  const wrong=new Float32Array(27)
  assert.throws(()=>createPoseScene([{pose:'a',seconds:2},{pose:'b',seconds:2}],
    {...channels,b:wrong}),RangeError)
  const nan=makeChannels(1);nan[5]=NaN
  const inf=makeChannels(1);inf[7]=Infinity
  assert.throws(()=>createPoseScene([{pose:'a',seconds:2}],{...channels,a:nan}),RangeError)
  assert.throws(()=>createPoseScene([{pose:'a',seconds:2}],{...channels,a:inf}),RangeError)
})

test('A single-segment scene holds one pose and wraps trivially (EC5)',()=>{
  const solo=createPoseScene([{pose:'c',seconds:6}],channels)
  assert.equal(solo.length,6)
  const sample=solo.sampler()
  for(const t of [0,1.5,3,5.999,-0.5,6.3])assert.deepEqual(sample(t),channels.c)
  assert.ok(maxDiff(sample(5.99),sample(0.01))<1e-6)
})

test('sample rejects non-finite time and wraps finite time outside the range (EC6)',()=>{
  const sample=scene.sampler()
  assert.throws(()=>sample(NaN),RangeError)
  assert.throws(()=>sample(Infinity),RangeError)
  assert.deepEqual(sample(-3),sample(7))
  assert.deepEqual(sample(23),sample(3))
  assert.deepEqual(sample(length),sample(0))
})

test('Repeated sampler and sample calls are independent (EC8)',()=>{
  const first=scene.sampler(),second=scene.sampler()
  const r1=first(1),r2=first(1),r3=second(1)
  assert.notStrictEqual(r1,r2)
  assert.deepEqual(r1,r2)
  r1[0]=99
  assert.notEqual(r2[0],99,'shared scratch buffer aliasing')
  assert.deepEqual(r3,r2)
  assert.deepEqual(first(1),r2)
})

// Synthetic preview-width fixture (AGENTS.md): the preview layout holds 342
// joints, so the adapter needs 342×9 = 3078 channel floats. Rotation slots
// (offsets 3–5) carry small deterministic angles; everything stays finite.
const wide=seed=>{
  const a=new Float32Array(342*9)
  for(let i=0;i<a.length;i++)a[i]=seed+.0025*(i%342)
  return a
}
const zeros=()=>new Float32Array(342*9)
const wideChannels={a:wide(0),b:wide(.5),c:wide(1)}
const wideScene=createPoseScene(
  [{pose:'a',seconds:2},{pose:'b',seconds:3},{pose:'c',seconds:5}],
  wideChannels
)
const wideLength=wideScene.length
const rig342={jointNames:Array.from({length:342},(_,i)=>'joint_'+String(i).padStart(3,'0'))}

test('The adapter emits the preview frame layout with unit quaternions (AC2)',()=>{
  const clip=previewClip(wideScene,wideChannels,{id:'wide',label:'Wide scene'})
  assert.equal(clip.id,'wide')
  assert.equal(clip.length,wideLength)
  assert.equal(clip.fps,30)
  assert.equal(clip.frames,Math.ceil(wideLength*30-1e-7)+1)
  assert.equal(clip.body.asset,'Wide scene')
  const sample=clip.sampler({rig:rig342})
  for(const t of [0,2,5,wideLength-.001,wideLength,wideLength+1,-1]){
    const pose=sample(t)
    assert.equal(pose.rotations.length,342*4,'rotation width at t='+t)
    assert.equal(pose.translations.length,342*3,'translation width at t='+t)
    assert.equal(pose.raw.length,263,'raw width at t='+t)
    assert.deepEqual(pose.raw,new Float32Array(263),'raw must stay zeroed at t='+t)
    for(let i=0;i<342;i++){
      const q=pose.rotations.subarray(4*i,4*i+4)
      for(const v of q)assert.ok(Number.isFinite(v),'non-finite rotation at t='+t+', joint '+i)
      assert.ok(Math.abs(Math.hypot(q[0],q[1],q[2],q[3])-1)<1e-5,'non-unit quaternion at t='+t+', joint '+i)
      const tr=pose.translations.subarray(3*i,3*i+3)
      for(const v of tr)assert.ok(Number.isFinite(v),'non-finite translation at t='+t+', joint '+i)
    }
  }
})

test('Configure radians become ZYX Euler quaternions (OQ3)',()=>{
  const zeroScene=createPoseScene([{pose:'a',seconds:2}],{a:zeros()})
  const flat=previewClip(zeroScene,{a:zeros()}).sampler()(.5)
  for(let i=0;i<342;i++)assert.deepEqual([...flat.rotations.subarray(4*i,4*i+4)],[0,0,0,1],'zero channels must give identity')
  const angled=zeros();angled[3]=Math.PI/2
  const scene=createPoseScene([{pose:'a',seconds:2}],{a:angled})
  const pose=previewClip(scene,{a:angled}).sampler()(0)
  // Joint 0 rotated pi/2 about local X under ZYX order: (sin(pi/4),0,0,cos(pi/4)).
  assert.ok(Math.abs(pose.rotations[0]-Math.SQRT1_2)<1e-5)
  assert.ok(Math.abs(pose.rotations[3]-Math.SQRT1_2)<1e-5)
  assert.equal(pose.rotations[1],0)
  assert.equal(pose.rotations[2],0)
})

test('Scene time wraps cyclically through the adapter (AC4, EC4)',()=>{
  const clip=previewClip(wideScene,wideChannels,{id:'wide'})
  const sample=clip.sampler({rig:rig342})
  const at=t=>{const p=sample(t);return [...p.rotations,...p.translations]}
  assert.deepEqual(at(0),at(wideLength),'t = length must equal t = 0')
  assert.deepEqual(at(-0.5),at(wideLength-0.5),'negative time must wrap')
  assert.deepEqual(at(2*wideLength),at(0),'two full laps must equal the start')
  let prev=Infinity
  for(const eps of [.05,.005]){
    const gap=maxDiff(at(wideLength-eps),at(eps))
    assert.ok(gap<prev,'wrap gap does not shrink with eps')
    prev=gap
  }
  assert.ok(prev<1e-3,'wrap gap did not converge through the adapter')
  for(const t of [0,wideLength,-wideLength,2*wideLength,1e6]){
    const pose=sample(t)
    for(const v of pose.rotations)assert.ok(Number.isFinite(v),'non-finite rotation at t='+t)
    for(const v of pose.translations)assert.ok(Number.isFinite(v),'non-finite translation at t='+t)
  }
})

test('Non-finite time propagates the scene RangeError through the adapter (EC2)',()=>{
  const sample=previewClip(wideScene,wideChannels).sampler()
  assert.throws(()=>sample(NaN),RangeError)
  assert.throws(()=>sample(Infinity),RangeError)
})

test('Joint-count mismatches fail deterministically (EC3)',()=>{
  // The two-joint scene channels describe 2 joints, not the preview's 342.
  assert.throws(()=>previewClip(scene,channels,{id:'small'}),/342/)
  assert.throws(()=>previewClip(wideScene,wideChannels,{id:'wide'}).sampler({rig:{jointNames:['pelvis','head']}}),/Preview rig/)
  // A channel count that is not a multiple of nine is rejected too.
  const odd=new Float32Array(21)
  assert.throws(()=>previewClip(createPoseScene([{pose:'a',seconds:1}],{a:odd}),{a:odd}),/nine floats per joint/)
})

test('A single-segment scene plays through the adapter without NaN (EC5)',()=>{
  const solo=wide(1)
  const scene=createPoseScene([{pose:'c',seconds:6}],{c:solo})
  const sample=previewClip(scene,{c:solo}).sampler({rig:rig342})
  for(const t of [0,1.5,3,5.999,-0.5,6.3,12]){
    const pose=sample(t)
    for(const v of pose.rotations)assert.ok(Number.isFinite(v),'non-finite rotation at t='+t)
    for(const v of pose.translations)assert.ok(Number.isFinite(v),'non-finite translation at t='+t)
  }
})

test('Missing or empty channels name the pose through the adapter (EC1)',()=>{
  assert.throws(()=>previewClip(wideScene,{a:wide(0),b:wide(.5)}),/Missing pose channels: c/)
  assert.throws(()=>previewClip(wideScene,{}),RangeError)
  assert.throws(()=>previewClip(wideScene,null),RangeError)
})
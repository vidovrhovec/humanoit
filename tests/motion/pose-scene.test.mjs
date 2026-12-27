import test from 'node:test'
import assert from 'node:assert/strict'
import {smoothstep,createPoseScene,poseScenes} from '../../src/motion/pose-scene.js'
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
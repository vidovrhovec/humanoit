// Procedural pose scenes: an ordered list of {pose, seconds} segments, each
// eased with smoothstep, blended cyclically so the last segment fades into
// the first. Channels are supplied by the caller in the configure() layout
// (Float32Array, 9 floats per joint) — this module never compiles rig data.
import {poseIds} from '../posing/poses.js'
import {lyingFootIds} from '../posing/templates.js'

// Same shape as routines.js ease: clamp, then t*t*(3-2*t). Zero derivative
// at both endpoints, which is what makes every segment seam — including the
// wrap — velocity-continuous.
export function smoothstep(t){
  t=Math.max(0,Math.min(1,t))
  return t*t*(3-2*t)
}

// segments: [{pose, seconds}] in play order. channels: {poseId: Float32Array}.
// Returns {length, sampler()}; sampler() returns sample(t) with a freshly
// allocated Float32Array per call (no shared scratch state).
export function createPoseScene(segments,channels){
  if(!Array.isArray(segments)||segments.length===0)throw new RangeError('Pose scene needs at least one segment')
  if(!channels||typeof channels!=='object')throw new RangeError('Pose scene needs a channels map')
  for(const seg of segments){
    if(!Number.isFinite(seg?.seconds)||seg.seconds<=0)throw new RangeError('Segment seconds must be positive: '+JSON.stringify(seg))
    if(!Object.hasOwn(channels,seg.pose))throw new RangeError('Missing pose channels: '+seg.pose)
  }
  const poses=segments.map(seg=>seg.pose)
  const chans=poses.map(pose=>channels[pose])
  const n=chans[0].length
  for(const [i,c] of chans.entries()){
    if(c.length!==n)throw new RangeError('Pose channel arrays must share one length: '+poses[i])
    for(let j=0;j<c.length;j++)if(!Number.isFinite(c[j]))throw new RangeError('Non-finite channel value in pose '+poses[i])
  }
  const starts=[]
  let length=0
  for(const seg of segments){
    starts.push(length)
    length+=seg.seconds
  }
  return {
    length,
    sampler(){
      return function sample(t){
        if(!Number.isFinite(t))throw new RangeError('Scene time must be finite: '+t)
        const time=((t%length)+length)%length
        let i=segments.length-1
        while(i>0&&time<starts[i])i--
        // Blend toward the next pose; the last segment eases into the first,
        // so position and velocity match across the wrap (smoothstep has zero
        // derivative at both ends), exactly like the routines.js idle loop.
        const w=smoothstep((time-starts[i])/segments[i].seconds)
        const a=chans[i],b=chans[(i+1)%chans.length]
        const out=new Float32Array(n)
        for(let j=0;j<n;j++)out[j]=a[j]+w*(b[j]-a[j])
        return out
      }
    }
  }
}

// Catalog scenes built from the lying templates and the sit/rest poses.
// Every id is checked against the posing catalog at module load.
export const poseScenes={
  restSit:{
    label:'Rest and sit',
    segments:[{pose:'relaxed',seconds:4},{pose:'sitting',seconds:4}]
  },
  lyingCycle:{
    label:'Lying cycle',
    segments:[
      {pose:'supine',seconds:3},
      {pose:'supineRelaxed',seconds:3},
      {pose:'sideLying',seconds:3},
      {pose:'prone',seconds:3},
      {pose:'reclinedPropped',seconds:3}
    ]
  }
}

const knownPoses=new Set(poseIds)
for(const [id,scene] of Object.entries(poseScenes)){
  for(const seg of scene.segments){
    if(!knownPoses.has(seg.pose))throw Error('Unknown pose in scene '+id+': '+seg.pose)
    if(!(seg.seconds>0))throw Error('Scene '+id+' has non-positive segment seconds')
    if(id==='lyingCycle'&&!lyingFootIds.has(seg.pose))throw Error('Lying cycle uses a non-lying pose: '+seg.pose)
  }
}
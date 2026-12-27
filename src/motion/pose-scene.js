// Procedural pose scenes: an ordered list of {pose, seconds} segments, each
// eased with smoothstep, blended cyclically so the last segment fades into
// the first. Channels are supplied by the caller in the configure() layout
// (Float32Array, 9 floats per joint) — this module never compiles rig data.
import {poseIds} from '../posing/poses.js'
import {lyingFootIds} from '../posing/templates.js'
import {Euler,Quaternion} from 'three'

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
    poses,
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

// The preview frame layout is fixed by take.js: 342 joints, four quaternion
// components per joint, three translation components and 263 facial values.
// The configure layout is nine floats per joint — offsets 0–2 translation,
// 3–5 ZYX Euler radians, 6–8 scale deltas (posing/index.js, motion/retarget.js).
const previewJoints=342,faceWidth=263,previewFps=30

// Adapt a scene built by createPoseScene into the clip shape the preview
// transport consumes: {id, length, fps, frames, body, sampler(options)}. The
// sampler yields {raw, rotations, translations, scales} in the frame layout,
// cyclically wrapped like the scene itself, reusing one output object per
// sampler exactly like clip.js. Non-finite time propagates the scene's
// RangeError ('Scene time must be finite').
export function previewClip(scene,channels,{id='pose-scene',label=id,fps=previewFps}={}){
  const poses=scene?.poses
  if(!Array.isArray(poses)||!poses.length)throw new RangeError('Pose scene needs segments')
  if(!channels||typeof channels!=='object')throw new RangeError('Pose scene needs a channels map')
  for(const pose of poses){
    if(!Object.hasOwn(channels,pose))throw new RangeError('Missing pose channels: '+pose)
  }
  const size=channels[poses[0]]?.length
  if(!Number.isInteger(size)||size%9!==0)throw new RangeError('Pose channels must hold nine floats per joint: '+size)
  const joints=size/9
  if(joints!==previewJoints)throw new RangeError('Pose scene channels describe '+joints+' joints; the preview layout holds '+previewJoints)
  for(const pose of poses)if(channels[pose].length!==size)throw new RangeError('Pose channel arrays must share one length: '+pose)
  const frames=Math.max(2,Math.ceil(scene.length*fps-1e-7)+1)
  const sample=scene.sampler()
  const rotations=new Float32Array(joints*4),translations=new Float32Array(joints*3)
  const scales=new Float32Array(joints*3),raw=new Float32Array(faceWidth)
  const out={raw,rotations,translations,scales}
  const euler=new Euler(0,0,0,'ZYX'),rotation=new Quaternion()
  return {
    id,length:scene.length,fps,frames,
    body:{asset:label,fps,frames,length:scene.length},
    sampler(options){
      const names=options?.rig?.jointNames
      if(names&&names.length!==joints)throw new RangeError('Preview rig has '+names.length+' joints; the scene channels describe '+joints)
      return seconds=>{
        const pose=sample(seconds)
        for(let i=0;i<joints;i++){
          const k=9*i
          euler.set(pose[k+3],pose[k+4],pose[k+5],'ZYX')
          rotation.setFromEuler(euler).toArray(rotations,4*i)
          const t=3*i
          translations[t]=pose[k];translations[t+1]=pose[k+1];translations[t+2]=pose[k+2]
          scales[t]=1+pose[k+6];scales[t+1]=1+pose[k+7];scales[t+2]=1+pose[k+8]
        }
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
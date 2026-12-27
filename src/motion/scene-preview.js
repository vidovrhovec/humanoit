// Two-character scene playback adapter: parseScene/createSceneSample data in
// the configure layout, adapted to the preview frame layout per character —
// the same conversion previewClip() performs for a single character, kept
// beside the scene schema so pose-scene.js stays untouched (RG2).
//
// The preview frame layout is fixed by take.js: 342 joints, four quaternion
// components per joint, three translation components. The configure layout is
// nine floats per joint — offsets 0–2 translation, 3–5 ZYX Euler radians,
// 6–8 scale deltas (posing/index.js, motion/retarget.js). The constants below
// mirror pose-scene.js; changing either side silently mismatches the frames.
//
// Contact anchors pass through unchanged: createSceneSample applies each
// offset in-place to character B before conversion, and unresolvable parts
// keep offset:null (EC10 of scene-schema). sample(t) returns freshly
// allocated buffers per call; a character's sampler() reuses one output
// object per sampler exactly like previewClip.
//
// The rest bind composes into every frame: pose-template translation
// channels are 0 and the rest offsets live on the surface (jointBase /
// jointRotation), so writeFrame emits position = rest position + channel
// translation and rotation = restQuat * quatFromEuler(channel Euler) — the
// rest bind first, the pose delta after. options.rest = {joints, rotations}
// (3n/4n floats) is optional; absent rest is identity (zero positions, unit
// quaternions), which reproduces the verbatim conversion exactly (EC1).
// restFrame(rest) exposes the same source as the neutral bind frame the
// page binds rigs against — no duplicated compose math outside this module.
import {Euler,Quaternion,Vector3} from 'three'
import {createSceneSample} from './scene-schema.js'

const previewJoints=342,previewFps=30

// The rest bind: rest positions (3n floats) and rest quaternions (4n floats)
// per joint. Validation is up front — wrong lengths or non-finite values
// throw RangeError before any sampling (EC2/EC3). Absent rest is identity.
// The arrays stay read-only.
function resolveRest(rest){
  const n=previewJoints
  if(rest==null){
    const rotations=new Float32Array(4*n)
    for(let i=0;i<n;i++)rotations[4*i+3]=1
    return {joints:new Float32Array(3*n),rotations}
  }
  let joints=rest?.joints;const rotations=rest?.rotations
  if(!joints||joints.length!==3*n||!rotations||rotations.length!==4*n)
    throw new RangeError('Scene rest needs '+3*n+' joint positions and '+4*n+' rest quaternions; got '+(joints?.length??0)+' positions and '+(rotations?.length??0)+' quaternions')
  for(let i=0;i<joints.length;i++)if(!Number.isFinite(joints[i]))throw new RangeError('Scene rest positions must be finite')
  for(let i=0;i<rotations.length;i++)if(!Number.isFinite(rotations[i]))throw new RangeError('Scene rest quaternions must be finite')
  // The Epic surface ships joint positions in centimetres while its vertices
  // (anchor) and the page camera are in metres; rescale so bones and skin
  // share one unit. Synthetic fixture rests stay below the threshold.
  let peak=0
  for(let i=0;i<joints.length;i++)peak=Math.max(peak,Math.abs(joints[i]))
  if(peak>10)joints=Float32Array.from(joints,v=>v/100)
  // jointBase/jointRotation are WORLD-space rest transforms (the same source
  // createPoser.forward reads as rest.joints/rest.rotations). Bones bind in
  // parent space, so re-base once per hierarchy: local = parentWorld⁻¹ ·
  // (world − parentWorld) for position and parentWorld⁻¹ · world for
  // orientation. Without parents the arrays are already local (EC1).
  // The surface ships parents as an object map ({0:-1,1:0,…}); accept both
  // shapes and reject anything that is not a complete per-joint index list.
  const raw=rest.parents
  let parents=null
  if(raw&&typeof raw==='object'){
    // Arrays and typed arrays carry .length; plain object maps ({0:-1,…})
    // do not. Both shapes must describe exactly this many joints.
    if(Array.isArray(raw)||ArrayBuffer.isView(raw)){if(raw.length===n)parents=Array.from(raw)}
    else{
      const cand=Array.from({length:n},(_,i)=>raw[i])
      if(cand.every(p=>Number.isInteger(p)&&p>=-1&&p<n))parents=cand
    }
  }
  if(!parents)return {joints,rotations}
  const localJ=new Float32Array(3*n),localQ=new Float32Array(4*n)
  const child=new Vector3(),parent=new Vector3(),qParent=new Quaternion(),qLocal=new Quaternion(),qConj=new Quaternion()
  for(let i=0;i<n;i++){
    const p=parents[i]
    if(p<0){
      for(let k=0;k<3;k++)localJ[3*i+k]=joints[3*i+k]
      for(let k=0;k<4;k++)localQ[4*i+k]=rotations[4*i+k]
      continue
    }
    qParent.fromArray(rotations,4*p)
    qConj.copy(qParent).conjugate()
    child.fromArray(joints,3*i).sub(parent.fromArray(joints,3*p)).applyQuaternion(qConj)
    child.toArray(localJ,3*i)
    qLocal.fromArray(rotations,4*i).premultiply(qConj)
    qLocal.toArray(localQ,4*i)
  }
  return {joints:localJ,rotations:localQ}
}

// The neutral bind frame from the same rest source: rest positions and rest
// quaternions with unit scales, fresh copies per call (AC4).
export function restFrame(rest){
  const resolved=resolveRest(rest)
  return {
    rotations:Float32Array.from(resolved.rotations),
    translations:Float32Array.from(resolved.joints),
    scales:new Float32Array(previewJoints*3).fill(1),
  }
}

// One shared helper for every character: the rest bind composes into the
// pose channels — ZYX Euler radians become a quaternion under the rest
// quaternion (restQuat * poseQuat), translation adds on the rest position
// and scale deltas become 1+delta. restQuat is scratch; nothing allocates
// per joint.
function writeFrame(pose,rest,joints,rotations,translations,scales,euler,rotation,restQuat){
  for(let i=0;i<joints;i++){
    const k=9*i
    euler.set(pose[k+3],pose[k+4],pose[k+5],'ZYX')
    rotation.setFromEuler(euler)
    restQuat.fromArray(rest.rotations,4*i).multiply(rotation)
    restQuat.toArray(rotations,4*i)
    const t=3*i
    translations[t]=rest.joints[t]+pose[k]
    translations[t+1]=rest.joints[t+1]+pose[k+1]
    translations[t+2]=rest.joints[t+2]+pose[k+2]
    scales[t]=1+pose[k+6];scales[t+1]=1+pose[k+7];scales[t+2]=1+pose[k+8]
  }
}

// scene: a parsed v0 scene (any character count — parseScene only enforces
// ≥1). channels/jointNames follow createSceneSample: configure-layout
// Float32Arrays and the rig names the anchors resolve against. options.rest
// is the optional surface rest bind {joints, rotations}, validated up front.
// Returns {length, fps, frames, characters:[{id, sampler()}], sample(t)}
// where sample(t) yields {characters:{id:{rotations,translations,scales}}, anchors}.
export function createScenePreview(scene,options={}){
  const jointNames=options?.jointNames
  if(!Array.isArray(jointNames)||jointNames.length!==previewJoints)
    throw new RangeError('Scene preview channels describe '+(jointNames?.length??0)+' joints; the preview layout holds '+previewJoints)
  const rest=resolveRest(options.rest)
  const sampled=createSceneSample(scene,{...options,jointNames})
  const fps=options?.fps??previewFps
  const frames=Math.max(2,Math.ceil(sampled.length*fps-1e-7)+1)
  const characters=scene.characters.map(char=>{
    const rotations=new Float32Array(previewJoints*4),translations=new Float32Array(previewJoints*3)
    const scales=new Float32Array(previewJoints*3),out={rotations,translations,scales}
    const euler=new Euler(0,0,0,'ZYX'),rotation=new Quaternion(),restQuat=new Quaternion()
    return {
      id:char.id,
      // Optional static placement (heading/x/y/z) for partner layouts.
      placement:char.placement??null,
      // Cyclically wrapped like the scene itself; non-finite time propagates
      // the scene's RangeError ('Scene time must be finite').
      sampler(){
        return seconds=>{
          writeFrame(sampled.sample(seconds).characters[char.id],rest,previewJoints,
            rotations,translations,scales,euler,rotation,restQuat)
          return out
        }
      },
    }
  })
  return {
    length:sampled.length,fps,frames,characters,
    sample(t){
      const frame=sampled.sample(t)
      const result={}
      for(const char of scene.characters){
        const rotations=new Float32Array(previewJoints*4),translations=new Float32Array(previewJoints*3)
        const scales=new Float32Array(previewJoints*3)
        writeFrame(frame.characters[char.id],rest,previewJoints,
          rotations,translations,scales,new Euler(0,0,0,'ZYX'),new Quaternion(),new Quaternion())
        result[char.id]={rotations,translations,scales}
      }
      return {characters:result,anchors:frame.anchors}
    },
  }
}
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
import {Euler,Quaternion} from 'three'
import {createSceneSample} from './scene-schema.js'

const previewJoints=342,previewFps=30

// One shared helper for every character: ZYX Euler radians become a
// quaternion, translation passes through and scale deltas become 1+delta.
function writeFrame(pose,joints,rotations,translations,scales,euler,rotation){
  for(let i=0;i<joints;i++){
    const k=9*i
    euler.set(pose[k+3],pose[k+4],pose[k+5],'ZYX')
    rotation.setFromEuler(euler).toArray(rotations,4*i)
    const t=3*i
    translations[t]=pose[k];translations[t+1]=pose[k+1];translations[t+2]=pose[k+2]
    scales[t]=1+pose[k+6];scales[t+1]=1+pose[k+7];scales[t+2]=1+pose[k+8]
  }
}

// scene: a parsed v0 scene (any character count — parseScene only enforces
// ≥1). channels/jointNames follow createSceneSample: configure-layout
// Float32Arrays and the rig names the anchors resolve against. Returns
// {length, fps, frames, characters:[{id, sampler()}], sample(t)} where
// sample(t) yields {characters:{id:{rotations,translations,scales}}, anchors}.
export function createScenePreview(scene,options={}){
  const jointNames=options?.jointNames
  if(!Array.isArray(jointNames)||jointNames.length!==previewJoints)
    throw new RangeError('Scene preview channels describe '+(jointNames?.length??0)+' joints; the preview layout holds '+previewJoints)
  const sampled=createSceneSample(scene,{...options,jointNames})
  const fps=options?.fps??previewFps
  const frames=Math.max(2,Math.ceil(sampled.length*fps-1e-7)+1)
  const characters=scene.characters.map(char=>{
    const rotations=new Float32Array(previewJoints*4),translations=new Float32Array(previewJoints*3)
    const scales=new Float32Array(previewJoints*3),out={rotations,translations,scales}
    const euler=new Euler(0,0,0,'ZYX'),rotation=new Quaternion()
    return {
      id:char.id,
      // Cyclically wrapped like the scene itself; non-finite time propagates
      // the scene's RangeError ('Scene time must be finite').
      sampler(){
        return seconds=>{
          writeFrame(sampled.sample(seconds).characters[char.id],previewJoints,
            rotations,translations,scales,euler,rotation)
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
        writeFrame(frame.characters[char.id],previewJoints,
          rotations,translations,scales,new Euler(0,0,0,'ZYX'),new Quaternion())
        result[char.id]={rotations,translations,scales}
      }
      return {characters:result,anchors:frame.anchors}
    },
  }
}
// Two-character scene data (JSON v0) and playback sampling.
//
// A scene lists characters with pose-scene segments (or bare pose ids, which
// normalize with DEFAULT_SEGMENT_SECONDS), optional contact anchors and the
// props/events payload. parseScene validates, normalizes and freezes the
// result; re-parsing a parsed scene is a no-op (idempotent — the migration
// surface for any future v1 must keep that property).
//
// Contact anchors bind character B to character A through the sole-style
// contactDelta path only: the offset is the vertical distance from B's partB
// lowest point up to A's partA lowest point at the same instant. The
// hand/triangle path needs skin geometry plus a BVH and is deferred to a
// later milestone (OQ1); this contract must survive that work.
//
// Sampling keeps the pose-scene EC8 invariant: every sample(t) call returns
// freshly allocated buffers, and two createSceneSample calls on the same
// scene share no scratch state.
import {poseIds} from '../posing/poses.js'
import {createPoseScene} from './pose-scene.js'
import {contactDelta} from '../posing/contact-pose.js'

// Bare pose-id entries normalize with this duration, matching restSit.
export const DEFAULT_SEGMENT_SECONDS=4

const knownPoses=new Set(poseIds)
const isNonEmptyString=value=>typeof value==='string'&&value.length>0

function parsePoses(id,poses){
  if(!Array.isArray(poses)||poses.length===0)throw new RangeError('Character '+id+' needs at least one pose')
  return poses.map(entry=>{
    if(typeof entry==='string'){
      if(!knownPoses.has(entry))throw new RangeError('Unknown pose in character '+id+': '+entry)
      return {pose:entry,seconds:DEFAULT_SEGMENT_SECONDS}
    }
    if(!entry||typeof entry!=='object')throw new RangeError('Invalid pose entry in character '+id)
    const {pose,seconds}=entry
    if(!knownPoses.has(pose))throw new RangeError('Unknown pose in character '+id+': '+pose)
    if(!Number.isFinite(seconds)||seconds<=0)throw new RangeError('Segment seconds must be positive in character '+id+': '+JSON.stringify(seconds))
    return {pose,seconds}
  })
}

// Accepts a JSON string or an already-parsed object (including a scene this
// module produced — parsing is idempotent).
export function parseScene(json){
  if(typeof json==='string'){
    try{json=JSON.parse(json)}
    catch{throw new RangeError('Scene JSON is malformed')}
  }
  if(!json||typeof json!=='object'||Array.isArray(json))throw new RangeError('Scene must be an object')
  const version=json.version??0
  if(version!==0)throw new RangeError('Unknown scene version: '+version)
  const raw=json.characters
  if(!Array.isArray(raw)||raw.length===0)throw new RangeError('Scene needs at least one character')
  const ids=new Set()
  for(const char of raw){
    if(!char||typeof char!=='object')throw new RangeError('Characters must be objects')
    if(!isNonEmptyString(char.id))throw new RangeError('Character needs a non-empty id')
    if(ids.has(char.id))throw new RangeError('Duplicate character id: '+char.id)
    ids.add(char.id)
  }
  const characters=raw.map(char=>{
    if(char.ref!==undefined&&!isNonEmptyString(char.ref))throw new RangeError('Character ref must be a non-empty string: '+char.id)
    return {id:char.id,ref:char.ref,poses:parsePoses(char.id,char.poses),contactAnchors:[]}
  })
  const byId=new Map(characters.map(char=>[char.id,char]))
  for(const [index,char] of raw.entries()){
    const anchors=char.contactAnchors??[]
    if(!Array.isArray(anchors))throw new RangeError('contactAnchors must be an array: '+char.id)
    byId.get(char.id).contactAnchors=anchors.map(anchor=>{
      if(!anchor||typeof anchor!=='object')throw new RangeError('Contact anchors must be objects: '+char.id)
      const {a,b,partA,partB}=anchor
      if(!ids.has(a))throw new RangeError('Unknown anchor character a: '+a)
      if(!ids.has(b))throw new RangeError('Unknown anchor character b: '+b)
      if(a===b)throw new RangeError('Anchor characters must differ: '+a+' / '+b)
      if(!isNonEmptyString(partA))throw new RangeError('Anchor partA must be a non-empty string ('+a+' → '+b+')')
      if(!isNonEmptyString(partB))throw new RangeError('Anchor partB must be a non-empty string ('+a+' → '+b+')')
      return {a,b,partA,partB}
    })
  }
  const props=json.props??[],events=json.events??[]
  if(!Array.isArray(props))throw new RangeError('Scene props must be an array')
  if(!Array.isArray(events))throw new RangeError('Scene events must be an array')
  for(const char of characters){
    char.poses=Object.freeze(char.poses.map(segment=>Object.freeze({...segment})))
    char.contactAnchors=Object.freeze(char.contactAnchors.map(anchor=>Object.freeze({...anchor})))
    Object.freeze(char)
  }
  return Object.freeze({version,characters:Object.freeze(characters),props:Object.freeze([...props]),events:Object.freeze([...events])})
}

// channels: {characterId: {poseId: Float32Array}} in the configure layout
// (nine floats per joint). jointNames: the rig names the anchors resolve
// against. Returns {length, sample(t)}; sample(t) yields
// {characters: {id: Float32Array}, anchors: [{a,b,partA,partB,offset}]}.
// An anchor offset is null (never thrown) when a part name resolves to no
// joint, or to a joint outside the receiving character's channels (EC10).
// length is the longest character scene; each character wraps on its own.
export function createSceneSample(scene,options={}){
  const characters=scene?.characters
  if(!Array.isArray(characters)||!characters.length)throw new RangeError('Scene needs at least one character')
  const jointNames=options?.jointNames
  if(!Array.isArray(jointNames)||!jointNames.length)throw new RangeError('Scene sampling needs joint names')
  const channels=options?.channels
  if(!channels||typeof channels!=='object')throw new RangeError('Scene needs a channels map')
  const built=characters.map(char=>{
    const map=channels[char.id]
    if(!map||typeof map!=='object')throw new RangeError('Missing pose channels for character: '+char.id)
    const size=map[char.poses[0].pose]?.length
    if(!Number.isInteger(size)||size%9!==0)throw new RangeError('Pose channels must hold nine floats per joint: '+size)
    if(jointNames.length!==size/9)throw new RangeError('Joint names describe '+jointNames.length+' joints; the channels describe '+size/9)
    const poseScene=createPoseScene(char.poses,map)
    return {id:char.id,scene:poseScene,sampler:poseScene.sampler()}
  })
  const length=Math.max(...built.map(entry=>entry.scene.length))
  // Exact joint names first, then part prefixes ('foot_l' also covers
  // 'foot_l_toe'-style children), mirroring the sole-style part matching.
  const resolve=name=>{
    const indices=[]
    jointNames.forEach((joint,i)=>{if(joint===name||joint.startsWith(name+'_'))indices.push(i)})
    return indices
  }
  const bindings=characters.flatMap(char=>char.contactAnchors??[]).map(anchor=>({
    ...anchor,
    source:resolve(anchor.partA),
    target:resolve(anchor.partB),
  }))
  function sample(t){
    const poses={}
    for(const entry of built)poses[entry.id]=entry.sampler(t)
    const anchors=bindings.map(binding=>{
      const {a,b,partA,partB,source,target}=binding
      const frame={a,b,partA,partB,offset:null}
      if(!source.length||!target.length)return frame
      const src=poses[a],dst=poses[b]
      if(source.some(i=>i>=src.length/9)||target.some(i=>i>=dst.length/9))return frame
      let height=Infinity
      for(const i of source)height=Math.min(height,src[3*i+1])
      // Sole-style contactDelta: lift B's lowest partB point up to A's
      // anchor-part height, exactly like capturePosture → fitPosture.
      const delta=contactDelta({positions:dst},{i:target[0],sole:target,vertices:null,weights:null,height})
      for(const i of target){
        const k=3*i
        dst[k]+=delta.x
        dst[k+1]+=delta.y
        dst[k+2]+=delta.z
      }
      frame.offset=delta
      return frame
    })
    return {characters:poses,anchors}
  }
  return {length,sample}
}
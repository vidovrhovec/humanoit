// Scene preview page renderer — Route 2 (standalone). One Epic surface
// (readEpic) feeds two skinned-mesh characters; every pose comes from
// createScenePreview sampler frames in the preview layout: 342 joints,
// four quaternion components per joint, three translation/scale components.
// Those constants are mirrored in scene-preview.js, pose-scene.js and
// take.js (RG2) — a layout change must move all three.
//
// Character B is placed by the resolved contact anchors of sample(t):
// every anchor whose b is B contributes its {x,y,z} offset; an offset:null
// anchor (unresolvable parts, scene-schema EC10) leaves B unshifted.
//
// The module stays DOM-optional at import time (AC4): node tests import it
// with stub hosts and injectable loaders; the browser entry runs only when
// a document exists. Pose channels compile at runtime from the bundled
// pose templates against the loaded rig — the same path sequence-panel.js
// uses for the editor's pose scenes — so no channel data ships with the
// page (AGENTS.md restricted assets).
import {
  AmbientLight,Bone,BufferAttribute,BufferGeometry,DirectionalLight,Group,Matrix4,
  MeshStandardMaterial,PerspectiveCamera,Scene,Skeleton,SkinnedMesh,WebGLRenderer,
} from 'three'
import {configure} from '../posing/poses.js'
import {createScenePreview,restFrame} from './scene-preview.js'
import {DEMO_SCENE} from './scene-preview-demo.js'

// EC8 — the wrap period is the scene's own length in seconds
// (preview.length), never a frames/fps rounding. EC9 — a degenerate length
// returns zero instead of dividing by it. EC1 — non-finite time carries the
// scene's own message ('Scene time must be finite').
export function wrapTime(time,length){
  if(!Number.isFinite(time))throw new RangeError('Scene time must be finite')
  if(!(length>0))return 0
  const wrapped=time%length
  return wrapped<0?wrapped+length:wrapped
}

// AC8/EC5 — accumulate every anchor whose b is `id`; offset:null anchors
// contribute nothing. Returns null when no anchor applies.
export function anchorOffset(anchors,id){
  let offset=null
  for(const anchor of anchors??[]){
    if(anchor?.b!==id||!anchor.offset)continue
    offset??={x:0,y:0,z:0}
    offset.x+=anchor.offset.x
    offset.y+=anchor.offset.y
    offset.z+=anchor.offset.z
  }
  return offset
}

// EC6 — a character sampler reuses one output object per sampler, so a
// frame is copied before the next sample call can overwrite it.
export function snapshotFrame(frame){
  return {
    rotations:frame.rotations.slice(),
    translations:frame.translations.slice(),
    scales:frame.scales.slice(),
  }
}

// The preview frame layout becomes each bone's local transform:
// quaternion from rotations[4i..], position from translations[3i..],
// scale from scales[3i..]. No existing frame→bone applier was found
// (frame.js consumes clip keys through the retargeter), so this is the
// minimal compose glue the plan sanctions.
export function applyFrame(bones,frame){
  if(frame.rotations.length!==4*bones.length||frame.translations.length!==3*bones.length||frame.scales.length!==3*bones.length)
    throw new RangeError('Scene frame width does not match the rig ('+bones.length+' joints)')
  for(let i=0;i<bones.length;i++){
    const bone=bones[i]
    bone.quaternion.fromArray(frame.rotations,4*i)
    bone.position.fromArray(frame.translations,3*i)
    bone.scale.fromArray(frame.scales,3*i)
  }
}

// Compile pose channels in the configure layout (nine floats per joint)
// from the bundled templates against the loaded rig — the runtime path
// sequence-panel.js uses (poseSceneChannels). The lying and reclined
// templates read no rest model (legs.js returns early for them); a future
// standing pose would need a solved rest, which this standalone route
// does not build.
export function scenePoseChannels(rig,poses,rest=null){
  const angles=configure(rig)
  const scratch=new Float64Array(rig.jointNames.length*9)
  const map={}
  for(const pose of new Set(poses)){
    scratch.fill(0)
    angles(scratch,pose,{},rest)
    map[pose]=Float32Array.from(scratch)
  }
  return map
}

export function createSurfaceGeometry(surface){
  const geometry=new BufferGeometry()
  geometry.setAttribute('position',new BufferAttribute(surface.anchor,3))
  geometry.setAttribute('skinIndex',new BufferAttribute(surface.skinIndices,4))
  geometry.setAttribute('skinWeight',new BufferAttribute(surface.skinWeights,4))
  geometry.setIndex(new BufferAttribute(surface.triangles,1))
  return geometry
}

// One THREE Group per character: a named bone hierarchy from the surface's
// jointNames/parents plus one SkinnedMesh bound to it. Both characters are
// built from the same surface and may share one geometry and material.
// The bind pose is `bindFrame` when given (the scene's first frame keeps
// the authored rest surface as the neutral state); otherwise the bones
// bind at identity.
export function createCharacterRig(surface,options={}){
  const jointNames=surface.jointNames
  if(!Array.isArray(jointNames)||!jointNames.length)throw new RangeError('Scene rig needs joint names')
  // The surface ships parents as an object map ({0:-1,1:0,…}); accept both
  // shapes before the hierarchy checks.
  const raw=surface.parents
  const len=jointNames.length
  let parents=null
  if(raw&&typeof raw==='object'){
    // Arrays and typed arrays carry .length; plain object maps ({0:-1,…})
    // do not. Both shapes must describe exactly this many joints.
    if(Array.isArray(raw)||ArrayBuffer.isView(raw)){if(raw.length===len)parents=Array.from(raw)}
    else{
      const cand=Array.from({length:len},(_,i)=>raw[i])
      if(cand.every(p=>Number.isInteger(p)&&p>=-1&&p<len))parents=cand
    }
  }
  if(!parents||parents.length!==jointNames.length||parents[0]!==-1)
    throw new RangeError('Scene rig hierarchy does not match the joint names')
  if(!surface.anchor||!surface.triangles||!surface.skinIndices||!surface.skinWeights)
    throw new RangeError('Scene rig needs a skinned surface')
  const group=new Group()
  const bones=jointNames.map(name=>Object.assign(new Bone(),{name}))
  for(let i=0;i<bones.length;i++){
    const parent=parents[i]
    ;(parent<0?group:bones[parent]).add(bones[i])
  }
  const skeleton=new Skeleton(bones)
  const geometry=options.geometry??createSurfaceGeometry(surface)
  const mesh=new SkinnedMesh(geometry,options.material??new MeshStandardMaterial({name:'Scene character'}))
  group.add(mesh)
  if(options.bindFrame)applyFrame(bones,options.bindFrame)
  group.updateMatrixWorld(true)
  mesh.bind(skeleton,new Matrix4())
  return {group,bones,skeleton,mesh,geometry}
}

// The browser path: one readEpic surface for both characters. Imported
// lazily so node tests never pull the character pack machinery (AC4).
// Shared with the GLB spike page so both entries load the same body.
export async function loadEpicBody(){
  const {readEpic}=await import('../epic/archive.js')
  return readEpic()
}

// EC7 — a host's preview is retired when the host starts another one, so
// no loop survives a replacement.
const activePreviews=new WeakMap()

// options (all injectable for tests): scene (default DEMO_SCENE),
// loadBody (default the lazy readEpic), channels (flat {poseId: Float32Array}
// map, default compiled from the bundled templates), schedule/cancel/now
// (default requestAnimationFrame/cancelAnimationFrame/performance.now).
// A host with appendChild is a DOM element and gets a WebGLRenderer,
// camera and lights; any other host may expose render(state) as an
// observer. Returns {stop, step, preview, rigs, container, stopped}.
export async function startScenePreview(host,options={}){
  activePreviews.get(host)?.stop()
  const scene=options.scene??DEMO_SCENE
  // EC2 — a missing character pack rejects here; the page entry shows the
  // retry panel instead of a blank canvas.
  const surface=await (options.loadBody??loadEpicBody)()
  const poses=scene.characters.flatMap(char=>char.poses.map(segment=>segment.pose))
  const flat=options.channels??scenePoseChannels(surface,poses)
  const channels=Object.fromEntries(scene.characters.map(char=>
    [char.id,Object.fromEntries(char.poses.map(segment=>[segment.pose,flat[segment.pose]]))]))
  // EC3 — a rig with the wrong joint count throws the 342-joint RangeError
  // from createScenePreview before anything is built.
  // AC4 — the rest offsets live on the surface (jointBase/jointRotation),
  // not in the pose channels, so the preview composes them and both rigs
  // bind against the zero-channel rest frame: skinning stays neutral.
  const rest={joints:surface.jointBase,rotations:surface.jointRotation,parents:surface.parents}
  const preview=createScenePreview(scene,{jointNames:surface.jointNames,channels,rest})
  const geometry=createSurfaceGeometry(surface)
  const material=options.material??new MeshStandardMaterial({name:'Scene character'})
  const container=new Group()
  container.name='scene-preview'
  const reads=preview.characters.map(character=>character.sampler())
  const bindFrames=preview.characters.map(()=>restFrame(rest))
  const rigs=preview.characters.map((character,index)=>{
    const rig=createCharacterRig(surface,{geometry,material,bindFrame:bindFrames[index]})
    rig.group.name=character.id
    const placement=character.placement
    if(placement){
      rig.group.rotation.y=placement.heading??0
      rig.group.position.set(placement.x??0,placement.y??0,placement.z??0)
    }
    container.add(rig.group)
    return rig
  })
  let render=null,renderer=null
  if(typeof host?.appendChild==='function'){
    // three r181 rethrows through its own catch parameter when context
    // creation fails, so probe first and report a readable reason instead.
    const probe=document.createElement('canvas')
    if(!probe.getContext('webgl2')&&!probe.getContext('webgl'))
      throw new Error('WebGL is unavailable in this browser — open the scene on a GPU machine')
    renderer=new WebGLRenderer({antialias:true,alpha:true})
    const width=host.clientWidth||host.offsetWidth||640
    const height=host.clientHeight||host.offsetHeight||480
    renderer.setSize(width,height)
    host.replaceChildren()
    host.appendChild(renderer.domElement)
    const world=new Scene()
    world.add(container)
    world.add(new AmbientLight(0xffffff,.55))
    const key=new DirectionalLight(0xffffff,1.4)
    key.position.set(2.5,3.5,2)
    world.add(key)
    const camera=new PerspectiveCamera(45,width/height,.05,60)
    camera.position.set(2.6,1.7,3)
    camera.lookAt(0,.7,0)
    render=()=>renderer.render(world,camera)
  }
  const schedule=options.schedule??(callback=>requestAnimationFrame(callback))
  const cancel=options.cancel??(handle=>cancelAnimationFrame(handle))
  const now=options.now??(()=>performance.now()/1000)
  // EC4 — a one-character scene has no B, so no anchor placement applies.
  const secondId=preview.characters[1]?.id
  const origin=now()
  let stopped=false,handle
  function step(seconds){
    if(stopped)return null
    // EC1 — clamp a non-finite clock before wrapping so NaN never reaches
    // the bones; the sampler itself propagates its own RangeError.
    const time=Number.isFinite(seconds)?wrapTime(seconds,preview.length):0
    const frame=preview.sample(time)
    const consumed={}
    for(const [index,rig] of rigs.entries()){
      // EC6 — copy the frame before the next sample call overwrites the
      // sampler's reused output object.
      const snapshot=snapshotFrame(reads[index](time))
      applyFrame(rig.bones,snapshot)
      rig.group.updateMatrixWorld(true)
      rig.skeleton.update()
      consumed[preview.characters[index].id]=snapshot
    }
    // AC8 — character B is placed by the resolved anchor offsets; an
    // offset:null anchor leaves it unshifted (EC5).
    const offset=anchorOffset(frame.anchors,secondId)
    const secondPlacement=preview.characters[1]?.placement
    if(rigs[1])rigs[1].group.position.set(
      (secondPlacement?.x??0)+(offset?.x??0),
      (secondPlacement?.y??0)+(offset?.y??0),
      (secondPlacement?.z??0)+(offset?.z??0))
    const state={time,anchors:frame.anchors,offset,consumed}
    render?.()
    if(typeof host?.render==='function')host.render(state)
    return state
  }
  function tick(){
    if(stopped)return
    step((now()-origin)/1000)
    handle=schedule(tick)
  }
  handle=schedule(tick)
  const playback={
    // EC7 — stop cancels the loop and disposes the shared resources;
    // double stop is idempotent and groups detach from the container.
    stop(){
      if(stopped)return
      stopped=true
      cancel(handle)
      for(const rig of rigs)rig.group.removeFromParent()
      for(const rig of rigs)rig.skeleton.dispose()
      geometry.dispose()
      material.dispose()
      if(renderer){renderer.dispose();renderer.domElement.remove()}
      if(activePreviews.get(host)===playback)activePreviews.delete(host)
    },
    step,preview,rigs,container,
    get stopped(){return stopped},
  }
  activePreviews.set(host,playback)
  return playback
}

// EC2 — a failing body load surfaces as a retry panel instead of a blank
// canvas, mirroring start.js's pack-message panel. Node-safe: returns null
// without a document.
export function showFailure(host,error){
  if(typeof document==='undefined'||typeof host?.replaceChildren!=='function')return null
  const panel=document.createElement('section')
  panel.className='pack-message'
  panel.innerHTML=`<h1>Scene preview failed</h1><p>${error.message}</p>`+
    '<p>Choose Set up packages to download missing character files.</p><button type="button">Try again</button>'
  panel.querySelector('button').onclick=()=>location.reload()
  host.replaceChildren(panel)
  return panel
}

// Browser entry: start.js routes data-entry="scene" here by importing this
// module (the entry takes no arguments, like body/main.js). Guarded so the
// module stays importable in node (AC4).
async function start(){
  const host=document.querySelector('#app')
  try{await startScenePreview(host)}
  catch(error){showFailure(host,error)}
}
if(typeof document!=='undefined')start()
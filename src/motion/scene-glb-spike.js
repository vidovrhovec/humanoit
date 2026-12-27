// GLB round-trip spike: the two-character demo scene is posed, exported
// through GLTFExporter, re-imported through GLTFLoader and played back from
// the imported skeleton. This is the engine contract proof — pose kept
// (the mcp 'rigged' preset), bone names intact, skinning intact — before any
// external engine touches the output.
import {
  AmbientLight,DirectionalLight,Group,MeshStandardMaterial,
  PerspectiveCamera,Scene,WebGLRenderer,
} from 'three'
import {GLTFExporter} from 'three/addons/exporters/GLTFExporter.js'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import {createScenePreview,restFrame} from './scene-preview.js'
import {DEMO_SCENE} from './scene-preview-demo.js'
import {
  scenePoseChannels,createCharacterRig,createSurfaceGeometry,loadEpicBody,
  snapshotFrame,applyFrame,anchorOffset,wrapTime,showFailure,createSvgView,
} from './scene-preview-page.js'

// One posed character leaves as binary GLTF. The exporter hands back an
// ArrayBuffer for {binary:true}; anything else is a contract break.
export async function exportCharacterGLB(group){
  const bytes=await new GLTFExporter().parseAsync(group,{binary:true})
  if(!(bytes instanceof ArrayBuffer))
    throw new RangeError('Character export must return binary GLTF')
  return bytes
}

// One GLB comes back as a skinned rig. Bone order must mirror the surface
// joint order — the playback drives bones by index, so any drift throws.
export async function importCharacterGLB(bytes,name){
  const {scene}=await new GLTFLoader().parseAsync(bytes,'')
  scene.updateMatrixWorld(true)
  const mesh=scene.getObjectByProperty('isSkinnedMesh',true)
  if(!mesh)throw new RangeError('Imported GLB carries no skinned mesh'+(name?': '+name:''))
  return {scene,mesh,bones:mesh.skeleton.bones,skeleton:mesh.skeleton}
}

// options (all injectable for tests): scene, loadBody, channels, exporter,
// loader, material, schedule/cancel/now. A host with appendChild gets a
// WebGLRenderer, camera, lights and a play/scrub bar; any other host may
// expose render(state). Returns {stop, step, preview, imported, container}.
export async function startGlbspike(host,options={}){
  const scene=options.scene??DEMO_SCENE
  const surface=await (options.loadBody??loadEpicBody)()
  const poses=scene.characters.flatMap(char=>char.poses.map(segment=>segment.pose))
  const flat=options.channels??scenePoseChannels(surface,poses)
  const channels=Object.fromEntries(scene.characters.map(char=>
    [char.id,Object.fromEntries(char.poses.map(segment=>[segment.pose,flat[segment.pose]]))]))
  // AC4 — rest lives on the surface; both rigs bind against the rest frame.
  const rest={joints:surface.jointBase,rotations:surface.jointRotation,parents:surface.parents}
  const preview=createScenePreview(scene,{jointNames:surface.jointNames,channels,rest})
  const geometry=createSurfaceGeometry(surface)
  const material=options.material??new MeshStandardMaterial({name:'Scene character'})
  const bindFrames=preview.characters.map(()=>restFrame(rest))
  const reads=preview.characters.map(character=>character.sampler())
  // EC10 — the source rigs exist only to be exported; pose them first so the
  // exported GLB carries the pose, not the rest bind.
  const sources=preview.characters.map((character,index)=>{
    const rig=createCharacterRig(surface,{geometry,material,bindFrame:bindFrames[index]})
    rig.group.name=character.id
    applyFrame(rig.bones,snapshotFrame(reads[index](2)))
    rig.group.updateMatrixWorld(true)
    return rig
  })
  const exported=[]
  for(const rig of sources)
    exported.push(options.exporter?await options.exporter(rig.group):await exportCharacterGLB(rig.group))
  const imported=[]
  for(const [index,bytes] of exported.entries()){
    const entry=options.loader?await options.loader(bytes,preview.characters[index].id)
      :await importCharacterGLB(bytes,preview.characters[index].id)
    if(entry.bones.length!==surface.jointNames.length)
      throw new RangeError('Imported rig holds '+entry.bones.length+' bones; the surface has '+surface.jointNames.length)
    for(const [boneIndex,bone] of entry.bones.entries())
      if(bone.name!==surface.jointNames[boneIndex])
        throw new RangeError('Imported bone name drifts at '+boneIndex+': '+bone.name+' != '+surface.jointNames[boneIndex])
    imported.push(entry)
  }
  const container=new Group()
  container.name='scene-glb-spike'
  const placements=preview.characters.map(character=>character.placement)
  for(const [index,entry] of imported.entries()){
    const group=new Group()
    group.name=preview.characters[index].id
    const placement=placements[index]
    if(placement){
      group.rotation.y=placement.heading??0
      group.position.set(placement.x??0,placement.y??0,placement.z??0)
    }
    group.add(entry.scene)
    container.add(group)
    entry.group=group
  }
  let render=null,renderer=null,fallback=null,controls=null
  if(typeof host?.appendChild==='function'){
    // three r181 rethrows through its own catch parameter when context
    // creation fails, so probe first: no GPU gets the SVG skeleton view.
    const probe=document.createElement('canvas')
    if(!probe.getContext('webgl2')&&!probe.getContext('webgl')){
      fallback=createSvgView(host)
    }else{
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
    // A play toggle and a scrub bar: enough to feel the scene by hand.
    const bar=document.createElement('div')
    bar.style.cssText='display:flex;gap:8px;align-items:center;padding:6px'
    const toggle=document.createElement('button')
    toggle.textContent='Pause'
    const scrub=document.createElement('input')
    scrub.type='range'
    scrub.min='0'
    scrub.max=String(preview.length)
    scrub.step='0.05'
    scrub.value='0'
    const label=document.createElement('span')
    label.textContent='t=0.00s'
    bar.append(toggle,scrub,label)
    host.appendChild(bar)
    toggle.addEventListener('click',()=>{running=!running;toggle.textContent=running?'Pause':'Play'})
    scrub.addEventListener('input',()=>{paused=true;step(Number(scrub.value))})
    controls={toggle,scrub,label}
    }
  }
  const schedule=options.schedule??(callback=>requestAnimationFrame(callback))
  const cancel=options.cancel??(handle=>cancelAnimationFrame(handle))
  const now=options.now??(()=>performance.now()/1000)
  const secondId=preview.characters[1]?.id
  const origin=now()
  let stopped=false,handle,running=true,paused=false
  function step(seconds){
    if(stopped)return null
    const time=Number.isFinite(seconds)?seconds:0
    if(controls){controls.scrub.value=String(time);controls.label.textContent='t='+time.toFixed(2)+'s'}
    const frame=preview.sample(time)
    const consumed={}
    for(const [index,entry] of imported.entries()){
      const snapshot=snapshotFrame(reads[index](time))
      applyFrame(entry.bones,snapshot)
      entry.group.updateMatrixWorld(true)
      entry.skeleton.update()
      consumed[preview.characters[index].id]=snapshot
    }
    // AC8 — B carries its static placement plus the resolved anchor offset.
    const offset=anchorOffset(frame.anchors,secondId)
    const secondPlacement=placements[1]
    if(imported[1])imported[1].group.position.set(
      (secondPlacement?.x??0)+(offset?.x??0),
      (secondPlacement?.y??0)+(offset?.y??0),
      (secondPlacement?.z??0)+(offset?.z??0))
    const state={time,anchors:frame.anchors,offset,consumed}
    if(fallback)fallback.draw(imported)
    render?.()
    if(typeof host?.render==='function')host.render(state)
    return state
  }
  function tick(){
    if(stopped)return
    if(running&&!paused)step(wrapTime(now()-origin,preview.length))
    handle=schedule(tick)
  }
  handle=schedule(tick)
  return {
    stop(){
      if(stopped)return
      stopped=true
      cancel(handle)
    },
    step,preview,imported,container,exported,
    get stopped(){return stopped},
  }
}

// Browser entry: start.js routes data-entry="glbSpike" here by importing this
// module. Guarded so the module stays importable in node.
async function start(){
  const host=document.querySelector('#app')
  try{await startGlbspike(host)}
  catch(error){showFailure(host,error)}
}
if(typeof document!=='undefined')start()
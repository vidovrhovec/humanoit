// Visual proof for two-character scenes without WebGL: build both rigs from
// the bundled demo scene, step them to a chosen time, and project every bone
// link into an SVG. Same code path as scene-preview.html (createCharacterRig,
// applyFrame, anchorOffset), minus the GL renderer.
import {writeFile} from 'node:fs/promises'
import {MeshStandardMaterial,PerspectiveCamera,Vector3} from 'three'
import {readEpic} from '../../src/epic/archive.js'
import {DEMO_SCENE} from '../../src/motion/scene-preview-demo.js'
import {createScenePreview,restFrame} from '../../src/motion/scene-preview.js'
import {
  scenePoseChannels,createCharacterRig,createSurfaceGeometry,
  snapshotFrame,applyFrame,anchorOffset,wrapTime,
} from '../../src/motion/scene-preview-page.js'

const time=Number(process.argv[2]??2.0)
const surface=await readEpic()
const poses=DEMO_SCENE.characters.flatMap(char=>char.poses.map(segment=>segment.pose))
const flat=scenePoseChannels(surface,poses)
const channels=Object.fromEntries(DEMO_SCENE.characters.map(char=>
  [char.id,Object.fromEntries(char.poses.map(segment=>[segment.pose,flat[segment.pose]]))]))
// The rest bind lives on the surface (jointBase/jointRotation), not in the
// pose channels — the same wiring as startScenePreview, so the proof script
// exercises the fixed path and binds at rest.
const rest={joints:surface.jointBase,rotations:surface.jointRotation,parents:surface.parents}
const preview=createScenePreview(DEMO_SCENE,{jointNames:surface.jointNames,channels,rest})
const geometry=createSurfaceGeometry(surface)
const material=new MeshStandardMaterial({name:'Scene character'})
const bindFrames=preview.characters.map(()=>restFrame(rest))
const reads=preview.characters.map(character=>character.sampler())
const rigs=preview.characters.map((character,index)=>{
  const rig=createCharacterRig(surface,{geometry,material,bindFrame:bindFrames[index]})
  rig.group.name=character.id
  const placement=character.placement
  if(placement){
    rig.group.rotation.y=placement.heading??0
    rig.group.position.set(placement.x??0,placement.y??0,placement.z??0)
  }
  return rig
})

const frame=preview.sample(wrapTime(time,preview.length))
for(const [index,rig] of rigs.entries()){
  applyFrame(rig.bones,snapshotFrame(reads[index](time)))
  rig.group.updateMatrixWorld(true)
}
const secondId=preview.characters[1]?.id
const offset=anchorOffset(frame.anchors,secondId)
if(rigs[1]){
  const secondPlacement=preview.characters[1]?.placement
  rigs[1].group.position.set(
    (secondPlacement?.x??0)+(offset?.x??0),
    (secondPlacement?.y??0)+(offset?.y??0),
    (secondPlacement?.z??0)+(offset?.z??0))
}
if(rigs[1])rigs[1].group.updateMatrixWorld(true)

const camera=new PerspectiveCamera(45,1.6,.05,60)
camera.position.set(2.6,1.7,3)
camera.lookAt(0,.7,0)
camera.updateMatrixWorld(true)
const project=v=>{
  const p=v.clone().project(camera)
  return [(p.x+1)/2*960,(1-p.y)/2*600]
}
const colors={ada:'#7fb4ff',bo:'#ffb47f'}
const svg=['<svg xmlns="http://www.w3.org/2000/svg" width="960" height="600">',
  '<rect width="100%" height="100%" fill="#14181c"/>']
for(const rig of rigs){
  const color=colors[rig.group.name]??'#99aabb'
  rig.group.traverse(node=>{
    if(!node.isBone)return
    const parent=node.parent
    if(!parent||!(parent.isBone||parent===rig.group))return
    const [x1,y1]=project(parent.getWorldPosition(new Vector3()))
    const [x2,y2]=project(node.getWorldPosition(new Vector3()))
    svg.push(`<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${color}" stroke-width="2.5"/>`)
  })
  const head=rig.bones.find(bone=>bone.name==='head')
  if(head){
    const [x,y]=project(head.getWorldPosition(new Vector3()))
    svg.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="9" fill="${color}"/>`)
  }
  svg.push(`<text x="14" y="${rig.group.name==='ada'?24:44}" fill="${color}" font-family="monospace" font-size="16">${rig.group.name}</text>`)
}
svg.push(`<text x="14" y="584" fill="#8899aa" font-family="monospace" font-size="14">t=${time.toFixed(2)}s · anchors: ${JSON.stringify(frame.anchors.map(anchor=>anchor.b??anchor.id))}</text>`)
svg.push('</svg>')
await writeFile('/tmp/scene-skeleton.svg',svg.join('\n'))
console.log('SVG written: /tmp/scene-skeleton.svg · offset B:',JSON.stringify(offset))
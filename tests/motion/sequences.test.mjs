import test from 'node:test'
import assert from 'node:assert/strict'
import {clips,loadClip as get} from '../../src/motion/clip.js'
import {faceCSV,faceCSVTemplate,sequenceCatalog,sequencePair,sequenceInfo,templateIds,poseSceneIds,poseSceneCatalog,poseSceneClip} from '../../src/motion/sequences.js'
import {poseScenes} from '../../src/motion/pose-scene.js'

// Synthetic preview-width fixture: 342 joints × 9 configure floats.
const wide=seed=>{const a=new Float32Array(342*9);for(let i=0;i<a.length;i++)a[i]=seed+.0025*(i%342);return a}
const rig342={jointNames:Array.from({length:342},(_,i)=>'joint_'+i)}

const options={rig:{jointNames:['pelvis','head'],head:{rawControls:['jawOpen']}}}
test('The specific list references the exact primary and secondary templates',async()=>{
 assert.deepEqual(Object.keys(clips),templateIds)
 assert.equal(templateIds.length,1)
 for(const id of templateIds){
  const original=await get(id)
  for(const key of ['face','body']){
   const indexed=sequenceCatalog[id][key]
   assert.equal(!!indexed,!!original[key])
   if(indexed)for(const field of ['asset','frames','fps'])assert.equal(indexed[field],original[key][field])
  }
  const pair=await sequencePair(id,id,null,async()=>original)
  for(const k of ['fps','length','frames'])assert.equal(pair[k],original[k])
  const sample=pair.sampler(options),same=original.sampler(options)
  for(const t of [0,.437*pair.length,pair.length]){
    const ref=same(t),test=sample(t)
    assert.deepEqual(test.raw,ref.raw)
    if(pair.body)for(const kind of ['rotations','translations','scales'])assert.deepEqual(test[kind],ref[kind])
  }
 }
})
test('Body sets the duration and the face can use the original keys beyond its former pairing',async()=>{
 const body=await get('Idle'),face=body
 const cached=()=>body
 const a=await sequencePair('Idle','Idle',null,cached)
 assert.equal(a.length,body.length)
 const b=await sequencePair('','Idle',null,cached)
 assert.equal(b.length,(face.face.frames-1)/face.face.fps)
 assert.ok(b.length>face.length)
 const x=a.sampler(options),y=b.sampler(options),z=body.sampler(options)
 for(const t of [1.87,b.length,35]){
   assert.deepEqual(x(t).rotations,z(t).rotations)
   assert.deepEqual(x(t).raw,y(t).raw)
 }
 const bodyOnly=await sequencePair('Idle','',null,cached)
 assert.equal(bodyOnly.sampler(options)(4).raw.some(Boolean),false)
 assert.equal(sequenceInfo('absent',''),null)
 assert.equal(sequenceInfo('absent','Idle').frames,body.face.frames)
})
test('CSV supports sparse channel order, uneven spacing, file duration, and validated package round trips',async()=>{
 const names=['browDownL','jawOpen','jawRight']
 const source=faceCSV('time,CTRL_expressions_jawOpen,browDownL\n0,0,.8\n.2,.5,0\n.88,1,.1',names)
 const p=await sequencePair('','input',new Map([['input',source]]))
 const sample=p.sampler()
 assert.equal(p.length,.88)
 assert.equal(sample(.1).raw[1],.25);assert.equal(sample(.54).raw[1],.75)
 assert.equal(sample(1).raw[1],1)
 assert.equal(sample(.3).raw[2],0)
 const template=faceCSV(faceCSVTemplate(names),names)
 assert.equal(template.clip.sampler()(.4).raw[1],Math.fround(.32))
 for(const csv of ['x,y\n0,0\n1,0','time,jawOpen\n0,1\n0,1','time,x\n0,0\n1,1',
  'time,jawOpen\n1,0\n2,1','time,jawOpen\n0,1\n1,2','time,jawOpen\n0,1\n1,',
  'time,jawOpen,jawOpen\n0,1,0\n1,1,0','time,jawOpen\n0,0\n1,NaN']){
  assert.throws(()=>faceCSV(csv,names))
 }
})

test('Idle loops exactly and keeps independent blinks, glances and speech-free facial movement',async()=>{
  const names=['jawOpen','mouthCornerPullL','eyeCheekRaiseL','eyeBlinkL','eyeLookRightL','eyeLookLeftL']
  const rig={jointNames:['hand_l','pelvis','head'],head:{rawControls:names}}
  const clip=await get('Idle'),sample=clip.sampler({rig})
  assert.equal(clip.length,45.3)
  assert.equal(clip.face.frames,2720)
  assert.equal(clip.body.frames,1360)
  const start=structuredClone(sample(0))
  let blink=0,look=0
  for(let i=0;i<clip.face.frames;i++){
    const {raw}=sample(i/clip.face.fps)
    assert.ok(raw[0]>0&&raw[1]>0&&raw[2]>0)
    blink=Math.max(blink,raw[3])
    look=Math.max(look,Math.abs(raw[4]-raw[5]))
  }
  assert.ok(blink>.8&&look>.1)
  assert.deepEqual(sample(clip.length),start)
  const reference=structuredClone(sample(2.125))
  sample(29.2)
  assert.deepEqual(sample(2.125),reference)
})

test('The pose-scenes source lists the catalog beside the clip catalog (AC1)',()=>{
 assert.deepEqual(poseSceneIds,Object.keys(poseScenes))
 assert.deepEqual(poseSceneIds,['restSit','lyingCycle'])
 assert.equal(poseSceneCatalog.restSit.label,poseScenes.restSit.label)
 assert.equal(poseSceneCatalog.lyingCycle.label,poseScenes.lyingCycle.label)
 assert.equal(poseSceneCatalog.restSit.length,8)
 assert.equal(poseSceneCatalog.lyingCycle.length,15)
 for(const id of poseSceneIds){
  const meta=poseSceneCatalog[id]
  assert.ok(meta.label&&meta.fps>0&&meta.frames>0,'incomplete catalog entry: '+id)
  assert.deepEqual(meta.poses,[...new Set(poseScenes[id].segments.map(s=>s.pose))])
 }
 // The clip catalog side is unchanged.
 assert.deepEqual(Object.keys(sequenceCatalog),templateIds)
 assert.equal(sequenceCatalog.Idle.body.asset,'Idle · Body')
})

test('poseSceneClip returns the preview clip shape and guards its inputs (AC2, EC1)',()=>{
 const clip=poseSceneClip('restSit',{relaxed:wide(0),sitting:wide(.5)})
 assert.equal(clip.id,'restSit')
 assert.equal(clip.length,poseSceneCatalog.restSit.length)
 assert.equal(clip.fps,30)
 assert.equal(clip.frames,poseSceneCatalog.restSit.frames)
 assert.equal(clip.body.asset,poseSceneCatalog.restSit.label)
 const sample=clip.sampler({rig:rig342})
 const pose=sample(4) // mid-scene: the relaxed→sitting blend
 assert.equal(pose.rotations.length,342*4)
 assert.equal(pose.translations.length,342*3)
 assert.equal(pose.raw.length,263)
 assert.throws(()=>poseSceneClip('ghost',{relaxed:wide(0)}),/Unknown pose scene/)
 assert.throws(()=>poseSceneClip('restSit',{relaxed:wide(0)}),/Missing pose channels: sitting/)
 assert.throws(()=>poseSceneClip('lyingCycle',{supine:wide(1)}),/Missing pose channels: supineRelaxed/)
})

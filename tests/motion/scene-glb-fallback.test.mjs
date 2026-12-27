// GPU-less host proof: when the browser reports no WebGL context the spike
// draws the same playback as a projected SVG skeleton instead of failing —
// the fallback the QA harness and GPU-less machines rely on.
import test from 'node:test'
import assert from 'node:assert/strict'
import {Euler,Quaternion} from 'three'
import {templates,templateRotations} from '../../src/posing/templates.js'
import {startGlbspike} from '../../src/motion/scene-glb-spike.js'

const needed=new Set(['pelvis','foot_l','foot_l_toe','foot_r','foot_r_toe'])
for(const template of Object.values(templates))
  for(const name of Object.keys(templateRotations(template)))needed.add(name)
const jointNames=[...needed]
while(jointNames.length<342)jointNames.push('joint_'+jointNames.length)
const parents=Int16Array.from({length:342},(_,i)=>i===0?-1:i-1)
const jointBase=new Float32Array(342*3)
for(let k=0;k<jointBase.length;k++)jointBase[k]=0.5+0.25*(k%5)
const jointRotation=new Float32Array(342*4)
{
  const q=new Quaternion()
  for(let i=0;i<342;i++)
    q.setFromEuler(new Euler(0.25*(i%3),0.5*(i%4),0.75*(i%5),'ZYX')).normalize().toArray(jointRotation,4*i)
}
const surface={
  jointNames,parents,jointBase,jointRotation,
  anchor:Float32Array.from([0,0,0,.1,0,0,0,.1,0,.1,.1,.1]),
  triangles:Uint32Array.from([0,1,2,1,2,3]),
  skinIndices:Uint16Array.from([0,1,2,3,0,1,2,3,0,1,2,3,0,1,2,3]),
  skinWeights:Float32Array.from([.25,.25,.25,.25,.25,.25,.25,.25,.25,.25,.25,.25,.25,.25,.25,.25]),
}
const WIDTH=342*9
const makePose=seed=>{
  const a=new Float32Array(WIDTH)
  for(let i=0;i<WIDTH;i++)a[i]=seed+0.25*(i%7)
  a[4]=seed*.1
  a[10]=seed*.05
  return a
}
const flatChannels={
  supine:makePose(1),reclinedPropped:makePose(2),
  supineRelaxed:makePose(3),sideLying:makePose(4),
}
function stubFileReader(){
  const reader=globalThis.FileReader
  globalThis.FileReader=class {async readAsArrayBuffer(blob){this.result=await blob.arrayBuffer();this.onloadend()}}
  return ()=>{if(reader)globalThis.FileReader=reader;else delete globalThis.FileReader}
}

test('A GPU-less host gets a live SVG skeleton that moves with the scene',async t=>{
  const restore=stubFileReader()
  t.after(restore)
  const makeNode=tag=>{
    const node={tag,children:[],attributes:{},removed:false,
      setAttribute(key,value){node.attributes[key]=value},
      append(...items){for(const item of items){item.__parent=node;node.children.push(item)}},
      remove(){const parent=node.__parent;if(parent){const index=parent.children.indexOf(node);if(index>=0)parent.children.splice(index,1)}}}
    return node
  }
  const svg=makeNode('svg')
  const host={children:[],
    appendChild(node){host.children.push(node)},
    replaceChildren(node){host.children=[node]}}
  const original=globalThis.document
  globalThis.document={
    createElementNS:(_namespace,tag)=>tag==='svg'?svg:makeNode(tag),
    createElement:()=>({getContext:()=>null}),
  }
  t.after(()=>{if(original)globalThis.document=original;else delete globalThis.document})
  const spike=await startGlbspike(host,{
    loadBody:async()=>surface,channels:flatChannels,
    schedule:callback=>1,cancel:()=>{},now:()=>0,
  })
  assert.ok(host.children.includes(svg),'the skeleton view replaced the page content')
  spike.step(0)
  assert.ok(svg.children.length>1,'bone links were drawn')
  const early=svg.children[1].attributes.x1
  spike.step(4)
  assert.notEqual(svg.children[1].attributes.x1,early,'the skeleton redraws as the scene moves')
  assert.ok(svg.children[1].attributes.stroke,'links carry a character colour')
  spike.stop()
})

// Pose tab proof: every lying template carries a "view in a scene" button
// that opens the two-character scene preview with the partner pose.
import test from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {templates} from '../../src/posing/templates.js'

// parts.js pulls stylesheet imports; node has no css loader, so resolve
// every .css to an empty module before the panel loads.
registerHooks({resolve(specifier,context,next){
  if(/\.css$/.test(specifier))return {url:'data:text/javascript,export default {}',format:'module',shortCircuit:true}
  if(/\.jsx$/.test(specifier))return {url:'data:text/javascript,export const nixiePicker=()=>null;export default nixiePicker',format:'module',shortCircuit:true}
  return next(specifier,context)
}})

function element(tag){
  const el={
    tagName:String(tag).toLowerCase(),
    children:[],parentElement:null,attributes:{},dataset:{},
    _class:'',textContent:'',value:'',hidden:false,src:'',title:'',disabled:false,
    style:{display:'',setProperty(name,value){this[name]=value}},
    classList:{
      add(...names){for(const name of names)if(!el.classList.contains(name))el._class=(el._class?el._class+' ':'')+name},
      remove(...names){el._class=el._class.split(' ').filter(x=>x&&!names.includes(x)).join(' ')},
      toggle(name,on){if(on===undefined)on=!el.classList.contains(name);if(on)el.classList.add(name);else el.classList.remove(name)},
      contains(name){return el._class.split(' ').includes(name)},
    },
    listeners:{},
    addEventListener(name,fn){(el.listeners[name]??=[]).push(fn)},
    removeEventListener(){},
    dispatchEvent(e){for(const fn of el.listeners[e.type]??[])fn(e);return true},
    append(...kids){for(const kid of kids){if(kid==null||kid===false)continue;el.children.push(kid);if(typeof kid==='object')kid.parentElement=el}},
    appendChild(kid){el.children.push(kid);kid.parentElement=el;return kid},
    setAttribute(name,value){el.attributes[name]=String(value)},
    getAttribute(name){return el.attributes[name]??null},
    querySelector(selector){return el.querySelectorAll(selector)[0]??null},
    querySelectorAll(selector){
      const out=[]
      const walk=node=>{for(const child of node.children??[]){if(child==null||typeof child!=='object')continue;
        if(selector.startsWith('.')?child._class.split(' ').includes(selector.slice(1)):child.tagName===selector.toLowerCase())out.push(child)
        walk(child)}}
      walk(el)
      return out
    },
    focus(){},select(){},blur(){},
    click(){el.onclick?.({})},
  }
  Object.defineProperty(el,'className',{get:()=>el._class,set:value=>{el._class=value}})
  return el
}
function withDom(t,body){
  const before=globalThis.document
  globalThis.document={createElement:element,createElementNS:(_ns,tag)=>element(tag),activeElement:null}
  t.after(()=>{if(before)globalThis.document=before;else delete globalThis.document})
  return body()
}
function collect(root){
  const out=[]
  const walk=node=>{for(const child of node.children??[]){if(child==null||typeof child!=='object')continue;out.push(child);walk(child)}}
  walk(root)
  return out
}
function textOf(node){
  let out=node.textContent??''
  for(const child of node.children??[])out+=typeof child==='string'?child:textOf(child)
  return out
}

const poses={study:'Studio',relaxed:'Relaxed',a:'A-pose',t:'T-pose',
  ...Object.fromEntries(Object.keys(templates).map(id=>[id,id]))}

async function loadPanel(){
  const {posePanel}=await import('../../src/app/parts.js')
  return posePanel
}

function fakeContext(opened){
  return {
    sub:'Preview',tab:'Pose',open:new Map(),
    s:{engine:'epic',pose:'relaxed',correctives:false,angles:{},translations:{}},
    body:{poses,jointNames:[]},
    motion:{panel:()=>element('div'),hasClip:()=>false,selectClip(){}},
    model:null,joint:null,
    poseBones:true,poseMirror:false,creatorSequence:false,
    edit:change=>change({angles:{},translations:{},correctives:false}),
    watch:callback=>callback(),
    repaint(){},preferences(){},switchTab(){},selectJoint(){},
    origin:{state:{}},
  }
}

test('every lying pose card carries a scene button',t=>withDom(t,async()=>{
  const opened=[]
  const posePanel=await loadPanel()
  // The panel module reads the Epic tables at import time; only install a
  // window (for window.open) once the import has taken the node path.
  const win=globalThis.window
  globalThis.window={open:url=>{opened.push(url);return {}}}
  t.after(()=>{if(win)globalThis.window=win;else delete globalThis.window})
  const ctx=fakeContext(opened)
  const panel=posePanel(ctx)
  const sceneButtons=collect(panel).filter(node=>node.tagName==='button'&&/view in a scene/i.test(textOf(node)))
  assert.equal(sceneButtons.length,Object.keys(templates).filter(id=>id!=='sitting'&&id!=='asianReference'&&id!=='asianFitted'&&id!=='kawaii').length)
  const supine=sceneButtons.find(node=>/supine —/i.test(textOf(node))&&!/relaxed/i.test(textOf(node)))
  assert.ok(supine,'the supine card has its own button')
  supine.click()
  assert.deepEqual(opened,['/scene-preview.html?poseA=supine&poseB=sideLying'])
}))

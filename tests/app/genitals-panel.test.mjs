import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {torsoPanel} from '../../src/app/breast-panel.js'
import {genitalControls} from '../../src/epic/genitals.js'
import {project} from '../../src/app/models.js'
import {normalizeProject} from '../../src/app/storage.js'
import {loadEpicPresets} from '../../src/presets/epic.js'
import {rig} from '../../scripts/qa/shape.mjs'

// Minimal DOM stand-in: the panel builds real elements through ui.js, so the
// fake only needs the surface torsoPanel, slider, choose and stepper touch.
function element(tag){
  const el={
    tagName:String(tag).toLowerCase(),
    children:[],parentElement:null,
    attributes:{},dataset:{},
    _class:'',textContent:'',
    style:{display:'',setProperty(name,value){this[name]=value}},
    classList:{
      add(...names){for(const name of names)if(!el.classList.contains(name))el._class=(el._class?el._class+' ':'')+name},
      remove(...names){el._class=el._class.split(' ').filter(x=>x&&!names.includes(x)).join(' ')},
      toggle(name,on){
        if(on===undefined)on=!el.classList.contains(name)
        if(on)el.classList.add(name)
        else el.classList.remove(name)
      },
      contains(name){return el._class.split(' ').includes(name)}
    },
    listeners:{},
    addEventListener(name,fn){(el.listeners[name]??=[]).push(fn)},
    removeEventListener(){},
    dispatchEvent(e){for(const fn of el.listeners[e.type]??[])fn(e);return true},
    append(...kids){
      for(const kid of kids){
        if(kid==null||kid===false)continue
        el.children.push(kid)
        if(typeof kid==='object')kid.parentElement=el
      }
    },
    appendChild(kid){el.children.push(kid);kid.parentElement=el;return kid},
    setAttribute(name,value){el.attributes[name]=String(value)},
    getAttribute(name){return el.attributes[name]??null},
    querySelector(selector){return el.querySelectorAll(selector)[0]??null},
    querySelectorAll(selector){
      const out=[]
      const walk=node=>{
        for(const child of node.children??[]){
          if(child==null||typeof child!=='object')continue
          if(selector.startsWith('.')?child._class.split(' ').includes(selector.slice(1)):child.tagName===selector.toLowerCase())out.push(child)
          walk(child)
        }
      }
      walk(el)
      return out
    },
    focus(){},select(){},blur(){},
    click(){el.onclick?.({})}
  }
  Object.defineProperty(el,'className',{get:()=>el._class,set:value=>{el._class=value}})
  return el
}
function withDom(t,body){
  const before=globalThis.document
  globalThis.document={createElement:element,createElementNS:(_ns,tag)=>element(tag),activeElement:null}
  t.after(()=>{
    if(before)globalThis.document=before
    else delete globalThis.document
  })
  return body()
}
function collect(root){
  const out=[]
  const walk=node=>{
    for(const child of node.children??[]){
      if(child==null||typeof child!=='object')continue
      out.push(child)
      walk(child)
    }
  }
  walk(root)
  return out
}
function panelCtx(state={}){
  const ctx={
    s:{detail:{},look:{},targets:{},custom:false,...state},
    origin:null,resetLabel:'creator fit',units:0,showEnds:false,
    motion:{dynamic:false,active:false,loading:false,stop(){},previewBody:async()=>{}},
    model:{values:Array(30).fill(0)},
    stage:{model:{values:Array(30).fill(0)}},
    hoverTape(){},panel(){},
    edit(fn){const draft=structuredClone(ctx.s);fn(draft);ctx.s=draft},
    watch(cb){cb()}
  }
  ctx.origin={state:structuredClone(ctx.s)}
  return ctx
}
// Drive one slider row the way a pointer drag would: type a value, then commit.
function drive(row,value){
  const track=row.querySelectorAll('input').find(input=>input.type==='range'||input.getAttribute('type')==='range')
  track.value=String(value)
  track.oninput?.()
  track.onchange?.()
}
function genitalRows(root){
  const group=collect(root).find(el=>el._class.split(' ').includes('genital-controls'))
  assert.ok(group,'the torso panel exposes a genital region')
  assert.equal(group.dataset.region,'genitals')
  return group.querySelectorAll('.param').filter(row=>row.dataset.control!=null)
}

test('the lower torso panel exposes one slider per genital control',t=>withDom(t,()=>{
  const ctx=panelCtx()
  const panel=torsoPanel(ctx,[],null,[1],true)
  const rows=genitalRows(panel)
  assert.deepEqual(rows.map(row=>row.dataset.control).sort(),genitalControls.map(c=>c.id).sort())
  assert.equal(rows.length,7)
  // The upper torso keeps its binary breasts path untouched.
  const upper=torsoPanel(panelCtx(),[],null,[1],false)
  assert.equal(collect(upper).find(el=>el._class.split(' ').includes('genital-controls')),undefined)
}))

test('genital sliders edit detail.genitals on both sides and clamp to the control range',t=>withDom(t,()=>{
  const ctx=panelCtx()
  const panel=torsoPanel(ctx,[],null,[1],true)
  const rows=genitalRows(panel)
  const size=rows.find(row=>row.dataset.control==='size')
  drive(size,20)
  assert.equal(ctx.s.detail.genitals.left.size,20)
  assert.equal(ctx.s.detail.genitals.right.size,20)
  drive(size,999)
  assert.equal(ctx.s.detail.genitals.left.size,40,'the slider clamps to the genital size maximum')
  drive(size,-999)
  assert.equal(ctx.s.detail.genitals.left.size,-30)
}))

test('a single genital side edits only that side and reset restores the origin',t=>withDom(t,()=>{
  const ctx=panelCtx({detail:{genitals:{left:{size:10}}}})
  ctx.genitalSide='left'
  const panel=torsoPanel(ctx,[],null,[1],true)
  const rows=genitalRows(panel)
  drive(rows.find(row=>row.dataset.control==='size'),20)
  assert.equal(ctx.s.detail.genitals.left.size,20)
  assert.equal(ctx.s.detail.genitals.right,undefined,'the untouched side stays unset')
  const reset=collect(panel).find(el=>el.tagName==='button'&&el.title?.startsWith('Reset genital shape'))
  assert.ok(reset)
  reset.click()
  assert.equal(ctx.s.detail.genitals.left.size,10)
  // With no origin settings, a reset clears the side and drops the empty key.
  const bare=panelCtx()
  const barePanel=torsoPanel(bare,[],null,[1],true)
  drive(genitalRows(barePanel).find(row=>row.dataset.control==='size'),5)
  assert.ok(bare.s.detail.genitals)
  collect(barePanel).find(el=>el.tagName==='button'&&el.title?.startsWith('Reset genital shape')).click()
  assert.equal('genitals' in bare.s.detail,false)
}))

const body=await rig()
const library=await loadEpicPresets(body)
const round=genitals=>normalizeProject({...project('neutral'),detail:{genitals}},library)

test('normalizeProject preserves, clamps and drops detail.genitals like the other regions',()=>{
  assert.equal(round({left:{size:20}}).detail.genitals.left.size,20)
  assert.equal(round({left:{size:999}}).detail.genitals.left.size,40)
  assert.equal(round({left:{size:-999}}).detail.genitals.left.size,-30)
  assert.equal('genitals' in round({}).detail,false,'an empty region is dropped')
  assert.equal('genitals' in round({left:{size:0}}).detail,false,'all-zero settings are dropped')
  assert.equal(round({right:{size:5}}).detail.genitals.right.size,5,'a single side survives intact')
  assert.equal(round({left:{size:20},physics:{firmness:80}}).detail.genitals.physics.firmness,80)
  assert.equal(round({left:{size:20},physics:false}).detail.genitals.physics,false)
  // Non-finite values never reach the region validator: the project-wide
  // number gate rejects them first, exactly as for glutes and breasts.
  assert.throws(()=>round({left:{size:NaN}}),/Invalid project value/)
  assert.throws(()=>round({left:{size:Infinity}}),/Invalid project value/)
})

test('projects without genital settings normalize unchanged',()=>{
  const plain=normalizeProject({...project('neutral')},library)
  assert.equal('genitals' in plain.detail,false)
})

test('the genital region is registered in every two-region enumeration',()=>{
  const finder=readFileSync(new URL('../../src/app/control-finder.js',import.meta.url),'utf8')
  assert.match(finder,/genitals:genitalControls/,'control-finder maps the region to its controls')
  assert.match(finder,/'Genitals'/,'control-finder labels the genital region')
  assert.match(finder,/region==='genitals'/,'control-finder opens the genital tab')
  const catalog=readFileSync(new URL('../../src/automation/controls-catalog.js',import.meta.url),'utf8')
  assert.match(catalog,/\['genitals',genitalControls\]/)
  const profile=readFileSync(new URL('../../src/app/auto-align/fit-profile.js',import.meta.url),'utf8')
  assert.match(profile,/genitals:genitalControls/,'fit-profile torso includes the region')
  assert.match(profile,/'Genital '/,'fit-profile labels genital controls')
  assert.match(profile,/t\.detail\.genitals\?/,'fit-profile reads genital detail values')
  const outline=readFileSync(new URL('../../src/app/reference-outline.js',import.meta.url),'utf8')
  assert.match(outline,/\['genitals',genitalControls\]/)
})
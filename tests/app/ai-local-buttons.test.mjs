// Local AI quick fill: both AI provider pages carry a "Use local server"
// button that fills a loopback endpoint, a model tag and a placeholder key,
// so Ollama and LocalAI can be wired in one click.
import test from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'

registerHooks({resolve(specifier,context,next){
  if(/\.css$/.test(specifier))return {url:'data:text/javascript,export default {}',format:'module',shortCircuit:true}
  if(/\.jsx$/.test(specifier))return {url:'data:text/javascript,export const nixiePicker=()=>null;export default nixiePicker',format:'module',shortCircuit:true}
  return next(specifier,context)
}})

function element(tag){
  const el={
    tagName:String(tag).toLowerCase(),
    children:[],parentElement:null,attributes:{},dataset:{},
    _class:'',textContent:'',value:'',hidden:false,src:'',title:'',disabled:false,checked:false,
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
  Object.defineProperty(el,'lastElementChild',{get:()=>el.children[el.children.length-1]??null})
  Object.defineProperty(el,'firstElementChild',{get:()=>el.children[0]??null})
  return el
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

test('the local server buttons fill loopback defaults',async t=>{
  const before=globalThis.document
  globalThis.document={createElement:element,createElementNS:(_ns,tag)=>element(tag),activeElement:null}
  t.after(()=>{if(before)globalThis.document=before;else delete globalThis.document})
  const {integrationPages}=await import('../../src/app/api-keys.js')
  const pages=integrationPages(()=>{}).pages
  for(const [id,endpoint,model] of [
    ['aiChat','http://127.0.0.1:11434/v1','qwen3:14b'],
    ['aiImage','http://127.0.0.1:8080/v1','sd_xl_base_1.0.safetensors'],
  ]){
    const page=pages.find(p=>p.id===id)
    assert.ok(page,id+' page exists')
    const button=collect(page.content).find(el=>el.tagName==='button'&&textOf(el).trim()==='Use local server')
    assert.ok(button,id+' carries the local button')
    button.click()
    const field=name=>collect(page.content).find(el=>el.tagName==='input'&&el.getAttribute('id')==='humanoit-'+id+'-'+name)
    assert.equal(field('endpoint').value,endpoint,id+' endpoint')
    assert.equal(field('model').value,model,id+' model')
    assert.ok(field('key').value.length>0,id+' key placeholder')
  }
})

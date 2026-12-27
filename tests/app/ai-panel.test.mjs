// Node tests for the AI tab panel: fake DOM stand-in, stubbed companion
// fetch, and the action dispatch path through runEditorCommand.
import test from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'

// The panel imports its stylesheet; node has no css loader, so resolve every
// .css import to an empty module before loading the panel.
registerHooks({resolve(specifier,context,next){
  if(/\.css$/.test(specifier))return {url:'data:text/javascript,export default {}',format:'module',shortCircuit:true}
  return next(specifier,context)
}})
const {aiPanel,systemPrompt,parseReply,wizardPrompts}=await import('../../src/app/ai-panel.js')

function element(tag){
  const el={
    tagName:String(tag).toLowerCase(),
    children:[],parentElement:null,attributes:{},dataset:{},
    _class:'',textContent:'',value:'',hidden:false,src:'',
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
  globalThis.document={createElement:element,createElementNS:(_ns,tag)=>element(tag),activeElement:null,querySelector:()=>null,body:element('body')}
  t.after(()=>{if(before)globalThis.document=before;else delete globalThis.document})
  return body()
}
function collect(root){
  const out=[]
  const walk=node=>{for(const child of node.children??[]){if(child==null||typeof child!=='object')continue;out.push(child);walk(child)}}
  walk(root)
  return out
}
// Fake DOM stores raw strings as children, so labels live in child strings.
function textOf(node){
  let out=node.textContent??''
  for(const child of node.children??[])
    out+=typeof child==='string'?child:textOf(child)
  return out
}
function byLabel(panel,label){
  return collect(panel).filter(node=>node.tagName==='button'&&textOf(node)===label)[0]??null
}
function stubFetch(t,reply){
  const calls=[]
  const before=globalThis.fetch
  globalThis.fetch=(url,options)=>{calls.push({url,options});return Promise.resolve(reply(url,options))}
  t.after(()=>{if(before)globalThis.fetch=before;else delete globalThis.fetch})
  return calls
}
const ok=value=>({ok:true,status:200,json:async()=>value})

test('The system prompt lists the editor operations',()=>{
  const prompt=systemPrompt()
  assert.ok(prompt.includes('humanoit_set_pose'),'pose operation listed')
  assert.ok(prompt.includes('humanoit_export'),'export operation listed')
  assert.ok(prompt.includes('"actions"'),'action contract stated')
})

test('The panel builds log, composer and image boxes with a opening note',t=>withDom(t,()=>{
  const panel=aiPanel({})
  const lines=collect(panel).filter(node=>node._class.includes('ai-note'))
  assert.equal(lines.length,1,'one opening note')
  assert.ok(collect(panel).some(node=>node.tagName==='textarea'),'chat box present')
  assert.ok(collect(panel).some(node=>node.tagName==='img'),'image slot present')
}))

test('A chat reply dispatches its actions through the editor commands',async t=>withDom(t,async()=>{
  const calls=stubFetch(t,(url,options)=>ok({content:'posed her',toolCalls:[{function:{name:'humanoit_set_pose',arguments:'{"pose":"supine"}'}}]}))
  const panel=aiPanel({})
  const box=collect(panel).find(node=>node.tagName==='textarea')
  const send=byLabel(panel,'Send')
  assert.ok(send,'send button present')
  box.value='pose her supine'
  await send.onclick({})
  const chatCalls=calls.filter(call=>call.url==='/api/humanoit/ai/chat')
  assert.ok(chatCalls.length>=1,'chat sent')
  assert.equal(chatCalls[0].url,'/api/humanoit/ai/chat')
  const body=JSON.parse(chatCalls[0].options.body)
  assert.equal(body.messages[0].role,'system')
  assert.ok(body.messages[1].content.includes('pose her supine'))
  const classes=collect(panel).map(node=>node._class).join(' ')
  assert.ok(classes.includes('ai-user')&&classes.includes('ai-ai')&&classes.includes('ai-action'),'log carries user, reply and action lines')
  assert.ok(collect(panel).some(node=>textOf(node).includes('humanoit_set_pose')),'dispatched name visible')
}))

test('A failing chat provider reports instead of throwing',async t=>withDom(t,async()=>{
  stubFetch(t,()=>({ok:false,status:500,json:async()=>({})}))
  const panel=aiPanel({})
  const box=collect(panel).find(node=>node.tagName==='textarea')
  const send=byLabel(panel,'Send')
  box.value='anything'
  await send.onclick({})
  assert.ok(collect(panel).some(node=>textOf(node).includes('Chat provider failed (500)')),'error line present')
}))

test('The image button appends the house style line and shows the render',async t=>withDom(t,async()=>{
  const calls=stubFetch(t,(url,options)=>ok({image:'data:image/png;base64,QUJD'}))
  const panel=aiPanel({})
  const imageBox=collect(panel).find(node=>node.tagName==='input')
  const render=byLabel(panel,'Render reference')
  assert.ok(render,'render button present')
  imageBox.value='standing portrait'
  await render.onclick({})
  const imageCall=calls.find(call=>call.url==='/api/humanoit/ai/image')
  assert.ok(imageCall,'image request made')
  const body=JSON.parse(imageCall.options.body)
  assert.ok(body.prompt.startsWith('standing portrait'),'user prompt first')
  assert.ok(body.prompt.includes('full-body nude reference'),'house style appended')
  assert.ok(body.prompt.includes('straight front view'),'front view demanded from the generator')
  assert.ok(body.prompt.includes('single figure')&&body.prompt.includes('no multiple views'),'one figure, not a reference sheet')
  assert.equal(body.size,'768x1024','portrait frame for a standing figure')
  const shot=collect(panel).find(node=>node.tagName==='img')
  assert.equal(shot.src,'data:image/png;base64,QUJD')
  assert.equal(shot.hidden,false)
  assert.equal(shot.getAttribute('class'),'ai-shot','image shrinks to the panel width')
}))

test('Wizard prompts are prepared from the image order and the tools carry the buttons',t=>withDom(t,()=>{
  const panel=aiPanel({})
  assert.ok(byLabel(panel,'Send to wizard'),'send to wizard button present')
  assert.ok(byLabel(panel,'Download 3D model'),'3D model download button present')
  assert.ok(byLabel(panel,'Load 3D'),'3D load button present')
  const a=wizardPrompts('blonde athletic woman'),b=wizardPrompts('')
  assert.ok(a.brief.includes('blonde athletic woman'),'brief carries the order')
  assert.ok(a.brief.includes('front view'),'brief asks for a front view')
  assert.ok(a.direction.includes('front view'),'direction asks for a front view')
  assert.ok(b.brief.includes('standing nude character'),'empty order still gets a brief')
  assert.notEqual(a.brief,a.direction,'two distinct prompts')
}))

test('parseReply reads the JSON contract from prose, fences and plain text',()=>{
  assert.deepEqual(parseReply('{"reply":"done","actions":[{"name":"humanoit_scene","args":{"poseA":"supine"}}]}'),
    {reply:'done',actions:[{name:'humanoit_scene',args:{poseA:'supine'}}]})
  assert.deepEqual(parseReply('Here you go:\n```json\n{"reply":"posed","actions":[{"name":"humanoit_scene","args":{"poseA":"prone"}}]}\n```'),
    {reply:'posed',actions:[{name:'humanoit_scene',args:{poseA:'prone'}}]})
  assert.deepEqual(parseReply('sure: {"reply":"ok","actions":[]} thanks'),{reply:'ok',actions:[]})
  assert.deepEqual(parseReply('just words'),{reply:'just words',actions:[]})
  assert.deepEqual(parseReply('{"reply":"x","actions":[{"name":"a","args":{}},{"args":{}}]}'),
    {reply:'x',actions:[{name:'a',args:{}}]})
})

test('an action written in reply content really runs, and failures are shown',async t=>withDom(t,async()=>{
  const content='{"reply":"Opening the supine scene.","actions":[{"name":"humanoit_scene","args":{"poseA":"supine"}},{"name":"humanoit_scene","args":{"poseA":"standing"}}]}'
  stubFetch(t,()=>ok({content,toolCalls:[]}))
  const opened=[]
  const before=globalThis.window
  globalThis.window={open:url=>opened.push(url),addEventListener(){},removeEventListener(){}}
  t.after(()=>{if(before)globalThis.window=before;else delete globalThis.window})
  const ctx={s:{engine:'epic'},tab:'Pose',edit:fn=>fn(),switchTab(){}}
  const panel=aiPanel(ctx)
  const box=collect(panel).find(node=>node.tagName==='textarea')
  box.value='pose her supine'
  await byLabel(panel,'Send').onclick({})
  assert.equal(opened.length,1,'scene tab actually opened once, retry skipped the repeated call')
  assert.equal(opened[0],'/scene-preview.html?poseA=supine&poseB=sideLying')
  const text=collect(panel).map(node=>textOf(node)).join(' | ')
  assert.ok(text.includes('Opening the supine scene.'),'reply text shown')
  assert.ok(text.includes('"opened":true'),'action result shown')
  assert.ok(text.includes('failed: Unknown scene pose standing'),'rejected action reported as a failure')
}))
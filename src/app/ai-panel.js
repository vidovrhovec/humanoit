// The AI tab: one chat box and one image box, both through the Companion
// OpenAI-compatible proxy. The chat model may answer with editor actions,
// which run through the same command surface the MCP bridge dispatches, so
// the assistant works the editor exactly like the user would.
import {attr,button,div,h,info} from './ui.js'
import {commands} from '../automation/protocol.js'
import {runEditorCommand} from '../automation/editor.js'
import {localFetch} from '../platform/companion.js'

// Every rendered reference carries this style line unless the order says
// otherwise — the house look for scene references. The framing words matter:
// without "full body" SDXL crops at the waist or tightens into a portrait.
export const STYLE='soft studio light, neutral backdrop, full-body nude reference, head to toe, entire figure in frame, centered, clean anatomy, no props'

// Companion wraps provider outages as 502; surface the provider's own text
// so the user sees "no servers for this model" instead of a bare status.
async function failure(response,label){
  const body=await response.json().catch(()=>null)
  const detail=body?.error?.message||body?.error?.error?.message||body?.error||body?.message||''
  return label+' ('+response.status+')'+(typeof detail==='string'&&detail?': '+detail.slice(0,200):'.')
}

export function systemPrompt(){
  const operations=Object.keys(commands).map(name=>'- '+name).join('\n')
  return 'You are the Humanoit editor assistant. The user orders changes in plain language; you answer with JSON: {"reply":string,"actions":[{"name":operation,"args":object}]}. Operations available:\n'+operations+'\nUse actions whenever the editor must change (pose, shape, pose scene, capture, export). Otherwise answer only in "reply". Mention the image model when the user asks for a picture.'
}

function describe(outcome){
  try{return JSON.stringify(outcome).slice(0,240)}
  catch{return 'done'}
}

export function aiPanel(ctx){
  const log=div('ai-log')
  const say=(text,kind)=>log.append(div('ai-line ai-'+(kind??'note'),info(text)))
  const box=attr(h('textarea'),{rows:'3','aria-label':'AI order',placeholder:'Order something — e.g. "pose her supine and render a nude reference"'})
  const send=button('Send',()=>chat(),'Bot','primary')
  const imageBox=attr(h('input'),{type:'text','aria-label':'Image prompt',placeholder:'Image prompt (nude reference by default)'})
  const render=button('Render reference',()=>image(),'Image','secondary')
  const shot=attr(h('img'),{alt:'Generated reference'})
  shot.hidden=true

  async function chat(){
    const text=box.value.trim()
    if(!text)return
    box.value=''
    say(text,'user')
    try{
      const response=await localFetch('ai','/api/humanoit/ai/chat',{
        method:'POST',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({messages:[{role:'system',content:systemPrompt()},{role:'user',content:text}]})
      },{interactive:false})
      if(!response.ok)throw Error(await failure(response,'Chat provider failed'))
      const result=await response.json()
      say(result.content||'(no reply)','ai')
      for(const call of result.toolCalls??[]){
        const name=call.function?.name
        say('→ '+name,'action')
        const args=JSON.parse(call.function?.arguments??'{}')
        say('   '+describe(await runEditorCommand(ctx,'control',name,args,{})),'action')
      }
    }catch(error){say(error.message,'error')}
  }

  async function image(){
    const text=imageBox.value.trim()
    try{
      const response=await localFetch('ai','/api/humanoit/ai/image',{
        method:'POST',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({prompt:[text||'standing character reference',STYLE].join(', ')})
      },{interactive:false})
      if(!response.ok)throw Error(await failure(response,'Image provider failed'))
      const payload=await response.json()
      if(typeof payload.image!=='string')throw Error('Image provider returned no image.')
      shot.src=payload.image
      shot.hidden=false
      say('Reference rendered.','ai')
    }catch(error){say(error.message,'error')}
  }

  send.onclick=()=>chat()
  render.onclick=()=>image()

  // Local runtimes: install, model download, load and unload all run inside
  // the Companion so the tab can drive them like any other editor action.
  const localStatus=attr(info('Checking local AI servers…'),{role:'status'})
  async function act(path,body){
    try{
      const response=await localFetch('aiLocal','/api/humanoit/ai-local/'+path,{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body??{})
      },{interactive:false})
      const result=await response.json().catch(()=>null)
      say(result?.error?('Local AI: '+result.error):('Local AI: '+path+' done.'),result?.error?'error':'note')
    }catch(error){say(error.message,'error')}
    refreshLocal()
  }
  async function refreshLocal(){
    try{
      const response=await localFetch('aiLocal','/api/humanoit/ai-local/status',{interactive:false})
      const state=await response.json()
      localStatus.textContent='Ollama '+(state.ollama.installed?(state.ollama.running?'running':'installed'):'missing')+
        ' · chat model '+(state.ollama.downloaded?'stored':'not stored')+
        ' · SD server '+(state.image.installed?(state.image.running?'running':'installed'):'missing')+
        ' · SDXL '+(state.image.downloaded?'stored':'not stored')+
        ' · '+state.jobs.filter(job=>job.phase==='running').length+' job(s) running'
    }catch{localStatus.textContent='Local AI status unavailable — start Companion.'}
  }
  const local=div('ai-local',info('Local AI servers'),localStatus,
    div('ai-local-actions',
      button('Install runtimes',()=>act('install'),'Download','secondary'),
      button('Download chat model',()=>act('pull'),'Box','secondary'),
      button('Download image model',()=>act('download'),'Image','secondary'),
      button('Load chat',()=>act('load',{kind:'chat'}),'Play','secondary'),
      button('Load image',()=>act('load',{kind:'image'}),'Play','secondary'),
      button('Unload models',async()=>{await act('unload',{kind:'chat'});await act('unload',{kind:'image'})},'Pause','secondary')))
  refreshLocal()
  say('Set the OpenAI-compatible endpoint and key in Settings → AI providers, then order anything.','note')
  return div('ai-panel',local,log,div('ai-composer',box,send),div('ai-image',imageBox,render,shot))
}
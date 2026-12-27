// The AI tab: one chat box and one image box, both through the Companion
// OpenAI-compatible proxy. The chat model may answer with editor actions,
// which run through the same command surface the MCP bridge dispatches, so
// the assistant works the editor exactly like the user would.
import {attr,button,div,h,info} from './ui.js'
import {commands} from '../automation/protocol.js'
import {runEditorCommand} from '../automation/editor.js'
import {localFetch} from '../platform/companion.js'
import './ai-panel.css'

// Every rendered reference carries this style line unless the order says
// otherwise — the house look for scene references. The framing words matter:
// without "full body" SDXL crops at the waist or tightens into a portrait, and
// without an explicit front view it mixes side and back views that the 3D
// reconstruction model cannot read. Always ask for one straight-on front view.
export const STYLE='full-body nude reference, solo, one standing person facing the camera, arms hanging down at the sides, feet together, straight front view, single figure, centered, entire figure from head to toes, plain light gray studio background, soft even studio light, sharp focus, realistic skin, clean anatomy, no text, no labels, no watermark, no multiple views, no props'

// New Human expects two prompts: the brief that describes the character and
// the additional direction for the master portrait. Both stay empty when a
// reference is only attached, so the AI tab fills them itself.
export function wizardPrompts(prompt){
  const subject=String(prompt??'').trim()||'standing nude character'
  return {
    brief:'Character reference: '+subject+'. Full-body nude reference, straight front view.',
    direction:'Straight front view facing the camera, standing comfortably with arms slightly apart. Keep the exact identity, face, proportions, build and skin; show the entire person from crown to soles, neutral expression, soft studio light, neutral backdrop, no props.'
  }
}

// Companion wraps provider outages as 502; surface the provider's own text
// so the user sees "no servers for this model" instead of a bare status.
async function failure(response,label){
  const body=await response.json().catch(()=>null)
  const detail=body?.error?.message||body?.error?.error?.message||body?.error||body?.message||''
  return label+' ('+response.status+')'+(typeof detail==='string'&&detail?': '+detail.slice(0,200):'.')
}

export function systemPrompt(){
  const operations=Object.entries(commands).map(([name,tool])=>{
    const first=String(tool.description??'').split('. ')[0].slice(0,110)
    return '- '+name+(first?': '+first:'')
  }).join('\n')
  return 'You are the Humanoit editor assistant. The user orders changes in plain language. Answer ONLY with JSON, no prose, no code fences: {"reply":string,"actions":[{"name":operation,"args":object}]}.\n'+
    'Operations (name: what it does):\n'+operations+'\n'+
    'Rules:\n'+
    '- Use actions whenever the editor must change (pose, expression, pose scene, capture, export). Put what you tell the user in "reply".\n'+
    '- Pose examples: {"name":"humanoit_scene","args":{"poseA":"supine"}} opens the two-character scene preview; '+
    '{"name":"humanoit_list_controls","args":{"query":"pose."}} finds joint sliders; '+
    '{"name":"humanoit_set_controls","args":{"controls":{"pose.spine_03.x":-10}}} turns a joint.\n'+
    '- Face expressions: {"name":"humanoit_list_controls","args":{"query":"expression"}} then '+
    '{"name":"humanoit_set_controls","args":{"controls":{"expression.tongueOut":0.8,"expression.tears":0.6}}}.\n'+
    '- Never claim an edit ran unless it is in "actions". If the order is only a question, answer in "reply" with an empty actions list.\n'+
    '- Ask for the missing value instead of guessing when a slider ID or pose name is unknown.\n'+
    '- Mention the image model when the user asks for a picture.'
}

function describe(outcome){
  try{return JSON.stringify(outcome).slice(0,240)}
  catch{return 'done'}
}

// Models answer the contract in "content" (a chat provider may also return
// native tool_calls). Both shapes become the same action list, and the bare
// JSON is never shown as reply text.
export function parseReply(content){
  const text=String(content??'').trim()
  const candidates=[text]
  const fenced=text.match(/```(?:json)?\s*([\s\S]*?)```/i)
  if(fenced)candidates.push(fenced[1].trim())
  const start=text.indexOf('{'),end=text.lastIndexOf('}')
  if(start>=0&&end>start)candidates.push(text.slice(start,end+1))
  for(const candidate of candidates){
    try{
      const parsed=JSON.parse(candidate)
      if(parsed&&typeof parsed==='object'&&('actions' in parsed||'reply' in parsed)){
        const actions=Array.isArray(parsed.actions)?parsed.actions.filter(action=>action&&typeof action.name==='string'):[]
        return {reply:typeof parsed.reply==='string'?parsed.reply:'',actions}
      }
    }catch{}
  }
  return {reply:text,actions:[]}
}

export function aiPanel(ctx){
  // The AI tab is a full control surface, so capture and project files are
  // granted the same way the MCP session grants them; the model sees the
  // command's own rejection when a permission is missing.
  const options={files:true,capture:true}
  const log=div('ai-log')
  const say=(text,kind)=>log.append(div('ai-line ai-'+(kind??'note'),info(text)))
  const box=attr(h('textarea'),{rows:'3','aria-label':'AI order',placeholder:'Order something — e.g. "pose her supine and render a nude reference"'})
  const send=button('Send',()=>chat(),'Bot','primary')
  const imageBox=attr(h('input'),{type:'text','aria-label':'Image prompt',placeholder:'Image prompt (nude reference by default)'})
  const render=button('Render reference',()=>image(),'Image','secondary')
  const shot=attr(h('img'),{alt:'Generated reference',class:'ai-shot'})
  shot.hidden=true
  // The inspector is ~324px wide while the render is 1024px. Click opens the
  // full frame; the download keeps the bytes for a New Human reference.
  const zoom=()=>{
    if(!shot.src)return
    const overlay=div('ai-zoom',attr(h('img'),{src:shot.src,alt:'Generated reference'}))
    const close=()=>overlay.remove()
    overlay.onclick=close
    const onKey=event=>{if(event.key==='Escape'){close();window.removeEventListener('keydown',onKey)}}
    window.addEventListener('keydown',onKey)
    document.body.append(overlay)
  }
  shot.onclick=zoom
  const download=button('Download',()=>{
    if(!shot.src)return
    const link=attr(h('a'),{href:shot.src,download:'humanoit-reference.png'})
    document.body.append(link);link.click();link.remove()
  },'Download','secondary')
  const zoomButton=button('Open full size',zoom,'Expand','secondary')
  const wizardButton=button('Send to wizard',()=>{},'Bot','secondary')
  const reference=div('ai-shot-tools',zoomButton,download,wizardButton)
  reference.hidden=true

  async function chat(){
    const text=box.value.trim()
    if(!text)return
    box.value=''
    say(text,'user')
    // One corrective round: when a command rejects (wrong args, missing
    // version) the model gets the exact error and may fix its call.
    let messages=[{role:'system',content:systemPrompt()},{role:'user',content:text}]
    const done=new Set()
    try{
      for(let round=0;round<2;round++){
        const response=await localFetch('ai','/api/humanoit/ai/chat',{
          method:'POST',
          headers:{'Content-Type':'application/json'},
          body:JSON.stringify({messages})
        },{interactive:false})
        if(!response.ok)throw Error(await failure(response,'Chat provider failed'))
        const result=await response.json()
        const parsed=parseReply(result.content)
        const actions=parsed.actions.concat((result.toolCalls??[]).map(call=>{
          try{return {name:call.function?.name,args:JSON.parse(call.function?.arguments??'{}')}}
          catch{return {name:call.function?.name,args:{}}}
        }).filter(action=>typeof action.name==='string'))
        if(parsed.reply)say(parsed.reply,'ai')
        if(!actions.length&&!parsed.reply)say('(no reply)','ai')
        const failures=[]
        for(const action of actions){
          // The repair round may repeat a call that already succeeded.
          const key=action.name+'|'+JSON.stringify(action.args??{})
          if(done.has(key))continue
          say('→ '+action.name,'action')
          try{
            const outcome=await runEditorCommand(ctx,'control',action.name,action.args??{},options)
            done.add(key)
            say('   '+describe(outcome),'action')
          }catch(error){
            // A rejected action reads as a failure, never as a silent done.
            say('   failed: '+error.message,'error')
            failures.push(action.name+': '+error.message)
          }
        }
        if(!failures.length||round)break
        say('Retrying with the failure message…','note')
        messages=[...messages,{role:'assistant',content:JSON.stringify({reply:parsed.reply,actions})},
          {role:'user',content:'These actions failed: '+failures.join('; ')+'. Fix the arguments or say what is missing. Answer with JSON only.'}]
      }
    }catch(error){say(error.message,'error')}
  }

  async function image(){
    const text=imageBox.value.trim()
    try{
      const response=await localFetch('ai','/api/humanoit/ai/image',{
        method:'POST',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({prompt:[text||'solo full body photograph of one standing nude person facing the camera, arms hanging down at the sides',STYLE].join(', '),size:'768x1024'})
      },{interactive:false})
      if(!response.ok)throw Error(await failure(response,'Image provider failed'))
      const payload=await response.json()
      if(typeof payload.image!=='string')throw Error('Image provider returned no image.')
      shot.src=payload.image
      shot.hidden=false
      reference.hidden=false
      say('Reference rendered — click the image to open the full frame.','ai')
      // Hand the reference straight to New Human with both prompts filled.
      if(ctx.newHuman)await sendToWizard()
    }catch(error){say(error.message,'error')}
  }

  // Send the rendered reference into the New Human wizard together with the
  // brief and the master direction, then start the master when generation is
  // enabled there. Without generation the prompts are still saved on the
  // wizard so the assistant already has them.
  async function sendToWizard(){
    if(!shot.src)return
    try{
      if(!ctx.newHuman)throw Error('New Human is not available in this view.')
      const {brief,direction}=wizardPrompts(imageBox.value)
      const blob=await (await fetch(shot.src)).blob()
      const file=new File([blob],'ai-reference.png',{type:blob.type||'image/png'})
      const text=brief+'\n'+direction
      await ctx.newHuman()
      const wizard=await import('../wizard/controller.js')
      const state=await wizard.openWizard()
      if(!state.started)await wizard.dispatch({type:'start',text,files:[file]})
      else await wizard.dispatch({type:'message',nodeId:'ideation',text,files:[file]})
      const now=wizard.snapshot()
      if(now.allowGeneration&&now.nodes.ideation.status==='ready'){
        await wizard.generateNow({type:'generate',nodeId:'ideation',job:'master',prompt:direction},ctx)
        say('New Human wizard: reference, brief and master prompt sent — generating the master portrait.','ai')
      }else say('New Human wizard: reference, brief and master prompt filled in. Enable Nano Banana there to generate the master.','ai')
    }catch(error){say('Wizard: '+error.message,'error')}
  }

  send.onclick=()=>chat()
  render.onclick=()=>image()
  wizardButton.onclick=()=>sendToWizard()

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
      const mesh=state.mesh
      localStatus.textContent='Ollama '+(state.ollama.installed?(state.ollama.running?'running':'installed'):'missing')+
        ' · chat model '+(state.ollama.downloaded?'stored':'not stored')+
        ' · SD server '+(state.image.installed?(state.image.running?'running':'installed'):'missing')+
        ' · SDXL '+(state.image.downloaded?'stored':'not stored')+
        ' · TRELLIS.2 '+(mesh?(mesh.running?'running':mesh.downloaded?'3D ready':mesh.installed?'runtimes only':'missing'):'missing')+
        ' · '+state.jobs.filter(job=>job.phase==='running').length+' job(s) running'
    }catch{localStatus.textContent='Local AI status unavailable — start Companion.'}
  }
  const local=div('ai-local',info('Local AI servers'),localStatus,
    div('ai-local-actions',
      button('Install runtimes',()=>act('install'),'Download','secondary'),
      button('Download chat model',()=>act('pull'),'Box','secondary'),
      button('Download image model',()=>act('download'),'Image','secondary'),
      button('Download 3D model',()=>act('download-mesh'),'Box','secondary'),
      button('Load chat',()=>act('load',{kind:'chat'}),'Play','secondary'),
      button('Load image',()=>act('load',{kind:'image'}),'Play','secondary'),
      button('Load 3D',()=>act('load',{kind:'mesh'}),'Play','secondary'),
      button('Unload models',async()=>{for(const kind of ['chat','image','mesh'])await act('unload',{kind})},'Pause','secondary')))
  refreshLocal()
  say('Set the OpenAI-compatible endpoint and key in Settings → AI providers, then order anything.','note')
  return div('ai-panel',local,log,div('ai-composer',box,send),div('ai-image',imageBox,render,shot,reference))
}
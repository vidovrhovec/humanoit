import {web} from '../platform/host.js'
import {companionEnabled,ensureCompanion,localFetch} from '../platform/companion.js'
import {attr,button,div,h,info,span,toggle} from './ui.js'

async function request(changes){
  const response=await localFetch('keys','/api/humanoit/keys',{
    signal:AbortSignal.timeout(15000),
    method:changes?'POST':'GET',redirect:'error',cache:'no-store',mode:'same-origin',
    headers:{'X-Humanoit':'settings','Content-Type':'application/json'},
    body:changes?JSON.stringify(changes):undefined
  },{interactive:false})
  if(!response.ok||!response.headers.get('content-type')?.includes('application/json'))throw Error()
  const status=await response.json()
  if(typeof status.gemini!=='boolean'||typeof status.tripo!=='boolean')throw Error()
  return status
}

export async function getIntegrationStatus(){
  if(!web&&!['localhost','127.0.0.1','[::1]'].includes(location.hostname))return null
  if(!companionEnabled('keys'))return null
  return request()
}

// Each integration owns its masked key and permissions. The pages share
// one lazy status read and one atomic patch to the local account.
export function integrationPages(changed){
  let loading=false,saved
  const lifetime=new AbortController()
  function provider(id,title,keyName,options,help,enabledByDefault=true){
    const input=attr(h('input'),{type:'password',id:'humanoit-'+id,autocomplete:'off',spellcheck:false,maxlength:1024})
    const label=attr(h('label','',keyName+' API key'),{for:input.id})
    const status=span('key-status')
    const message=attr(info(''),{role:'status'})
    const retry=button('Try again',()=>load(true),web?'Link2':'RefreshCw','secondary')
    let remove=false
    const removeButton=button('Remove',()=>{remove=!remove;update();changed()},'','link')
    const enabled=toggle('Enable '+title,enabledByDefault,()=>{update();changed()},'provider-switch')
    const flags={[id+'Enabled']:enabled.querySelector('input')}
    const checked=key=>saved[key]??(key===id+'Enabled'?enabledByDefault:true)
    const permissions=options.map(([key,name,description])=>{
      const control=toggle(name,true,changed)
      flags[key]=control.querySelector('input')
      return div('setting-check',control,info(description))
    })
    const content=div('settings-keys',div('provider-state',enabled,info(help)),
      div('key-field',div('split',label,status),div('split',input,removeButton)),
      message,retry,div('provider-permissions',permissions))
    input.oninput=()=>{update();changed()}
    function update(){
      const active=flags[id+'Enabled'].checked
      for(const [key,box] of Object.entries(flags))box.disabled=!saved||(!active&&key!==id+'Enabled')
      input.disabled=!saved||remove
      removeButton.hidden=!saved?.[id]
      removeButton.textContent=remove?'Undo':'Remove'
      status.textContent=remove?'Remove on save':input.value.trim()?'Update on save':saved?.[id]?'Saved':saved?'Not set':''
      // While the field is locked, point to the action that unlocks it.
      input.placeholder=!saved?(retry.hidden?'':retry.lastElementChild.textContent):
        saved[id]?'Paste to replace':'Paste API key'
    }
    function show(text,canRetry=false){
      message.textContent=text
      retry.hidden=!canRetry
      retry.lastElementChild.textContent=companionEnabled('keys')?'Try again':companionEnabled('connection')?'Load settings':'Connect companion'
      if(saved)for(const [key,box] of Object.entries(flags))box.checked=checked(key)
      update()
    }
    function patch(){
      const changes={}
      if(!saved)return changes
      if(remove)changes[id]=null
      else if(input.value.trim())changes[id]=input.value.trim()
      for(const [key,box] of Object.entries(flags))if(box.checked!==checked(key))changes[key]=box.checked
      return changes
    }
    show('')
    return {id,title,content,load,fields:[],account:true,aliases:'api keys credentials tokens '+keyName,
      dirty:()=>Object.keys(patch()).length>0,patch,show,input,
      invalid:()=>!remove&&!/^[!-~]{0,1024}$/.test(input.value.trim())}
  }
  // OpenAI-compatible providers carry endpoint + key + model, not just a key.
  function aiProvider(id,title,endpointName,keyName,modelName,help,enabledByDefault=false,local=null){
    const input=attr(h('input'),{type:'password',id:'humanoit-'+id+'-key',autocomplete:'off',spellcheck:false,maxlength:1024})
    const endpoint=attr(h('input'),{type:'text',id:'humanoit-'+id+'-endpoint',autocomplete:'off',spellcheck:false,maxlength:300})
    const model=attr(h('input'),{type:'text',id:'humanoit-'+id+'-model',autocomplete:'off',spellcheck:false,maxlength:128})
    const label=attr(h('label','',keyName+' API key'),{for:input.id})
    const endpointLabel=attr(h('label','',endpointName),{for:endpoint.id})
    const modelLabel=attr(h('label','',modelName),{for:model.id})
    const status=span('key-status')
    const message=attr(info(''),{role:'status'})
    const retry=button('Try again',()=>load(true),web?'Link2':'RefreshCw','secondary')
    let remove=false
    const removeButton=button('Remove',()=>{remove=!remove;update();changed()},'','link')
    // Local runtimes (Ollama, LocalAI) answer on loopback ports with any
    // bearer string; one click fills the loopback endpoint and a model tag.
    const localButton=local&&button('Use local server',()=>{
      endpoint.value=local.endpoint;model.value=local.model
      if(!input.value.trim())input.value=local.key
      update();changed()
    },'Monitor','secondary')
    const enabled=toggle('Enable '+title,enabledByDefault,()=>{update();changed()},'provider-switch')
    const flags={[id+'Enabled']:enabled.querySelector('input')}
    const checked=key=>saved[key]??(key===id+'Enabled'?enabledByDefault:true)
    const content=div('settings-keys',
      div('provider-state',enabled,info(help)),
      div('key-field',div('split',endpointLabel,status),div('split',endpoint,removeButton)),
      div('key-field',div('split',label),div('split',input)),
      div('key-field',div('split',modelLabel),div('split',model)),
      div('split',message,localButton),
      message,retry)
    const fields=[endpoint,input,model]
    for(const field of fields)field.oninput=()=>{update();changed()}
    function update(){
      const active=flags[id+'Enabled'].checked
      for(const [key,box] of Object.entries(flags))box.disabled=!saved||(!active&&key!==id+'Enabled')
      for(const field of fields)field.disabled=!saved||remove
      removeButton.hidden=!saved?.[id+'Key']&&!saved?.[id+'Endpoint']
      removeButton.textContent=remove?'Undo':'Remove'
      status.textContent=remove?'Remove on save':input.value.trim()?'Update on save':saved?.[id+'Key']?'Saved':saved?'Not set':''
      endpoint.placeholder=saved?.[id+'Endpoint']?'Stored — paste to replace':'https://api.example.com/v1'
      input.placeholder=!saved?(retry.hidden?'':retry.lastElementChild.textContent):saved[id+'Key']?'Paste to replace':'Paste API key'
      model.placeholder=saved?.[id+'Model']?'Stored — paste to replace':'model name'
    }
    function show(text,canRetry=false){
      message.textContent=text
      retry.hidden=!canRetry
      retry.lastElementChild.textContent=companionEnabled('keys')?'Try again':companionEnabled('connection')?'Load settings':'Connect companion'
      if(saved)for(const [key,box] of Object.entries(flags))box.checked=checked(key)
      update()
    }
    function patch(){
      const changes={}
      if(!saved)return changes
      if(remove){changes[id+'Endpoint']=null;changes[id+'Key']=null;changes[id+'Model']=null}
      else{
        if(endpoint.value.trim())changes[id+'Endpoint']=endpoint.value.trim()
        if(input.value.trim())changes[id+'Key']=input.value.trim()
        if(model.value.trim())changes[id+'Model']=model.value.trim()
      }
      for(const [key,box] of Object.entries(flags))if(box.checked!==checked(key))changes[key]=box.checked
      return changes
    }
    show('')
    return {id,title,content,load,fields:[],account:true,aliases:'openai compatible endpoint key model '+title,
      dirty:()=>Object.keys(patch()).length>0,patch,show,input,
      invalid:()=>!remove&&!fields.every(field=>/^[!-~]{0,1024}$/.test(field.value.trim()))}
  }
  const pages=[
    provider('gemini','Nano Banana','Gemini',[
      ['geminiHair','Hair designs','Generate hairstyle concepts and additional views in Hair Studio.'],
      ['geminiLips','Lip textures','Generate a height map from a lip texture.']
    ],'Use Gemini for New Human previews and image generation. Turning this off also disables Vertex AI requests.'),
    provider('tripo','Tripo','Tripo',[
      ['tripoSingle','Single-image jobs','Build a 3D hairstyle or New Human scan from one approved image.'],
      ['tripoMulti','Multi-view jobs','Build a 3D hairstyle or New Human scan from several angles.']
    ],'Turning this off pauses job checks. Jobs already submitted may still finish and incur charges.'),
    provider('meshy','Meshy','Meshy',[],
      'Allow optional paid single-image mesh jobs in Hair Studio. SAFE-Hair remains local and is the default.',false),
    aiProvider('aiChat','AI chat','Chat endpoint (OpenAI-compatible)','Chat API key','Chat model',
      'Any OpenAI-compatible chat provider (OpenAI, OpenRouter, vLLM, llama.cpp, Ollama). The AI tab sends your orders through it and drives the editor with the returned actions.',
      false,{endpoint:'http://127.0.0.1:11434/v1',model:'qwen3:14b',key:'ollama'}),
    aiProvider('aiImage','AI image','Image endpoint (OpenAI-compatible)','Image API key','Image model',
      'OpenAI-compatible image generation. The AI tab renders reference images with this model. Local Stable Diffusion gives true text-to-image; see docs/ai-local.md.',
      false,{endpoint:'http://127.0.0.1:8080/v1',model:'sd_xl_base_1.0.safetensors',key:'local'})
  ]
  // Search can select an integration page. Only the connect button may
  // open a pairing dialog, and no request timeout runs during installation.
  async function load(interactive=false){
    if(saved||loading)return
    const show=(...args)=>pages.forEach(p=>p.show(...args))
    if(!web&&!['localhost','127.0.0.1','[::1]'].includes(location.hostname)){
      show('Open the local Humanoit editor to manage integrations.')
      return
    }
    loading=true
    try{
      if(!companionEnabled('keys')&&(!interactive||!await ensureCompanion('keys',{signal:lifetime.signal}))){
        show(companionEnabled('connection')?'Load API key settings from Humanoit Companion.':'Connect Humanoit Companion to manage API keys on this computer.',true)
        return
      }
      show('Checking integration settings…')
      saved=await request()
      show('')
    }catch{show(web?'Cannot read settings. Check Humanoit Companion and try again.':'Cannot read settings. Check that the local Humanoit server is running.',true)}
    finally{loading=false}
  }
  function clear(){
    lifetime.abort()
    for(const p of pages)p.input.value=''
  }
  async function save(){
    const changes=Object.assign({},...pages.map(p=>p.patch()))
    try{
      if(!await ensureCompanion('keys',{signal:lifetime.signal}))throw Error()
      await request(changes)
    }catch{throw Error(web?'Could not save integrations. Check Humanoit Companion and try again.':'Could not save integrations. Check the local server and try again.')}
    clear()
    window.dispatchEvent(new Event('humanoit-keys-changed'))
  }
  return {pages,save,clear}
}

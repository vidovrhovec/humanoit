// Generated characters: bald head meshes and body meshes produced by the
// local SDXL + TRELLIS.2 pipeline, stored by Companion. Heads appear in Face
// presets and bodies in the body gallery; the selected head and body are
// composed on demand into one figure GLB and shown in a viewer.
import {localFetch} from '../platform/companion.js'
import {attr,button,div,h,icon,info,pressed,span,titleRow} from './ui.js'
import './generated-figures.css'

const KEY='humanoit.generated.selection'
const EVENTS='humanoit-generated-changed'
let cache=null,listening=false,job=null,pollTimer=null

const validId=id=>typeof id==='string'&&/^[a-z0-9][a-z0-9-]{0,47}$/.test(id)
export function generatedSelection(){
  try{
    const value=JSON.parse(localStorage.getItem(KEY)||'{}')
    return {head:validId(value.head)?value.head:null,body:validId(value.body)?value.body:null}
  }catch{return {head:null,body:null}}
}
export function setGeneratedSelection(patch){
  const next={...generatedSelection(),...patch}
  if(!validId(next.head))next.head=null
  if(!validId(next.body))next.body=null
  try{localStorage.setItem(KEY,JSON.stringify(next))}catch{}
  window.dispatchEvent(new Event(EVENTS))
  return next
}
export function onGeneratedChange(listener){
  if(!listening){listening=true}
  window.addEventListener(EVENTS,listener)
  return ()=>window.removeEventListener(EVENTS,listener)
}

export async function generatedLibrary({force=false,interactive=true}={}){
  if(cache&&!force)return cache
  try{
    const response=await localFetch('characters','/api/humanoit/characters',{method:'GET',cache:'no-store'},{interactive})
    const data=await response.json()
    cache={items:data.items??[],faces:data.faces??[],bodies:data.bodies??[]}
  }catch(error){
    if(interactive)throw error
    cache={items:[],faces:[],bodies:[]}
  }
  return cache
}
export function invalidateGenerated(){cache=null;window.dispatchEvent(new Event(EVENTS))}

async function postJSON(path,body){
  const response=await localFetch('characters','/api/humanoit/characters/'+path,{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
  const data=await response.json().catch(()=>null)
  if(!response.ok)throw Error(data?.error||('Companion request failed ('+response.status+').'))
  return data
}

export async function composeGenerated(head,body){
  if(!validId(head)||!validId(body))throw Error('Choose both a generated head and a generated body.')
  return await postJSON('compose',{head,body})
}

export function generatedJob(){return job}
export async function generatedStatus(){
  try{
    const response=await localFetch('characters','/api/humanoit/characters/status',{method:'GET',cache:'no-store'},{interactive:false})
    job=await response.json()
    return job
  }catch{return null}
}
export async function generateCharacter(ctx,{kind='woman',name=''}={}){
  try{
    const data=await postJSON('generate',{kind,name})
    job=data
    ctx.notify('Generating '+name+'… This takes a few minutes (SDXL + two TRELLIS.2 runs).')
    watchJob(ctx)
    return data
  }catch(error){ctx.error(error)}
}
function watchJob(ctx){
  clearTimeout(pollTimer)
  const tick=async()=>{
    const status=await generatedStatus()
    job=status?.job??job
    ctx.generatedJobNote?.(job)
    if(job?.phase==='running'){pollTimer=setTimeout(tick,3000);return}
    invalidateGenerated()
    if(job?.phase==='done')ctx.notify('Generated '+(job.name||job.id)+' · now available in Faces and bodies.')
    else if(job?.phase==='failed')ctx.error(Error(job.error||'Character generation failed.'))
  }
  pollTimer=setTimeout(tick,1500)
}

function dataUrlToBytes(dataUrl){
  const base64=dataUrl.split(',')[1]??''
  const raw=atob(base64),bytes=new Uint8Array(raw.length)
  for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i)
  return bytes.buffer
}

// Modal viewer for the composed figure. Three.js is loaded lazily so the
// editor start path stays free of the renderer; without WebGL the modal
// still offers the composed GLB and the two source thumbnails.
export async function openGeneratedFigure(ctx,initial){
  if(initial)setGeneratedSelection(initial)
  const selected={...generatedSelection()}
  let library
  try{library=await generatedLibrary({force:true})}catch(error){return ctx.error(error)}
  if(!library.faces.length&&!library.bodies.length)
    return ctx.notify('No generated characters yet. Create one with Generate character in Face → Shape → Face presets.')
  const {main,close}=ctx.modal('Generated figure')
  const stage=div('generated-viewer')
  const note=div('generated-note')
  const pickers=div('generated-pickers')
  const tools=div('generated-tools')
  let current=null,stop=null
  const label=id=>library.items.find(item=>item.id===id)?.name??id
  const headSelect=attr(h('select','gen-select'),{'aria-label':'Generated head face'})
  headSelect.append(attr(new Option('Choose a generated head…',''),{value:''}))
  for(const face of library.faces)headSelect.append(attr(new Option(face.name+' · '+face.kind,face.id),{value:face.id}))
  headSelect.value=selected.head??''
  headSelect.onchange=()=>{setGeneratedSelection({head:headSelect.value||null});render()}
  const bodySelect=attr(h('select','gen-select'),{'aria-label':'Generated body'})
  bodySelect.append(attr(new Option('Choose a generated body…',''),{value:''}))
  for(const body of library.bodies)bodySelect.append(attr(new Option(body.name+' · '+body.kind,body.id),{value:body.id}))
  bodySelect.value=selected.body??''
  bodySelect.onchange=()=>{setGeneratedSelection({body:bodySelect.value||null});render()}
  pickers.append(div('gen-pick',span('gen-pick-label','Face'),headSelect),div('gen-pick',span('gen-pick-label','Body'),bodySelect))
  const download=button('Download GLB',()=>{
    if(!current)return
    const link=attr(h('a'),{href:current.glb,download:(selected.head||'head')+'--'+(selected.body||'body')+'.glb'})
    document.body.append(link);link.click();link.remove()
  },'Download','secondary')
  const openHead=button('Download head',()=>{},'Download','secondary')
  const openBody=button('Download body',()=>{},'Download','secondary')
  tools.append(download,openHead,openBody)
  const downloadPart=async(id,part)=>{
    if(!id)return
    try{
      const data=await postJSON('file',{id,part})
      save(data.glb,part+'-'+id+'.glb')
    }catch(error){ctx.error(error)}
  }
  openHead.onclick=()=>downloadPart(generatedSelection().head,'head')
  openBody.onclick=()=>downloadPart(generatedSelection().body,'body')
  const save=(dataUrl,name)=>{
    const link=attr(h('a'),{href:dataUrl,download:name})
    document.body.append(link);link.click();link.remove()
  }
  async function render(){
    stop?.();stop=null;current=null
    stage.replaceChildren();note.replaceChildren();download.disabled=true
    openHead.disabled=!selected.head;openBody.disabled=!selected.body
    const sel=generatedSelection()
    if(!sel.head||!sel.body){
      note.append(info('Choose a generated face and a generated body to compose one figure.'))
      return
    }
    try{
      await ctx.task('Composing figure…',async()=>{
        const result=await composeGenerated(sel.head,sel.body)
        current=result
        download.disabled=false
        note.append(span('',label(sel.head)+' head + '+label(sel.body)+' body · '+(result.bytes/1e6).toFixed(1)+' MB'))
        await viewFigure(stage,result.glb,{setStop:fn=>{stop=fn}})
      })
    }catch(error){note.append(info(error.message??'Could not compose the figure.'))}
  }
  render()
  const refresh=()=>{const sel=generatedSelection();headSelect.value=sel.head??'';bodySelect.value=sel.body??''}
  const off=onGeneratedChange(refresh)
  const footer=div('modal-bottom',button('Close',()=>{stop?.();off();close()},'','secondary'))
  main.append(pickers,stage,note,tools,footer)
}

async function viewFigure(host,dataUrl,{setStop}){
  let three
  try{three=await import('three');}catch{host.append(info('3D viewer unavailable.'));return}
  let GLTFLoader
  try{({GLTFLoader}=await import('three/addons/loaders/GLTFLoader.js'))}catch{host.append(info('3D viewer unavailable.'));return}
  const canvas=attr(h('canvas','generated-canvas'),{width:'420',height:'560'})
  host.append(canvas)
  host.append(span('generated-hint','Drag to rotate · scroll to zoom · double-click to reset'))
  let renderer
  try{renderer=new three.WebGLRenderer({canvas,antialias:true,alpha:true})}catch{
    canvas.remove();host.append(info('WebGL is not available here. Download the GLB to inspect the figure.'));return
  }
  renderer.setPixelRatio(Math.min(2,window.devicePixelRatio||1))
  const scene=new three.Scene()
  scene.add(new three.AmbientLight(0xffffff,1.05))
  const key=new three.DirectionalLight(0xffffff,2.2);key.position.set(1.2,2.2,2);scene.add(key)
  const fill=new three.DirectionalLight(0xffffff,0.9);fill.position.set(-1.5,0.5,-1);scene.add(fill)
  const camera=new three.PerspectiveCamera(32,canvas.width/canvas.height,0.01,50)
  const {scene:model}=await new GLTFLoader().parseAsync(dataUrlToBytes(dataUrl),'')
  scene.add(model)
  const box=new three.Box3().setFromObject(model)
  const center=box.getCenter(new three.Vector3()),size=box.getSize(new three.Vector3())
  const fit=Math.max(size.x,size.y,size.z)
  camera.position.set(center.x,center.y+size.y*0.04,center.z+fit*2.2)
  camera.lookAt(center)
  const resize=()=>{
    const width=canvas.clientWidth||420,height=canvas.clientHeight||560
    renderer.setSize(width,height,false)
    camera.aspect=width/height;camera.updateProjectionMatrix()
  }
  const observer=typeof ResizeObserver==='function'?new ResizeObserver(resize):null
  observer?.observe(canvas)
  resize()
  let running=true,frame,dragging=false,lastX=0,lastY=0,spinY=0,tiltX=0,zoom=2.2,userMoved=false
  const home={zoom:2.2,tiltX:0,spinY:0}
  const place=()=>{
    camera.position.set(center.x+Math.sin(spinY)*fit*zoom,center.y+size.y*0.04+tiltX*fit,center.z+Math.cos(spinY)*fit*zoom)
    camera.lookAt(center)
  }
  const spin=()=>{
    if(!running)return
    if(!dragging&&!userMoved)model.rotation.y+=0.007
    place()
    renderer.render(scene,camera)
    frame=requestAnimationFrame(spin)
  }
  canvas.onpointerdown=event=>{dragging=true;userMoved=true;lastX=event.clientX;lastY=event.clientY;canvas.setPointerCapture?.(event.pointerId)}
  canvas.onpointermove=event=>{
    if(!dragging)return
    spinY-= (event.clientX-lastX)*0.01
    tiltX=Math.max(-0.6,Math.min(0.9,tiltX+(event.clientY-lastY)*0.008))
    lastX=event.clientX;lastY=event.clientY
  }
  const release=()=>{dragging=false}
  canvas.onpointerup=release
  canvas.onpointercancel=release
  canvas.onwheel=event=>{event.preventDefault();userMoved=true;zoom=Math.max(1.05,Math.min(4,zoom*(1+Math.sign(event.deltaY)*0.09)))}
  canvas.ondblclick=()=>{spinY=home.spinY;tiltX=home.tiltX;zoom=home.zoom;model.rotation.y=0;userMoved=false}
  spin()
  setStop(()=>{
    running=false
    cancelAnimationFrame(frame)
    observer?.disconnect()
    scene.traverse(object=>{
      object.geometry?.dispose?.()
      const materials=Array.isArray(object.material)?object.material:[object.material]
      for(const material of materials){material?.map?.dispose?.();material?.dispose?.()}
    })
    renderer.dispose()
  })
}

// Face preset section: generated heads are picked here exactly like the
// built-in faces, and reused on any generated body.
export function generatedFaceSection(ctx){
  const list=div('saved-face-grid'),status=div('generated-status')
  const refresh=()=>{
    const selected=generatedSelection()
    for(const card of list.querySelectorAll('.saved-face-pick'))
      pressed(card,card.dataset.id===selected.head)
  }
  async function fill(){
    let library
    try{library=await generatedLibrary({force:true})}catch{
      list.replaceChildren()
      status.replaceChildren(info('Generated characters need Companion connected (Local AI servers + Generated characters).'))
      return
    }
    list.replaceChildren()
    for(const face of library.faces){
      const pick=button('',()=>{
        const current=generatedSelection()
        if(current.head===face.id){setGeneratedSelection({head:null});ctx.notify('Generated head cleared');ctx.panel(true);return}
        const hasBody=library.bodies.some(item=>item.id===face.id)
        const body=current.body??(hasBody?face.id:null)
        const next=setGeneratedSelection({head:face.id,...(body?{body}:{})})
        ctx.panel(true)
        if(next.head&&next.body){ctx.notify(face.name+' · showing composed figure');openGeneratedFigure(ctx)}
        else ctx.notify(face.name+' · head selected. Pick a generated body in the body gallery to compose.')
      },'','saved-face-pick')
      pick.dataset.id=face.id
      pick.setAttribute('aria-label','Use generated face · '+face.name)
      if(face.thumb)pick.append(attr(h('img'),{alt:'',src:face.thumb,draggable:false}))
      else pick.append(span('library-face-icon',icon('ScanFace',30)))
      pick.append(span('',face.name))
      const remove=button('',async()=>{
        if(!window.confirm('Remove generated character “'+face.name+'”?'))return
        try{await postJSON('remove',{id:face.id});invalidateGenerated();fill();ctx.notify('Removed '+face.name)}
        catch(error){ctx.error(error)}
      },'Trash2','tool saved-face-more')
      remove.setAttribute('aria-label','Remove generated face · '+face.name)
      list.append(div('saved-face',pick,remove))
    }
    if(!library.faces.length)list.append(div('empty',icon('ScanFace',22),span('','No generated faces yet')))
    refresh()
  }
  const kind=attr(h('select','gen-kind'),{'aria-label':'Character kind'})
  for(const [value,text] of [['woman','Woman'],['man','Man'],['child','Child']])
    kind.append(attr(new Option(text,value),{value}))
  const nameInput=attr(h('input','gen-name'),{type:'text',placeholder:'Name (optional)',maxlength:'48','aria-label':'Character name'})
  const generateBtn=button('Generate character',()=>generateCharacter(ctx,{kind:kind.value,name:nameInput.value.trim()}),'Sparkles','secondary','Bald head + body through local SDXL and TRELLIS.2')
  const openBtn=button('Generated figure',()=>openGeneratedFigure(ctx),'Eye','primary')
  const controls=div('generated-controls',kind,nameInput,generateBtn,openBtn)
  const showJob=current=>{
    if(!current)return
    if(current.phase==='running')status.replaceChildren(info('Generating '+current.name+'… '+(current.note||'')))
    else if(current.phase==='failed')status.replaceChildren(info('Generation failed: '+(current.error||current.note||'')))
    else status.replaceChildren()
  }
  ctx.generatedJobNote=showJob
  generatedStatus().then(data=>{if(data?.job?.phase==='running')showJob(data.job)})
  const off=onGeneratedChange(()=>{fill()})
  ctx.onDispose?.push?.(()=>off())
  fill()
  ctx.watch(refresh)
  return div('pad stack generated-faces',
    titleRow('Generated faces',button('Refresh',()=>fill(),'RefreshCw','link','Reload generated heads from Companion')),
    info('Bald heads generated separately at high resolution. Pick one here, then pick a generated body in the body gallery to compose a figure.'),
    controls,status,list)
}

// Generated body cards appear in the left preset gallery next to the built-in
// bodies. Selecting one marks it for the generated figure (Faces + bodies).
let bodyGrid=null,bodyContext=null,bound=false
export function appendGeneratedBodies(ctx,grid){
  bodyGrid=grid;bodyContext=ctx
  const draw=library=>{
    if(!bodyGrid?.isConnected||bodyGrid!==grid)return
    for(const old of grid.querySelectorAll('.generated-body'))old.remove()
    if(library.bodies.length)for(const placeholder of grid.querySelectorAll('.empty'))placeholder.remove()
    const selected=generatedSelection()
    for(const body of library.bodies){
      const pic=div('preset-picture')
      if(body.thumb)pic.append(attr(h('img'),{alt:'',loading:'lazy',draggable:false,src:body.thumb}))
      const btn=pressed(attr(h('button','preset',pic,span('preset-name',body.name+' · generated')),{'aria-label':body.name+' generated body'}),selected.body===body.id)
      btn.onclick=()=>{
        const current=generatedSelection()
        if(current.body===body.id){setGeneratedSelection({body:null});(bodyContext??ctx).notify('Generated body cleared');(bodyContext??ctx).panel(true);return}
        const hasHead=library.faces.some(item=>item.id===body.id)
        const head=current.head??(hasHead?body.id:null)
        const next=setGeneratedSelection({body:body.id,...(head?{head}:{})})
        const context=bodyContext??ctx
        context.panel(true)
        if(next.head&&next.body){context.notify(body.name+' · showing composed figure');openGeneratedFigure(context)}
        else context.notify(body.name+' · body selected. Pick a generated head in Face → Shape → Face presets to compose.')
      }
      grid.append(div('preset-wrap generated-body',btn))
    }
  }
  if(cache)draw(cache)
  generatedLibrary({interactive:false}).then(draw)
  if(!bound){
    bound=true
    window.addEventListener(EVENTS,()=>{
      if(!bodyGrid?.isConnected)return
      generatedLibrary({force:true,interactive:false}).then(draw)
    })
  }
}

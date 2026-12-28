// Generated characters library. Each character is stored as two separate
// assets — a bald head mesh and a body mesh — plus their source images and
// thumbnails. Faces and bodies are picked independently and composed on
// demand with glb-mesh, the same way the editor keeps faces separate from
// bodies. Generation is a background job that drives SDXL + TRELLIS.2.
import {spawn} from 'node:child_process'
import {existsSync,mkdirSync,readFileSync,readdirSync,rmSync,statSync,writeFileSync} from 'node:fs'
import {dirname,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {aiLocalPaths,localAi} from './ai-local.mjs'
import {composeGlb,parseGlb} from './glb-mesh.mjs'

export const KINDS=['woman','man','child']
const ID=/^[a-z0-9][a-z0-9-]{0,47}$/
const here=dirname(fileURLToPath(import.meta.url))
export const generateScript=join(here,'..','scripts','ai','generate-character.py')

export function charactersPaths(home=aiLocalPaths().home){
  return {root:process.env.HUMANOIT_GENERATED_HOME||join(home,'generated')}
}

const dataUrl=(path,mime)=>{
  if(!existsSync(path))return null
  return 'data:'+mime+';base64,'+readFileSync(path).toString('base64')
}
const clean=id=>{if(!ID.test(id??''))throw Error('Invalid character ID.');return id}

export function createCharacters({root=charactersPaths().root,python=process.env.HUMANOIT_PYTHON||'python3',
  script=generateScript,spawner=spawn,onDone=async()=>{},repo=join(here,'..')}={}){
  let job=null,child=null
  function directory(id){return join(root,clean(id))}
  function meta(id){
    const file=join(directory(id),'meta.json')
    if(!existsSync(file))return null
    try{return JSON.parse(readFileSync(file,'utf8'))}catch{return null}
  }
  function entry(record){
    const dir=join(root,record.id)
    const head=join(dir,record.files?.headThumb??'head-320.webp')
    const body=join(dir,record.files?.bodyThumb??'body-360.webp')
    const figure=join(dir,record.files?.figure??'figure.glb')
    return {id:record.id,name:record.name??record.id,kind:record.kind??'woman',created:record.created??0,
      seed:record.seed??null,resolution:record.resolution??1024,
      files:{head:record.files?.head??'head.glb',body:record.files?.body??'body.glb',figure:record.files?.figure??'figure.glb'},
      bytes:existsSync(figure)?statSync(figure).size:0,
      headThumb:dataUrl(head,'image/webp'),bodyThumb:dataUrl(body,'image/webp')}
  }
  function list(){
    if(!existsSync(root))return {items:[],faces:[],bodies:[]}
    const items=[]
    for(const name of readdirSync(root)){
      if(!ID.test(name))continue
      const record=meta(name)
      if(record)items.push(entry(record))
    }
    const rank={woman:0,man:1,child:2}
    items.sort((a,b)=>(rank[a.kind]??9)-(rank[b.kind]??9)||(b.created??0)-(a.created??0))
    return {items,faces:items.map(item=>({id:item.id,name:item.name,kind:item.kind,thumb:item.headThumb,created:item.created})),
      bodies:items.map(item=>({id:item.id,name:item.name,kind:item.kind,thumb:item.bodyThumb,created:item.created}))}
  }
  function compose(headId,bodyId){
    const headDir=directory(headId),bodyDir=directory(bodyId)
    const headFile=join(headDir,meta(headId)?.files?.head??'head.glb')
    const bodyFile=join(bodyDir,meta(bodyId)?.files?.body??'body.glb')
    if(!existsSync(headFile))throw Error('Head mesh is missing for '+headId+'.')
    if(!existsSync(bodyFile))throw Error('Body mesh is missing for '+bodyId+'.')
    const composed=composeGlb(readFileSync(bodyFile),readFileSync(headFile))
    const dir=join(root,'_composed')
    mkdirSync(dir,{recursive:true})
    const name=bodyId+'--'+headId+'.glb'
    writeFileSync(join(dir,name),composed.buffer)
    const info={scale:composed.info.scale,bodySkullWidth:composed.info.bodySkullWidth,
      headSkullWidth:composed.info.headSkullWidth,flareX:composed.info.flareX,flareZ:composed.info.flareZ,
      bodyNeck:{y:composed.info.bodyNeck.y,width:composed.info.bodyNeck.width,depth:composed.info.bodyNeck.depth},
      headNeck:{y:composed.info.headNeck.y,width:composed.info.headNeck.width,depth:composed.info.headNeck.depth},
      bbox:composed.info.bbox}
    return {head:headId,body:bodyId,file:name,bytes:composed.buffer.length,
      glb:'data:model/gltf-binary;base64,'+composed.buffer.toString('base64'),info}
  }
  function file(input={}){
    const id=clean(input.id??'')
    const part=String(input.part??'figure')
    if(!['head','body','figure'].includes(part))throw Error('Unknown character file.')
    const record=meta(id)
    if(!record)throw Error('Character not found.')
    const name=part==='head'?record.files?.head??'head.glb':part==='body'?record.files?.body??'body.glb':record.files?.figure??'figure.glb'
    const path=join(directory(id),name)
    if(!existsSync(path))throw Error('Character file is missing.')
    const buffer=readFileSync(path)
    return {id,part,bytes:buffer.length,glb:'data:model/gltf-binary;base64,'+buffer.toString('base64')}
  }
  function readComposed(name){
    clean(name.replace(/\.glb$/,''))
    const file=join(root,'_composed',name)
    if(!/^(composed|[-a-z0-9]+--[-a-z0-9]+)\.glb$/.test(name)||!existsSync(file))return null
    return readFileSync(file)
  }
  function remove(id){
    const record=meta(id)
    if(!record)throw Error('Character not found.')
    if(job&&job.phase==='running'&&job.id===id)throw Error('Character is still generating.')
    rmSync(directory(id),{recursive:true,force:true})
    return {removed:id}
  }
  function status(){return {job:job?{...job}:null}}
  function generate(body={}){
    const kind=String(body.kind??'woman')
    if(!KINDS.includes(kind))throw Error('Choose kind woman, man or child.')
    if(job&&job.phase==='running')throw Error('Another character is still generating.')
    const name=String(body.name??'').trim().slice(0,48)||kind.charAt(0).toUpperCase()+kind.slice(1)
    const seed=Number.isInteger(body.seed)?body.seed:undefined
    let id=typeof body.id==='string'&&body.id.trim()?clean(body.id.trim()):kind
    for(let n=2;existsSync(directory(id));n++)id=kind+'-'+n
    const args=[script,'--kind',kind,'--name',name,'--id',id,'--out',root]
    if(seed!=null)args.push('--seed',String(seed))
    if(typeof body.source==='string'&&body.source)args.push('--source',body.source)
    if(typeof body.headSource==='string'&&body.headSource)args.push('--head-source',body.headSource)
    const started=Date.now()
    const current=job={id,kind,name,phase:'running',progress:0,note:'Starting…',error:null,started}
    mkdirSync(root,{recursive:true})
    const proc=spawner(python,args,{cwd:repo,env:{...process.env}})
    child=proc
    const touch=line=>{current.note=String(line).trim().slice(0,200)}
    proc.stdout?.on('data',chunk=>touch(String(chunk).split('\n').filter(Boolean).pop()??''))
    proc.stderr?.on('data',chunk=>touch(String(chunk).split('\n').filter(Boolean).pop()??''))
    proc.on('error',error=>{current.phase='failed';current.error=error.message;current.note=error.message;child=null})
    proc.on('close',code=>{
      child=null
      if(code===0){
        current.phase='done';current.progress=100;current.note='Finished.'
        const record=meta(id)
        if(record)current.item=entry(record)
      }else{
        current.phase='failed';current.error=current.note&&current.note!=='Starting…'?current.note:'Exited with code '+code
      }
      Promise.resolve(onDone()).catch(()=>{})
    })
    return {started:true,job:{...current}}
  }
  function shutdown(){
    if(child)try{child.kill('SIGTERM')}catch{}
    child=null
  }
  function isValidGlb(buffer){
    try{parseGlb(buffer);return true}catch{return false}
  }
  return {root,python,script,list,meta,compose,file,readComposed,remove,status,generate,shutdown,isValidGlb}
}

export function charactersMiddleware(service){
  return async(req,res)=>{
    res.setHeader('Cache-Control','no-store')
    res.setHeader('Content-Type','application/json')
    const fail=(code,error)=>{res.statusCode=code;res.end(JSON.stringify({error}))}
    try{
      if(req.url==='/'&&req.method==='GET')return res.end(JSON.stringify(service.list()))
      if(req.url==='/status'&&req.method==='GET')return res.end(JSON.stringify(service.status()))
      if(req.method!=='POST')return fail(405,'Expected GET or POST.')
      const chunks=[]
      let size=0
      for await(const chunk of req){
        size+=chunk.length
        if(size>64*1024)return fail(413,'Request too large.')
        chunks.push(chunk)
      }
      let body={}
      try{body=JSON.parse(Buffer.concat(chunks).toString('utf8')||'{}')}catch{return fail(400,'Expected JSON.')}
      if(req.url==='/compose'){
        if(typeof body.head!=='string'||typeof body.body!=='string')return fail(400,'Choose a head and a body.')
        return res.end(JSON.stringify(service.compose(body.head,body.body)))
      }
      if(req.url==='/file')return res.end(JSON.stringify(service.file(body)))
      if(req.url==='/generate'){
        if(!await localAi.load('image'))return fail(503,'The local image model is not installed. Install runtimes and download the image model in Settings → Integrations → Local AI.')
        return res.end(JSON.stringify(service.generate(body)))
      }
      if(req.url==='/remove'){
        if(typeof body.id!=='string')return fail(400,'Expected a character ID.')
        return res.end(JSON.stringify(service.remove(body.id)))
      }
      return fail(404,'Unknown generated character request.')
    }catch(error){fail(error.statusCode??500,error.message??'Generated character request failed.')}
  }
}

// One library and job queue per Companion process, shared by the middleware
// and the companion routes; the image server is released when a job finishes.
export const characters=createCharacters({onDone:()=>localAi.unload('image')})
function setup({middlewares}){
  middlewares.use('/api/humanoit/characters',charactersMiddleware(characters))
}
export const charactersService={name:'humanoit-characters',configureServer:setup,configurePreviewServer:setup}

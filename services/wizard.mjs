import {createHash,randomUUID} from 'node:crypto'
import {deflateSync,inflateSync} from 'node:zlib'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {mkdir,readFile,rename,rm,writeFile} from 'node:fs/promises'
import {homedir,tmpdir} from 'node:os'
import {join} from 'node:path'
import {keyStore,providerConfig} from './api-keys.mjs'
import {localAi} from './ai-local.mjs'

const gemini='https://generativelanguage.googleapis.com/v1beta/models/gemini-nano-banana-3:generateContent'
const tripo='https://openapi.tripo3d.ai/v3'
const requests={generate:19e6,scan:68e6,poll:512,status:1024}
const taskId=id=>typeof id==='string'&&/^[\w-]{6,120}$/.test(id)
class WizardError extends Error {}

const crcTable=Array.from({length:256},(_,n)=>{let c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0})
function crc32(buffer){
  let c=0xffffffff
  for(let i=0;i<buffer.length;i++)c=crcTable[(c^buffer[i])&0xff]^(c>>>8)
  return (c^0xffffffff)>>>0
}
function pngChunk(type,data){
  const length=Buffer.alloc(4);length.writeUInt32BE(data.length)
  const name=Buffer.from(type,'latin1')
  const crc=Buffer.alloc(4);crc.writeUInt32BE(crc32(Buffer.concat([name,data])))
  return Buffer.concat([length,name,data,crc])
}
function decodePng(buffer){
  const signature='89504e470d0a1a0a'
  check(buffer.subarray(0,8).toString('hex')===signature,'Expected a PNG image.')
  let offset=8,width=0,height=0,depth=0,type=0,interlace=0
  const chunks=[]
  while(offset+8<=buffer.length){
    const length=buffer.readUInt32BE(offset),name=buffer.toString('latin1',offset+4,offset+8)
    const data=buffer.subarray(offset+8,offset+8+length)
    offset+=12+length
    if(name==='IHDR'){width=data.readUInt32BE(0);height=data.readUInt32BE(4);depth=data[8];type=data[9];interlace=data[12]}
    else if(name==='IDAT')chunks.push(data)
    else if(name==='IEND')break
  }
  check(width>0&&height>0&&depth===8&&[0,2,4,6].includes(type)&&interlace===0,'Unsupported PNG image.')
  const channels=type===0?1:type===2?3:type===4?2:4
  const raw=inflateSync(Buffer.concat(chunks)),stride=width*channels
  const out=Buffer.alloc(stride*height)
  let source=0
  for(let y=0;y<height;y++){
    const filter=raw[source++],row=y*stride,prev=row-stride
    for(let x=0;x<stride;x++){
      const value=raw[source++],a=x>=channels?out[row+x-channels]:0,b=y?out[prev+x]:0,c=y&&x>=channels?out[prev+x-channels]:0
      let predicted=0
      if(filter===1)predicted=a
      else if(filter===2)predicted=b
      else if(filter===3)predicted=(a+b)>>1
      else if(filter===4){const p=a+b-c,pa=Math.abs(p-a),pb=Math.abs(p-b),pc=Math.abs(p-c);predicted=pa<=pb&&pa<=pc?a:pb<=pc?b:c}
      else check(filter===0,'Unsupported PNG filter.')
      out[row+x]=(value+predicted)&255
    }
  }
  return {width,height,channels,data:out}
}
function encodePng(width,height,rgb){
  const stride=width*3,raw=Buffer.alloc((stride+1)*height)
  for(let y=0;y<height;y++){
    raw[y*(stride+1)]=0
    rgb.copy(raw,y*(stride+1)+1,y*stride,(y+1)*stride)
  }
  const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(width,0);ihdr.writeUInt32BE(height,4);ihdr[8]=8;ihdr[9]=2
  const buffer=Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),pngChunk('IHDR',ihdr),
    pngChunk('IDAT',deflateSync(raw)),pngChunk('IEND',Buffer.alloc(0))])
  return 'data:image/png;base64,'+buffer.toString('base64')
}
function pngPixels(dataUrl){
  const match=/^data:image\/png;base64,(.+)$/i.exec(dataUrl??'')
  check(match,'Expected a PNG image.')
  const image=decodePng(Buffer.from(match[1],'base64'))
  const rgb=Buffer.alloc(image.width*image.height*3)
  for(let i=0,j=0;i<image.data.length;i+=image.channels,j+=3){
    if(image.channels===1||image.channels===2){
      rgb[j]=rgb[j+1]=rgb[j+2]=image.data[i]
    }else{
      rgb[j]=image.data[i];rgb[j+1]=image.data[i+1];rgb[j+2]=image.data[i+2]
    }
  }
  return {width:image.width,height:image.height,rgb}
}
function stitchPair(left,right){
  const a=pngPixels(left),b=pngPixels(right)
  const width=a.width+b.width,height=Math.max(a.height,b.height)
  const out=Buffer.alloc(width*height*3,128)
  for(const [image,x0] of [[a,0],[b,a.width]]){
    const top=Math.floor((height-image.height)/2)
    for(let y=0;y<image.height;y++)
      image.rgb.copy(out,((top+y)*width+x0)*3,y*image.width*3,(y+1)*image.width*3)
  }
  return encodePng(width,height,out)
}
const LOCAL_NEG='text, watermark, logo, border, frame, collage, cropped head, cropped feet, out of frame, cartoon, anime, 3d render, doll, low quality, blurry, deformed hands, extra limbs'
const POSE_NEG='arms down, arms at sides, hands on hips, elbows bent, nude, naked, topless, bottomless, lingerie, underwear, bra, panties, bikini, multiple people, multiple views, grid, lines, labels'
const HEAD_NEG='full body, torso, arms, clothes, shoulders, multiple people, multiple views, grid, lines, labels, black and white, monochrome, grayscale, sepia, mannequin, plastic skin, doll, mannequin head, jewelry, earrings, necklace, choker, collar'
const execFileAsync=promisify(execFile)
function cropRgb(image,x0,y0,x1,y1){
  const width=Math.max(1,x1-x0),height=Math.max(1,y1-y0),rgb=Buffer.alloc(width*height*3)
  for(let y=0;y<height;y++){
    const sy=Math.min(image.height-1,Math.max(0,y0+y))
    for(let x=0;x<width;x++){
      const sx=Math.min(image.width-1,Math.max(0,x0+x))
      const si=(sy*image.width+sx)*3,di=(y*width+x)*3
      rgb[di]=image.rgb[si];rgb[di+1]=image.rgb[si+1];rgb[di+2]=image.rgb[si+2]
    }
  }
  return {width,height,rgb}
}
function mirrorRgb(image){
  const rgb=Buffer.alloc(image.width*image.height*3)
  for(let y=0;y<image.height;y++)for(let x=0;x<image.width;x++){
    const si=(y*image.width+x)*3,di=(y*image.width+(image.width-1-x))*3
    rgb[di]=image.rgb[si];rgb[di+1]=image.rgb[si+1];rgb[di+2]=image.rgb[si+2]
  }
  return {width:image.width,height:image.height,rgb}
}
let templateCache=null
async function templateImages(local){
  if(templateCache)return templateCache
  templateCache=(async()=>{
    check(local?.template,'The built-in fitting template is missing.')
    const image=decodePng(await local.template())
    const W=image.width,H=Math.floor(image.height*0.95),half=Math.floor(W/2)
    const rgb=Buffer.alloc(W*H*3)
    for(let y=0;y<H;y++)for(let x=0;x<W;x++){
      const si=(y*image.width+x)*image.channels,di=(y*W+x)*3
      const r=image.data[si],g=image.data[si+(image.channels>1?1:0)],b=image.data[si+(image.channels>2?2:0)]
      const mx=Math.max(r,g,b),mn=Math.min(r,g,b),avg=(r+g+b)/3
      if(mx-mn<18&&avg>80&&avg<220){rgb[di]=142;rgb[di+1]=142;rgb[di+2]=148}
      else{rgb[di]=r;rgb[di+1]=g;rgb[di+2]=b}
    }
    const sheet={width:W,height:H,rgb}
    const front=cropRgb(sheet,0,0,half,H),side=cropRgb(sheet,half,0,W,H),back=mirrorRgb(front)
    const hf=cropRgb(front,Math.round(front.width*.41),Math.round(front.height*.04),Math.round(front.width*.59),Math.round(front.height*.28))
    const hs=cropRgb(side,Math.round(side.width*.40),Math.round(side.height*.04),Math.round(side.width*.60),Math.round(side.height*.28))
    return {front:encodePng(front.width,front.height,front.rgb),side:encodePng(side.width,side.height,side.rgb),
      back:encodePng(back.width,back.height,back.rgb),headFront:encodePng(hf.width,hf.height,hf.rgb),
      headSide:encodePng(hs.width,hs.height,hs.rgb)}
  })()
  try{return await templateCache}catch(error){templateCache=null;throw error}
}
async function masterHead(master,local){
  try{
    const match=/^data:image\/(png|jpeg|webp);base64,(.+)$/is.exec(master??'')
    if(!match)return null
    const input=join(tmpdir(),'humanoit-wizard-'+randomUUID()+'.'+match[1])
    const output=input+'.out.png',python=local?.python||process.env.HUMANOIT_PYTHON||'python3'
    await writeFile(input,Buffer.from(match[2],'base64'))
    try{
      await execFileAsync(python,['-c',
        "import sys\nfrom PIL import Image\nim=Image.open(sys.argv[1]).convert('RGB')\nw,h=im.size\nbox=(int(.36*w),int(.11*h),int(.64*w),int(.36*h))\nim.crop(box).save(sys.argv[2],'PNG')",
        input,output],{timeout:15000})
      return 'data:image/png;base64,'+(await readFile(output)).toString('base64')
    }finally{await rm(input,{force:true});await rm(output,{force:true})}
  }catch{return null}
}
function localImageSize(aspect){
  return {'9:16':[832,1216],'16:9':[1216,832],'1:1':[1024,1024],'3:4':[896,1152],
    '4:3':[1152,896],'2:3':[832,1216],'3:2':[1216,832]}[aspect]||[1024,1024]
}
function previewLocalPrompt(job,side,brief){
  const extra=(brief?', '+brief:'').replace(/\s+/g,' ').slice(0,280)
  const base='plain seamless middle gray studio background, even diffuse studio lighting, sharp focus, realistic photograph'
  if(job==='face')return (side?'strict 90 degree side profile facing left, nose pointing to screen left, ':'straight front view facing the camera, ')+
    'completely bald shaved head, hairless smooth scalp, neutral relaxed expression, ears visible, head and neck close-up portrait, '+base+extra
  if(job==='hair')return (side?'strict 90 degree side profile facing left, nose pointing to screen left, ':'straight front view facing the camera, ')+
    'full styled hairstyle matching the reference, head and shoulders close-up portrait, hair clearly visible with margin, '+base+extra
  const back=job.endsWith('-back'),dressed=job.startsWith('dressed')
  const view=side?'strict 90 degree side profile facing left, nose pointing to screen left, standing in T-pose with arms straight out horizontally':
    back?'full body back view seen directly from behind, back of the bald head and back of the body visible, no face visible, standing in T-pose with arms stretched straight out horizontally to the sides':
    'full body straight front view facing the camera, standing in T-pose with arms stretched straight out horizontally to the sides'
  const wear=dressed?'wearing the complete outfit, shoes, accessories and hairstyle from the brief':
    'completely bald shaved head, bare feet, wearing an opaque fitted solid dark gray long-sleeve crop top and fitted short shorts'
  return 'single character, '+view+', full body from head to toe, '+wear+', '+base+extra
}
async function localSdCall(fetcher,base,path,payload,signal){
  let response
  try{
    response=await fetcher(base+path,{method:'POST',signal,redirect:'error',
      headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)})
  }catch(error){
    if(error?.name==='AbortError')throw error
    throw new WizardError('No usable reply from the local image server.')
  }
  if(!response.ok){
    const text=await response.text().catch(()=> '')
    throw new WizardError('Local image server failed (HTTP '+response.status+').'+(text? ' '+text.slice(0,120):''))
  }
  const data=await response.json().catch(()=>null)
  const image=data?.images?.[0]
  check(typeof image==='string'&&image.length>100,'Local image server returned no image.')
  return image.startsWith('data:')?image:'data:image/png;base64,'+image
}
async function localGenerateImage(input,pictures,local,fetcher,signal){
  const settings=local?.settings?.()||{}
  const base=String(local?.endpoint||settings.aiImageEndpoint||'http://127.0.0.1:8080/v1').replace(/\/+$/,'').replace(/\/v1$/,'')
  const job=input.job|| (input.aspectRatio==='9:16'?'master':'body-front')
  const [width,height]=localImageSize(input.aspectRatio)
  if(job==='master'){
    const brief=(input.brief||'').trim()||(/Original brief:\s*(.+)/.exec(input.prompt)?.[1]||'').trim()||'standing adult character'
    const prompt='full body front view photograph of '+brief+', one standing person facing the camera, entire figure from head to shoes, centered, plain seamless light gray studio background, soft even studio lighting, sharp focus, realistic skin, natural proportions'
    const init=pictures[0]
    const payload={prompt,negative_prompt:LOCAL_NEG,width,height,steps:28,cfg_scale:6,seed:4242,sampler_name:'euler_a'}
    if(init)return localSdCall(fetcher,base,'/sdapi/v1/img2img',{...payload,
      init_images:['data:'+init.mimeType+';base64,'+init.data],denoising_strength:0.5},signal)
    return localSdCall(fetcher,base,'/sdapi/v1/txt2img',payload,signal)
  }
  const master=pictures[0]
  check(master,'A master reference is required for local preview views.')
  const masterUrl='data:'+master.mimeType+';base64,'+master.data
  const brief=(input.brief||'').trim()
  const template=await templateImages(local)
  const head=job==='face'||job==='hair'
  const back=job.endsWith('-back')
  const negative=head?LOCAL_NEG+', '+HEAD_NEG:LOCAL_NEG+', '+POSE_NEG
  const size=head?[768,1024]:[832,1024]
  const render=(prompt,init,denoise,seed)=>localSdCall(fetcher,base,'/sdapi/v1/img2img',{
    init_images:[init],prompt,negative_prompt:negative,width:size[0],height:size[1],
    steps:28,cfg_scale:6,denoising_strength:denoise,seed,sampler_name:'euler_a'},signal)
  const syn=(prompt,seed)=>localSdCall(fetcher,base,'/sdapi/v1/txt2img',{
    prompt,negative_prompt:negative,width:size[0],height:size[1],
    steps:28,cfg_scale:6,seed,sampler_name:'euler_a'},signal)
  let frontInit=template.front
  if(head)frontInit=(await masterHead(masterUrl,local))||template.headFront
  else if(back)frontInit=template.back
  const front=await render(previewLocalPrompt(job,false,brief),frontInit,
    head?(job==='face'?0.55:0.6):back?0.70:0.64,4243)
  const side=head?await syn(previewLocalPrompt(job,true,brief),4245+job.length):
    await render(previewLocalPrompt(job,true,brief),template.side,back?0.54:0.52,4244+job.length)
  return local?.stitch?local.stitch(front,side):stitchPair(front,side)
}
function check(valid,message){
  if(!valid)throw new WizardError(message)
}

function picture(value,scan=false){
  const problem='Choose a valid PNG or JPEG'+(scan?' under 12 MiB.':' or WebP.')
  const prefix=typeof value==='string'&&/^data:(image\/(png|jpeg|webp));base64,/.exec(value)
  check(prefix&&(!scan||prefix[2]!=='webp'),problem)
  const data=value.slice(prefix[0].length),bytes=Buffer.from(data,'base64')
  check(data===bytes.toString('base64')&&bytes.length>=12&&(!scan||bytes.length<=12*1024*1024),problem)
  const type=prefix[2]
  check(type==='png'?bytes.subarray(0,8).toString('hex')==='89504e470d0a1a0a':
    type==='jpeg'?bytes.subarray(0,3).toString('hex')==='ffd8ff':
    bytes.toString('latin1',0,4)==='RIFF'&&bytes.toString('latin1',8,12)==='WEBP',problem)
  return {mimeType:prefix[1],data}
}

// Request-level codes from developers.tripo3d.ai/en/docs/error-handling.md.
// Tripo documents no separate code for missing plan or model access.
const badKey='Tripo did not accept your API key. Check it in Settings → Tripo.'
const tripoCodes=new Map([
  [2,badKey],[1002,badKey],
  [2000,'Tripo is already running the maximum number of jobs for your account. Wait for one to finish and try again.'],
  [2008,'Tripo rejected these images under its content policy. Use different images.'],
  [2010,'Your Tripo account has insufficient credits. Top up your balance and try again.'],
  [2015,'Tripo no longer supports this model version. Update Humanoit or change the configured model.']
])
// These statuses mean no task was created. Anything else may be billed.
const refusals=[400,401,402,403,422,429]

async function read(response,provider,limit){
  const chunks=[]
  let size=0
  for await(const chunk of response.body){
    size+=chunk.length
    check(size<=limit,provider+' response is too large.')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

// The status alone decides the refusal. The body only selects a fixed message.
async function tripoRefusal(response){
  const {status}=response
  let code
  try{code=JSON.parse(await read(response,'Tripo',64e3)).code}catch{}
  const error=new WizardError(tripoCodes.get(code)||(status===401?badKey:
    status===429?'Tripo quota reached. Check billing and rate limits.':
    'Tripo refused the request (HTTP '+status+'). Check your API key, credits, and plan or model access.'))
  error.refused=true
  return error
}

// Never forward provider errors, signed URLs or raw transport errors. They may
// echo submitted images, local paths or credentials.
async function request(fetcher,provider,url,init,limit,binary=false){
  try{
    const response=await fetcher(url,{...init,redirect:'error'})
    const status=response.status
    if(binary)check(response.ok,'Tripo completed the scan but its download failed (HTTP '+status+'). Resume the saved job for a fresh download link.')
    if(provider==='Tripo'&&refusals.includes(status))throw await tripoRefusal(response)
    check(status!==429,provider+' quota reached. Check billing and rate limits.')
    check(![401,403].includes(status),'Check your '+provider+' key and provider access.')
    check(response.ok,provider+' request failed (HTTP '+status+'). Check the job before retrying.')
    const bytes=await read(response,provider,limit)
    if(binary)return bytes
    const data=JSON.parse(bytes)
    check(data&&!data.code,provider+' rejected the request. Check the job before retrying.')
    return data.data??data
  }catch(e){
    if(e instanceof WizardError)throw e
    throw new WizardError('No usable reply from '+provider+'. Check the previous job before trying again.')
  }
}

export function createWizardService(env,dir,fetcher=fetch,local=null){
  const localFlag=String(env.HUMANOIT_WIZARD_LOCAL??process.env.HUMANOIT_WIZARD_LOCAL??'').toLowerCase()
  const localImage=!!local&&(localFlag==='1'||localFlag==='all'||localFlag.includes('image'))
  const localMesh=!!local&&(localFlag==='1'||localFlag==='all'||localFlag.includes('mesh'))
  const localTasks=new Map()
  // Reserve before the first upload. An interrupted job may already be paid.
  // Keep only a request digest and (for scans) the task ID needed to resume.
  async function once(input,signal,run){
    const {requestId}=input
    check(typeof requestId==='string'&&/^[a-f\d]{8}(-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(requestId),'Invalid operation ID.')
    const digest=createHash('sha256').update(JSON.stringify(input)).digest('hex')
    const path=join(dir,requestId.toLowerCase()+'.json')
    signal.throwIfAborted()
    await mkdir(dir,{recursive:true,mode:0o700})
    try{await writeFile(path,JSON.stringify({digest}),{flag:'wx',mode:0o600})}
    catch(e){
      if(e.code!=='EEXIST')throw e
      const previous=JSON.parse(await readFile(path,'utf8'))
      check(previous.digest===digest,'Operation ID already used for a different request.')
      check(taskId(previous.task),'Already submitted. Check the previous job before trying again.')
      return {task:previous.task}
    }
    // A failed file upload precedes the billable task, and a refused request
    // never creates one. Only these cases are safe to retry when an operation
    // ID is derived from unchanged inputs.
    let submitted=false,result
    try{result=await run(()=>{signal.throwIfAborted();submitted=true})}
    catch(error){
      if(!submitted||error.refused)await rm(path)
      throw error
    }
    if(result.task){
      await writeFile(path+'.tmp',JSON.stringify({digest,task:result.task}),{mode:0o600})
      await rename(path+'.tmp',path)
    }
    return result
  }
  async function generate(input,signal){
    const {images,prompt,aspectRatio,imageSize='2K'}=input
    check(typeof prompt==='string'&&prompt.trim()&&prompt.length<=16000,'Provide a prompt up to 16,000 characters.')
    check(['9:16','16:9','1:1','3:4','4:3','2:3','3:2'].includes(aspectRatio)&&['1K','2K','4K'].includes(imageSize),'Unsupported image dimensions.')
    check(Array.isArray(images)&&images.length>=1&&images.length<=14,'Choose between 1 and 14 references.')
    if(localImage){
      const pictures=images.map(image=>picture(image))
      return once(input,signal,async submit=>{
        submit()
        try{
          if(local.load)await local.load()
          const image=await localGenerateImage(input,pictures,local,fetcher,signal)
          return {image}
        }finally{if(local.touch)local.touch()}
      })
    }
    check(env.integrations?.geminiEnabled!==false,'Enable Nano Banana in Settings.')
    const key=env.GEMINI_API_KEY
    check(key,'Add your Gemini key in Settings → Nano Banana.')
    const parts=images.map(image=>({inlineData:picture(image)}))
    parts.push({text:prompt})
    return once(input,signal,async submit=>{
      submit()
      const result=await request(fetcher,'Gemini',gemini,{
        method:'POST',signal,headers:{'Content-Type':'application/json','x-goog-api-key':key},
        body:JSON.stringify({contents:[{role:'user',parts}],
          generationConfig:{responseModalities:['TEXT','IMAGE'],imageConfig:{aspectRatio,imageSize}}})
      },64e6)
      const pic=result.candidates?.[0]?.content?.parts?.find(p=>p?.inlineData&&!p.thought)?.inlineData
      check(pic&&typeof pic.data==='string','Nano Banana returned no image. Review the references and prompt.')
      const image='data:'+pic.mimeType+';base64,'+pic.data
      picture(image)
      return {image}
    })
  }
  function authorize(multi){
    const flags=env.integrations
    check(flags?.tripoEnabled!==false,'Enable Tripo in Settings.')
    if(multi!==undefined)check((multi?flags?.tripoMulti:flags?.tripoSingle)!==false,
      'Enable '+(multi?'multi-view':'single-image')+' jobs in Settings → Tripo.')
    const key=env.TRIPO_API_KEY
    check(key,'Add your Tripo key in Settings → Tripo.')
    return {Authorization:'Bearer '+key}
  }
  async function scan(input,signal){
    const {requestId,images,nodeId}=input
    check(nodeId===undefined||nodeId==='head'||nodeId==='body','Choose a head or body scan.')
    check(images?.front&&Object.keys(images).every(k=>['front','left','back','right'].includes(k)),'Include a front view and optional side and back views.')
    const views=Object.entries(images)
    check(new Set(Object.values(images)).size===views.length,'Use a different image for each view.')
    const multi=views.length>1
    const files=views.map(([view,image])=>({view,...picture(image,true)}))
    if(nodeId==='head')check(views.length===2&&images.left,'Head scans need the approved front and side views.')
    if(localMesh){
      return once({requestId,images},signal,async submit=>{
        submit()
        const task=randomUUID(),entry={status:'running',progress:8}
        localTasks.set(task,entry)
        Promise.resolve().then(()=>local.mesh(images.front)).then(mesh=>{
          const match=/^data:model\/gltf-binary;base64,(.+)$/i.exec(mesh??'')
          check(match,'The local 3D model returned no mesh.')
          const bytes=Buffer.from(match[1],'base64')
          check(bytes.length>=20&&bytes.toString('latin1',0,4)==='glTF'&&bytes.readUInt32LE(4)===2&&bytes.readUInt32LE(8)===bytes.length,
            'The local 3D model returned an invalid GLB.')
          entry.progress=100;entry.buffer=bytes;entry.status='done'
        }).catch(error=>{entry.error=String(error?.message||error);entry.status='failed'})
        return {task}
      })
    }
    const headers=authorize(multi)
    // The operation ID already includes the node. Keep the exact original
    // receipt digest when an older browser resumes a paid standard scan.
    return once({requestId,images},signal,async submit=>{
      const tokens=await Promise.all(files.map(async({view,mimeType,data})=>{
        const body=new FormData()
        body.append('file',new Blob([Buffer.from(data,'base64')],{type:mimeType}),view+'.'+mimeType.slice(6))
        const uploaded=await request(fetcher,'Tripo',tripo+'/files',{method:'POST',headers,body,signal},1e6)
        check(taskId(uploaded.file_token),'Missing Tripo upload token.')
        return {[view]:uploaded.file_token}
      }))
      check(authorize(multi).Authorization===headers.Authorization,'Tripo settings changed during upload.')
      const geometry=nodeId==='head'?{geometry_quality:'detailed',face_limit:5000000,export_uv:false}:
        {geometry_quality:'standard',face_limit:100000}
      const body={model:env.FORMA_TRIPO_MODEL||'v3.5-20261108',...geometry,texture:false,pbr:false,
        ...(multi?{inputs:tokens}:{input:tokens[0].front})}
      const url=tripo+'/generation/'+(multi?'multiview':'image')+'-to-model'
      // Once sent, a disconnect cannot cancel billing. Finish reading the
      // task ID for later recovery, even if the browser stopped polling.
      submit()
      const result=await request(fetcher,'Tripo',url,{method:'POST',signal:AbortSignal.timeout(90000),headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify(body)},1e6)
      check(taskId(result.task_id),'Missing Tripo task ID. Check the job before trying again.')
      return {task:result.task_id}
    })
  }
  async function poll({task},signal){
    if(localMesh&&localTasks.has(task)){
      const entry=localTasks.get(task)
      if(entry.status==='done')return entry.buffer
      if(entry.status==='failed')throw new WizardError('Local 3D scan failed: '+String(entry.error||'').slice(0,160))
      return {progress:entry.progress}
    }
    if(localMesh&&/^[a-f\d]{8}(-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(task))
      throw new WizardError('The local 3D scan task is no longer in memory. Check the saved job before retrying.')
    check(taskId(task),'Invalid Tripo task.')
    const data=await request(fetcher,'Tripo',tripo+'/tasks/'+task,{headers:authorize(),signal},1e6)
    if(data.status!=='success'){
      if(['failed','cancelled','canceled','expired','banned'].includes(data.status))
        throw new WizardError('Tripo task '+data.status+'. The receipt is saved. Check the existing task before starting another.')
      check(['queued','running','pending','processing','waiting','submitted'].includes(data.status),'Tripo returned an unknown task status. Resume this saved task.')
      return {progress:Number.isFinite(data.progress)?Math.max(0,Math.min(100,data.progress)):0}
    }
    const path=data.output?.model_url
    check(URL.canParse(path),'Missing Tripo model URL.')
    const url=new URL(path)
    // H3.5 returns a signed .com CDN URL even when the API is on .ai.
    // Download the exact provider link without forwarding the API key.
    const trusted=url.hostname==='openapi-dl.data.tripo3d.com'||url.hostname.endsWith('.tripo3d.ai')
    check(url.protocol==='https:'&&!url.username&&!url.password&&!url.port&&trusted,
      'Invalid Tripo download host. The scan finished and the task is saved. Resume the download after updating Humanoit.')
    // Detailed heads can exceed the former 96 MB cap. Match the Projects GLB limit.
    const bytes=await request(fetcher,'Tripo',url.href,{signal},256e6,true)
    check(bytes.length>=20&&bytes.toString('latin1',0,4)==='glTF'&&bytes.readUInt32LE(4)===2&&bytes.readUInt32LE(8)===bytes.length,
      'Expected a complete GLB from Tripo.')
    return bytes
  }
  return {generate,scan,poll,status:()=>({localImage,localMesh})}
}

export function wizardMiddleware(service){
  return async(req,res)=>{
    res.setHeader('Cache-Control','no-store')
    res.setHeader('Content-Type','application/json')
    function fail(status,error){res.statusCode=status;res.end(JSON.stringify({error}))}
    const {host,origin}=req.headers
    if(!/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(host)||
      !['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)||
      origin!==(req.socket.encrypted?'https://':'http://')+host||req.headers['x-humanoit']!=='wizard')
      return fail(403,'Local editor access only.')
    const route=req.url.slice(1)
    if(req.method!=='POST'||!Object.hasOwn(requests,route)||!/^application\/json(?:;|$)/i.test(req.headers['content-type']))
      return fail(400,'Unknown wizard request.')
    const abort=new AbortController()
    res.once('close',()=>{if(!res.writableEnded)abort.abort()})
    try{
      const chunks=[]
      let size=0
      for await(const chunk of req){
        size+=chunk.length
        if(size>requests[route])return fail(413,'Request too large. Use smaller images or fewer references.')
        chunks.push(chunk)
      }
      let input
      try{input=JSON.parse(Buffer.concat(chunks))}catch{return fail(400,'Invalid wizard request.')}
      check(input&&typeof input==='object'&&!Array.isArray(input),'Invalid wizard request.')
      const signal=AbortSignal.any([abort.signal,AbortSignal.timeout(180000)])
      const result=await service[route](input,signal)
      if(Buffer.isBuffer(result)){
        res.setHeader('Content-Type','model/gltf-binary')
        return res.end(result)
      }
      res.end(JSON.stringify(result))
    }catch(e){
      if(res.destroyed)return
      if(e instanceof WizardError)return fail(400,e.message)
      fail(500,'Cannot complete this request. Check the job and local settings before trying again.')
    }
  }
}

function setup(server){
  const dir=join(homedir(),'Humanoit','PrivateAssets','Wizard','jobs')
  const store=keyStore()
  const local={settings:()=>store.read(),load:()=>localAi.load('image'),touch:()=>localAi.touch('image'),
    mesh:image=>localAi.mesh(image),stitch:stitchPair,
    template:()=>readFile(new URL('../public/wizard/fitting-template.png',import.meta.url))}
  server.middlewares.use('/api/humanoit/wizard',wizardMiddleware(createWizardService(providerConfig(server),dir,fetch,local)))
}
export const wizardService={name:'humanoit-wizard',configureServer:setup,configurePreviewServer:setup}

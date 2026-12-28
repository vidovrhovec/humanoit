// Generated character library: synthetic body and head meshes are clipped at
// the neck, composed into one GLB, listed, served and cleaned up without any
// GPU, Python or TRELLIS run.
import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync,writeFileSync,existsSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {EventEmitter} from 'node:events'
import {Readable} from 'node:stream'
import {composeGlb,parseGlb,readModel,writeGlb,bbox} from '../../services/glb-mesh.mjs'
import {createCharacters,charactersMiddleware} from '../../services/characters.mjs'

// A lathed tube with per-height elliptical radii; enough of a figure for the
// neck finder (narrow neck, wider skull above, shoulders below).
function lathe(levels,segments=16){
  const positions=[],normals=[],uvs=[],indices=[]
  levels.forEach(([y,rx,rz],row)=>{
    for(let s=0;s<segments;s++){
      const a=s/segments*Math.PI*2
      const x=Math.sin(a)*rx,z=Math.cos(a)*rz
      positions.push(x,y,z)
      const len=Math.hypot(x,y?0:0,z)||1
      normals.push(x/(rx||1),0,z/(rz||1))
      uvs.push(s/segments,row/(levels.length-1))
    }
  })
  for(let row=0;row<levels.length-1;row++)for(let s=0;s<segments;s++){
    const a=row*segments+s,b=row*segments+(s+1)%segments,c=(row+1)*segments+s,d=(row+1)*segments+(s+1)%segments
    indices.push(a,c,b,b,c,d)
  }
  return {positions:Float32Array.from(positions),normals:Float32Array.from(normals),
    uvs:Float32Array.from(uvs),indices:Uint32Array.from(indices),
    surface:{baseColor:{mimeType:'image/png',data:Buffer.from([1,2,3,4])},
      metallicRoughness:{mimeType:'image/webp',data:Buffer.from([5,6,7,8])}}}
}
const BODY=lathe([[-0.5,0.15,0.10],[0.0,0.18,0.12],[0.33,0.22,0.12],[0.365,0.06,0.07],
  [0.39,0.04,0.05],[0.41,0.05,0.06],[0.44,0.05,0.06],[0.48,0.03,0.04],[0.5,0.002,0.002]])
const HEAD=lathe([[-0.5,0.55,0.45],[-0.42,0.42,0.40],[-0.32,0.38,0.38],[-0.24,0.34,0.35],
  [-0.16,0.33,0.34],[0.0,0.42,0.40],[0.2,0.62,0.55],[0.35,0.64,0.56],[0.45,0.45,0.42],[0.5,0.01,0.01]])

test('compose clips both necks and sheathes the body cut with the head collar',()=>{
  const out=composeGlb(writeGlb([BODY]),writeGlb([HEAD]))
  const gltf=parseGlb(out.buffer).json
  assert.equal(gltf.meshes[0].primitives.length,2,'one primitive for the body, one for the head')
  assert.equal(gltf.images.length,4,'both surfaces keep their colour and roughness textures')
  assert.ok(gltf.extensionsUsed.includes('EXT_texture_webp'))
  const prims=readModel(out.buffer)
  const body=bbox(prims[0].positions),head=bbox(prims[1].positions)
  assert.ok(body.max[1]<=out.info.bodyNeck.y+0.02,'body stops at the neck cut')
  assert.ok(head.min[1]<out.info.bodyNeck.y,'head neck tucks below the body cut')
  assert.ok(head.max[1]<=out.info.bodyNeck.topY+0.01,'crown never rises above the original body top')
  assert.ok(out.info.scale>0.05&&out.info.scale<0.5,'head is scaled down to the body skull')
  assert.ok(out.info.flareX>=1&&out.info.flareZ>=1,'neck collar only grows to cover the cut')
  assert.ok(out.info.flared>=0,'neck stub flare count is reported')
})

test('compose rejects incompatible head and body scales',()=>{
  assert.throws(()=>composeGlb(writeGlb([HEAD]),writeGlb([BODY])),/incompatible|neck|skull/i)
})

function fakeResponse(body){
  return {ok:true,status:200,json:async()=>body}
}
function fakeReq(payload,url='/compose'){
  const req=Readable.from([Buffer.from(JSON.stringify(payload))])
  req.method='POST';req.url=url
  return req
}
function fakeRes(){
  const res={statusCode:200,headers:{},body:null,
    setHeader(k,v){res.headers[k.toLowerCase()]=v},
    end(data){res.body=data}}
  return res
}

test('library lists, composes, serves files and removes characters',async()=>{
  const root=mkdtempSync(join(tmpdir(),'humanoit-characters-'))
  try{
    for(const id of ['woman','man']){
      const dir=join(root,id);mkdirSync(dir)
      writeFileSync(join(dir,'body.glb'),writeGlb([BODY]))
      writeFileSync(join(dir,'head.glb'),writeGlb([HEAD]))
      writeFileSync(join(dir,'figure.glb'),writeGlb([BODY,HEAD]))
      writeFileSync(join(dir,'head-320.webp'),Buffer.from('headthumb'))
      writeFileSync(join(dir,'body-360.webp'),Buffer.from('bodythumb'))
      writeFileSync(join(dir,'meta.json'),JSON.stringify({id,name:id==='woman'?'Mira':'Kai',kind:id,created:id==='woman'?2:1,
        files:{figure:'figure.glb',head:'head.glb',body:'body.glb',headThumb:'head-320.webp',bodyThumb:'body-360.webp'}}))
    }
    const service=createCharacters({root,spawner:()=>{throw Error('unused')}})
    const listed=service.list()
    assert.deepEqual(listed.items.map(x=>x.id),['woman','man'])
    assert.equal(listed.faces.length,2)
    assert.match(listed.faces[0].thumb,/^data:image\/webp;base64,/)
    const composed=service.compose('woman','man')
    assert.match(composed.glb,/^data:model\/gltf-binary;base64,/)
    assert.ok(composed.bytes>1000)
    assert.ok(existsSync(join(root,'_composed','man--woman.glb')))
    assert.equal(service.readComposed('man--woman.glb').length,composed.bytes)
    const file=service.file({id:'woman',part:'head'})
    assert.match(file.glb,/^data:model\/gltf-binary;base64,/)
    assert.ok(service.isValidGlb(Buffer.from(file.glb.split(',')[1],'base64')))
    assert.throws(()=>service.compose('woman','../etc'),/Invalid character ID/)
    assert.throws(()=>service.file({id:'nobody',part:'head'}),/not found/i)
    service.remove('man')
    assert.deepEqual(service.list().items.map(x=>x.id),['woman'])
  }finally{rmSync(root,{recursive:true,force:true})}
})

test('generation spawns the pipeline once, tracks the job and cleans up',async()=>{
  const root=mkdtempSync(join(tmpdir(),'humanoit-characters-job-'))
  try{
    let calls=0,closedDone
    const done=new Promise(resolve=>{closedDone=resolve})
    const spawner=(command,args,options)=>{
      calls++
      assert.match(command,/python3/)
      assert.match(args[0],/scripts\/ai\/generate-character\.py$/)
      assert.deepEqual(args.slice(1,4),['--kind','child','--name'])
      assert.ok(['Lumi','Child'].includes(args[4]))
      const child=new EventEmitter();child.stdout=new EventEmitter();child.stderr=new EventEmitter()
      child.kill=()=>{}
      setTimeout(()=>{
        const dir=join(root,'child');mkdirSync(dir,{recursive:true})
        writeFileSync(join(dir,'figure.glb'),writeGlb([BODY,HEAD]))
        writeFileSync(join(dir,'meta.json'),JSON.stringify({id:'child',name:'Lumi',kind:'child',files:{}}))
        child.stdout.emit('data','head portrait ready\n')
        child.emit('close',0)
        closedDone()
      },5)
      return child
    }
    let cleaned=0
    const service=createCharacters({root,spawner,onDone:()=>{cleaned++;done}})
    const started=service.generate({kind:'child',name:'Lumi',seed:11})
    assert.equal(started.job.id,'child')
    assert.throws(()=>service.generate({kind:'child'}),/still generating/)
    await done
    assert.equal(cleaned,1,'image server is released after the job')
    assert.equal(service.status().job.phase,'done')
    assert.equal(service.status().job.item.name,'Lumi')
    assert.equal(service.list().items[0].id,'child')
    assert.equal(service.generate({kind:'child'}).job.id,'child-2','a duplicate kind gets a fresh id')
    assert.throws(()=>service.generate({kind:'robot'}),/woman, man or child/)
    assert.equal(calls,2)
  }finally{rmSync(root,{recursive:true,force:true})}
})

test('middleware answers list, compose and errors as JSON',async()=>{
  const root=mkdtempSync(join(tmpdir(),'humanoit-characters-http-'))
  try{
    const dir=join(root,'woman');mkdirSync(dir)
    writeFileSync(join(dir,'body.glb'),writeGlb([BODY]))
    writeFileSync(join(dir,'head.glb'),writeGlb([HEAD]))
    writeFileSync(join(dir,'meta.json'),JSON.stringify({id:'woman',name:'Mira',kind:'woman',files:{}}))
    const handler=charactersMiddleware(createCharacters({root,spawner:()=>{throw Error('unused')}}))
    const listRes=fakeRes()
    const listReq=new EventEmitter();listReq.method='GET';listReq.url='/'
    await handler(listReq,listRes)
    assert.equal(JSON.parse(listRes.body).items[0].name,'Mira')

    const composeRes=fakeRes()
    await handler(fakeReq({head:'woman',body:'woman'},'/compose'),composeRes)
    assert.match(JSON.parse(composeRes.body).glb,/^data:model\/gltf-binary/)

    const badRes=fakeRes()
    await handler(fakeReq({head:'woman'},'/compose'),badRes)
    assert.equal(badRes.statusCode,400)
    assert.match(JSON.parse(badRes.body).error,/head and a body/)
  }finally{rmSync(root,{recursive:true,force:true})}
})

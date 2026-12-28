// Read, slice and compose binary glTF character meshes without dependencies.
// Generated characters arrive as two separate assets, like the editor's own
// Creator head and body: a body mesh (cut at the neck) and a head mesh up to
// the neck. This module finds the neck cross-section on each and returns one
// GLB whose mesh has two primitives (body, head), each with its own textures.
const MAGIC=0x46546c67, CHUNK_JSON=0x4e4f534a, CHUNK_BIN=0x004e4942

export function parseGlb(buffer){
  const data=Buffer.isBuffer(buffer)?buffer:Buffer.from(buffer)
  if(data.length<20||data.readUInt32LE(0)!==MAGIC)throw Error('Not a binary glTF file.')
  if(data.readUInt32LE(4)!==2)throw Error('Expected glTF 2.0.')
  let offset=12,json=null,bin=null
  while(offset+8<=data.length){
    const length=data.readUInt32LE(offset),type=data.readUInt32LE(offset+4)
    const chunk=data.subarray(offset+8,offset+8+length)
    if(type===CHUNK_JSON)json=JSON.parse(chunk.toString('utf8'))
    else if(type===CHUNK_BIN)bin=chunk
    offset+=8+length
  }
  if(!json||!bin)throw Error('GLB is missing its JSON or binary chunk.')
  return {json,bin}
}

const COMPONENTS={SCALAR:1,VEC2:2,VEC3:3,VEC4:4}
const TYPED={5120:Int8Array,5121:Uint8Array,5122:Int16Array,5123:Uint16Array,5125:Uint32Array,5126:Float32Array}
function accessor(json,bin,index){
  const a=json.accessors?.[index]
  if(!a)throw Error('Missing GLB accessor.')
  const view=json.bufferViews?.[a.bufferView]
  if(!view)throw Error('Accessor has no buffer view.')
  const Ctor=TYPED[a.componentType]
  const size=COMPONENTS[a.type]
  if(!Ctor||!size)throw Error('Unsupported accessor type.')
  const start=(view.byteOffset??0)+(a.byteOffset??0)
  const stride=view.byteStride&&view.byteStride!==Ctor.BYTES_PER_ELEMENT*size?view.byteStride:Ctor.BYTES_PER_ELEMENT*size
  if(stride===Ctor.BYTES_PER_ELEMENT*size){
    const copy=bin.subarray(start,start+a.count*size*Ctor.BYTES_PER_ELEMENT)
    return new Ctor(copy.buffer,copy.byteOffset,a.count*size)
  }
  const out=new Ctor(a.count*size)
  for(let i=0;i<a.count;i++)out.set(new Ctor(bin.buffer,bin.byteOffset+start+i*stride,size),i*size)
  return out
}

function imageOf(json,index){
  const image=json.images?.[index]
  if(!image)return null
  const view=json.bufferViews?.[image.bufferView]
  if(!view)return null
  const offset=view.byteOffset??0
  return {mimeType:image.mimeType||'image/png',data:json.__bin.subarray(offset,offset+view.byteLength)}
}
function textureImage(json,texInfo){
  if(!texInfo||texInfo.index==null)return null
  const texture=json.textures?.[texInfo.index]
  if(!texture)return null
  const source=texture.extensions?.EXT_texture_webp?.source??texture.source
  if(source==null)return null
  return imageOf(json,source)
}

// Extract one surface per primitive: positions/normals/uvs/tangents/indices
// plus the decoded textures of its material.
export function readModel(buffer){
  const {json,bin}=parseGlb(buffer)
  json.__bin=bin
  const models=[]
  for(const mesh of json.meshes??[]){
    const primitives=[]
    for(const p of mesh.primitives??[]){
      if(p.mode!==undefined&&p.mode!==4)throw Error('Only triangle meshes are supported.')
      const attr=p.attributes??{}
      const positions=accessor(json,bin,attr.POSITION)
      const indices=accessor(json,bin,p.indices)
      if(!positions||!indices)throw Error('Primitive is missing positions or indices.')
      const material=json.materials?.[p.material]??{}
      const pbr=material.pbrMetallicRoughness??{}
      primitives.push({
        positions:Float32Array.from(positions),
        normals:attr.NORMAL!=null?Float32Array.from(accessor(json,bin,attr.NORMAL)):null,
        uvs:attr.TEXCOORD_0!=null?Float32Array.from(accessor(json,bin,attr.TEXCOORD_0)):null,
        tangents:attr.TANGENT!=null?Float32Array.from(accessor(json,bin,attr.TANGENT)):null,
        indices:Uint32Array.from(indices),
        surface:{
          baseColor:textureImage(json,pbr.baseColorTexture),
          metallicRoughness:textureImage(json,pbr.metallicRoughnessTexture),
          normal:textureImage(json,material.normalTexture),
          metallicFactor:pbr.metallicFactor??1,
          roughnessFactor:pbr.roughnessFactor??1,
        },
      })
    }
    if(primitives.length)models.push(primitives)
  }
  if(!models.length)throw Error('GLB contains no triangle mesh.')
  return models[0]
}

export function bbox(positions){
  const box=[Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity]
  for(let i=0;i<positions.length;i+=3){
    for(let d=0;d<3;d++){
      const v=positions[i+d]
      if(v<box[d])box[d]=v
      if(v>box[d+3])box[d+3]=v
    }
  }
  return {min:box.slice(0,3),max:box.slice(3)}
}

// Keep triangles whose centroid passes the test. Vertices are compacted and
// the index buffer becomes a fresh contiguous range.
export function slicePrimitive(primitive,keep){
  const {positions,normals,uvs,tangents,indices}=primitive
  let count=0,tris=0
  const ids=new Int32Array(positions.length/3).fill(-1)
  for(let i=0;i<indices.length;i+=3){
    const a=indices[i],b=indices[i+1],c=indices[i+2]
    const cy=(positions[a*3+1]+positions[b*3+1]+positions[c*3+1])/3
    const cx=(positions[a*3]+positions[b*3]+positions[c*3])/3
    const cz=(positions[a*3+2]+positions[b*3+2]+positions[c*3+2])/3
    if(!keep(cx,cy,cz))continue
    tris++
    for(const v of [a,b,c])if(ids[v]<0)ids[v]=count++
  }
  const pos=new Float32Array(count*3),nor=normals?new Float32Array(count*3):null
  const uv=uvs?new Float32Array(count*2):null,tan=tangents?new Float32Array(count*4):null
  for(let v=0;v<ids.length;v++){
    const to=ids[v]
    if(to<0)continue
    pos.set(positions.subarray(v*3,v*3+3),to*3)
    if(nor&&normals)nor.set(normals.subarray(v*3,v*3+3),to*3)
    if(uv&&uvs)uv.set(uvs.subarray(v*2,v*2+2),to*2)
    if(tan&&tangents)tan.set(tangents.subarray(v*4,v*4+4),to*4)
  }
  const idx=new Uint32Array(tris*3)
  let k=0
  for(let t=0;t<indices.length;t+=3){
    const a=indices[t],b=indices[t+1],c=indices[t+2]
    const cy=(positions[a*3+1]+positions[b*3+1]+positions[c*3+1])/3
    const cx=(positions[a*3]+positions[b*3]+positions[c*3])/3
    const cz=(positions[a*3+2]+positions[b*3+2]+positions[c*3+2])/3
    if(!keep(cx,cy,cz))continue
    idx[k++]=ids[a];idx[k++]=ids[b];idx[k++]=ids[c]
  }
  return {...primitive,positions:pos,normals:nor,uvs:uv,tangents:tan,indices:idx}
}

// Keep only triangles passing a per-triangle test, compacting the remaining
// vertices. Used to strip reconstruction backdrop/ground planes.
export function filterTriangles(primitive,keep){
  const {positions,normals,uvs,tangents,indices}=primitive
  const remap=new Int32Array(positions.length/3).fill(-1)
  const pos=[],nor=[],uv=[],tan=[],idx=[]
  const copy=(v)=>{
    let to=remap[v]
    if(to>=0)return to
    to=pos.length/3;remap[v]=to
    pos.push(positions[v*3],positions[v*3+1],positions[v*3+2])
    if(normals)nor.push(normals[v*3],normals[v*3+1],normals[v*3+2])
    if(uvs)uv.push(uvs[v*2],uvs[v*2+1])
    if(tangents)tan.push(tangents[v*4],tangents[v*4+1],tangents[v*4+2],tangents[v*4+3])
    return to
  }
  for(let t=0;t<indices.length;t+=3){
    const a=indices[t],b=indices[t+1],c=indices[t+2]
    if(!keep(a,b,c))continue
    idx.push(copy(a),copy(b),copy(c))
  }
  return {...primitive,positions:Float32Array.from(pos),normals:normals?Float32Array.from(nor):null,
    uvs:uvs?Float32Array.from(uv):null,tangents:tangents?Float32Array.from(tan):null,indices:Uint32Array.from(idx)}
}

// TRELLIS busts and full bodies can carry a flat card/backdrop or floor plane
// from the source image. Remove the connected sheet components and their loose
// coplanar fragments while leaving the body surface intact, so slice
// measurements and the composed figure are clean.
export function stripBackdrop(primitive){
  const {positions,indices}=primitive
  const {min,max}=bbox(positions)
  const height=max[1]-min[1]
  if(!(height>0)||!indices.length)return primitive
  const count=positions.length/3,parent=new Int32Array(count)
  for(let i=0;i<count;i++)parent[i]=i
  const find=x=>{while(parent[x]!==x){parent[x]=parent[parent[x]];x=parent[x]}return x}
  const union=(a,b)=>{a=find(a);b=find(b);if(a!==b)parent[a]=b}
  for(let t=0;t<indices.length;t+=3){union(indices[t],indices[t+1]);union(indices[t+1],indices[t+2])}
  const comps=new Map()
  for(let t=0;t<indices.length;t+=3){
    const root=find(indices[t])
    let c=comps.get(root)
    if(!c){
      c={root,minX:Infinity,maxX:-Infinity,minY:Infinity,maxY:-Infinity,minZ:Infinity,maxZ:-Infinity,tris:0}
      comps.set(root,c)
    }
    c.tris++
    for(const v of [indices[t],indices[t+1],indices[t+2]]){
      const x=positions[v*3],y=positions[v*3+1],z=positions[v*3+2]
      if(x<c.minX)c.minX=x;if(x>c.maxX)c.maxX=x
      if(y<c.minY)c.minY=y;if(y>c.maxY)c.maxY=y
      if(z<c.minZ)c.minZ=z;if(z>c.maxZ)c.maxZ=z
    }
  }
  const removed=new Set(),planesZ=[],planesY=[]
  for(const c of comps.values()){
    const spanX=c.maxX-c.minX,spanY=c.maxY-c.minY,spanZ=c.maxZ-c.minZ
    const maxAbsX=Math.max(Math.abs(c.minX),Math.abs(c.maxX))
    if(maxAbsX<=0.23*height)continue
    removed.add(c.root)
    if(spanZ<0.006*height)planesZ.push((c.minZ+c.maxZ)/2)
    if(spanY<0.006*height)planesY.push((c.minY+c.maxY)/2)
  }
  for(const c of comps.values()){
    if(removed.has(c.root))continue
    const spanY=c.maxY-c.minY,spanZ=c.maxZ-c.minZ
    const maxAbsX=Math.max(Math.abs(c.minX),Math.abs(c.maxX))
    if(maxAbsX<=0.10*height)continue
    const near=(value,planes)=>planes.some(p=>Math.abs(value-p)<=0.01*height)
    if(spanZ<0.006*height&&near((c.minZ+c.maxZ)/2,planesZ))removed.add(c.root)
    else if(spanY<0.006*height&&near((c.minY+c.maxY)/2,planesY))removed.add(c.root)
  }
  if(!removed.size)return primitive
  return filterTriangles(primitive,(a,b,c)=>!removed.has(find(a))&&!removed.has(find(b))&&!removed.has(find(c)))
}

export function transformPrimitive(primitive,{scale=1,offset=[0,0,0]}={}){
  const pos=new Float32Array(primitive.positions.length)
  for(let i=0;i<pos.length;i+=3){
    pos[i]=primitive.positions[i]*scale+offset[0]
    pos[i+1]=primitive.positions[i+1]*scale+offset[1]
    pos[i+2]=primitive.positions[i+2]*scale+offset[2]
  }
  return {...primitive,positions:pos}
}

// Cross-section of the points inside a y band.
export function sliceStats(positions,y0,y1){
  const xs=[],zs=[]
  for(let i=0;i<positions.length;i+=3){
    const y=positions[i+1]
    if(y<y0||y>y1)continue
    xs.push(positions[i]);zs.push(positions[i+2])
  }
  const count=xs.length
  if(!count)return null
  // Trim stray backdrop/floor points from the slice extremes so one leftover
  // fragment cannot inflate a neck or skull measurement.
  const trim=count>=40?Math.floor(count*0.01):0
  xs.sort((a,b)=>a-b);zs.sort((a,b)=>a-b)
  const minX=xs[trim],maxX=xs[count-1-trim],minZ=zs[trim],maxZ=zs[count-1-trim]
  return {width:maxX-minX,depth:maxZ-minZ,centerX:(minX+maxX)/2,centerZ:(minZ+maxZ)/2,count}
}

// Clip triangles against a horizontal plane (y = plane). Keeps the part above
// (keepAbove) or below the plane and interpolates vertex attributes along the
// cut so the boundary is a clean straight ring instead of ragged faces. Only
// vertices on the cut are new; unchanged vertices keep their index.
export function clipPrimitive(primitive,plane,keepAbove=true){
  const {positions,normals,uvs,tangents,indices}=primitive
  const above=i=>positions[i*3+1]>=plane
  const pos=[],nor=[],uv=[],tan=[],idx=[],remap=new Map()
  const copyVertex=(from)=>{
    if(remap.has(from))return remap.get(from)
    const i=pos.length/3
    pos.push(positions[from*3],positions[from*3+1],positions[from*3+2])
    if(normals)nor.push(normals[from*3],normals[from*3+1],normals[from*3+2])
    if(uvs)uv.push(uvs[from*2],uvs[from*2+1])
    if(tangents)tan.push(tangents[from*4],tangents[from*4+1],tangents[from*4+2],tangents[from*4+3])
    remap.set(from,i)
    return i
  }
  const cutVertex=(from,to)=>{
    const t=Math.abs(positions[to*3+1]-positions[from*3+1])>1e-12?(plane-positions[from*3+1])/(positions[to*3+1]-positions[from*3+1]):0
    const i=pos.length/3
    for(let d=0;d<3;d++)pos.push(positions[from*3+d]+(positions[to*3+d]-positions[from*3+d])*t)
    if(normals)for(let d=0;d<3;d++)nor.push(normals[from*3+d]+(normals[to*3+d]-normals[from*3+d])*t)
    if(uvs)for(let d=0;d<2;d++)uv.push(uvs[from*2+d]+(uvs[to*2+d]-uvs[from*2+d])*t)
    if(tangents)for(let d=0;d<4;d++)tan.push(tangents[from*4+d]+(tangents[to*4+d]-tangents[from*4+d])*t)
    return i
  }
  for(let t=0;t<indices.length;t+=3){
    const tri=[indices[t],indices[t+1],indices[t+2]]
    const inside=i=>above(i)===keepAbove
    const poly=[]
    for(let e=0;e<3;e++){
      const cur=tri[e],next=tri[(e+1)%3]
      const ci=inside(cur),ni=inside(next)
      if(ci)poly.push({orig:cur})
      if(ci!==ni)poly.push({cut:[cur,next]})
    }
    if(poly.length<3)continue
    const ids=poly.map(p=>p.orig!==undefined?copyVertex(p.orig):cutVertex(p.cut[0],p.cut[1]))
    for(let i=1;i<ids.length-1;i++)idx.push(ids[0],ids[i],ids[i+1])
  }
  return {...primitive,
    positions:Float32Array.from(pos),
    normals:normals?Float32Array.from(nor):null,
    uvs:uvs?Float32Array.from(uv):null,
    tangents:tangents?Float32Array.from(tan):null,
    indices:Uint32Array.from(idx)}
}

// Extents of vertices sitting on a horizontal ring (the clipped cut plane).
export function rimExtents(positions,y0,y1){
  let minX=Infinity,maxX=-Infinity,minZ=Infinity,maxZ=-Infinity,count=0
  for(let i=0;i<positions.length;i+=3){
    const y=positions[i+1]
    if(y<y0||y>y1)continue
    const x=positions[i],z=positions[i+2]
    if(x<minX)minX=x;if(x>maxX)maxX=x
    if(z<minZ)minZ=z;if(z>maxZ)maxZ=z
    count++
  }
  if(!count)return null
  return {count,minX,maxX,minZ,maxZ,width:maxX-minX,depth:maxZ-minZ,centerX:(minX+maxX)/2,centerZ:(minZ+maxZ)/2}
}

// Narrowest x-width band inside [from,to] (fractions of the mesh height from
// the bottom). Neck slices are the narrowest horizontal sections between the
// shoulders and the jaw.
export function narrowestBand(positions,from,to,bins=60,metric='width',minAspect=0,maxAspect=Infinity){
  const {min,max}=bbox(positions)
  const height=max[1]-min[1]
  const score=stats=>metric==='girth'?stats.width+stats.depth:stats.width
  let best=null
  for(let i=0;i<bins;i++){
    const a=min[1]+height*(from+(to-from)*i/bins)
    const b=min[1]+height*(from+(to-from)*(i+1)/bins)
    const stats=sliceStats(positions,a-0.002*height,b+0.002*height)
    if(!stats||stats.count<12)continue
    // Skip paper-thin slices from a flat backdrop/floor shelf in a bust mesh,
    // and elongated slabs that are not a neck cross-section.
    if(minAspect&&stats.depth<minAspect*stats.width)continue
    if(stats.depth>maxAspect*stats.width)continue
    if(!best||score(stats)<score(best)-1e-9)best={...stats,y:(a+b)/2,height,minY:min[1],maxY:max[1]}
  }
  return best
}

// Widest horizontal section in a band: the skull width used to size a head
// from a body. Ears are outside the band on a head mesh so the measurement is
// the cranium, not ear-to-ear.
export function widestBand(positions,from,to,bins=40){
  const {min,max}=bbox(positions)
  const height=max[1]-min[1]
  let best=null
  for(let i=0;i<bins;i++){
    const a=min[1]+height*(from+(to-from)*i/bins)
    const b=min[1]+height*(from+(to-from)*(i+1)/bins)
    const stats=sliceStats(positions,a-0.002*height,b+0.002*height)
    if(!stats||stats.count<12)continue
    if(!best||stats.width>best.width)best={...stats,y:(a+b)/2,height,minY:min[1],maxY:max[1]}
  }
  return best
}

// Body mesh: shoulders below, head above. The neck is the narrowest section
// in the top slice of the figure; the body is clipped there.
export function cutBodyAtNeck(primitive){
  const neck=narrowestBand(primitive.positions,0.78,0.93,60,'girth',0.55,2.2)
  if(!neck)throw Error('Could not find the neck on the body mesh.')
  const y=neck.y
  const section=sliceStats(primitive.positions,y-0.004*neck.height,y+0.004*neck.height)??neck
  const cut=clipPrimitive(primitive,y,false)
  const skull=widestBand(primitive.positions,0.88,0.97)
  return {primitive:cut,neck:{y,width:section.width,depth:section.depth,centerX:section.centerX,centerZ:section.centerZ,topY:neck.maxY,height:neck.height},skull}
}

// Head mesh: the head above, the neck below; a reference cropped at the neck
// ends there, one with shoulders shows them below the neck. Clip at the
// narrowest neck section, keeping a long neck stub (which includes the flare
// toward the shoulders) so it can sheathe the body's neck cut.
export function cutHeadAtNeck(primitive){
  const {min}=bbox(primitive.positions)
  const height=bbox(primitive.positions).max[1]-min[1]
  const neck=narrowestBand(primitive.positions,0.08,0.32,60,'girth',0.8,1.35)
  if(!neck)throw Error('Could not find the neck on the head mesh.')
  const cutY=Math.max(neck.y-0.02*height,min[1]+0.005*height)
  const section=sliceStats(primitive.positions,neck.y-0.004*height,neck.y+0.004*height)??neck
  const cut=clipPrimitive(primitive,cutY,true)
  const skull=widestBand(primitive.positions,0.60,0.88)
  return {primitive:cut,neck:{y:cutY,width:section.width,depth:section.depth,centerX:neck.centerX,centerZ:neck.centerZ,topY:neck.maxY,height:neck.height},skull,neckMinY:neck.y}
}

// Compose one figure from a body mesh and a head mesh. The head keeps its
// neck and a short collar of upper chest. It is scaled so its cranium width
// matches the body's head, placed with the top of the head at the original
// body's top and centred on the body's neck. Its collar flares smoothly
// outward so it sheathes the body's neck cut: one continuous neck, no gap and
// no z-fighting ring.
export function compose(bodyPrimitive,headPrimitive){
  const cleanBody=stripBackdrop(bodyPrimitive)
  const cleanHead=headPrimitive
  const body=cutBodyAtNeck(cleanBody)
  const head=cutHeadAtNeck(cleanHead)
  const b=body.neck,h=head.neck
  const bodySkullWidth=body.skull?.width??b.width
  const headSkullWidth=head.skull?.width??h.width
  const scale=bodySkullWidth/headSkullWidth
  if(!Number.isFinite(scale)||scale<=0.01||scale>=2)throw Error('Head and body scales are incompatible.')
  const headTop=bbox(head.primitive.positions).max[1]
  const bodyTop=bbox(bodyPrimitive.positions).max[1]
  let offsetX=b.centerX-h.centerX*scale
  let offsetZ=b.centerZ-h.centerZ*scale
  // Seat the head's clipped neck ring exactly on the body's cut plane. The
  // skull-width scale sets the head size, so the crown height follows from it.
  const wantedBottom=b.y-0.003*b.height
  let offsetY=wantedBottom-h.y*scale
  // Centre the actual cut rings, not the neck minima: the face pushes the
  // head's neck ring forward and off-centre relative to its lowest slice.
  const cutBand=[b.y-0.008*b.height,b.y+0.002*b.height]
  const bodyRing=sliceStats(body.primitive.positions,cutBand[0],cutBand[1])??b
  let headOut=transformPrimitive(head.primitive,{scale,offset:[offsetX,offsetY,offsetZ]})
  const preRing=sliceStats(headOut.positions,cutBand[0],cutBand[1])
  if(preRing){
    offsetX+=bodyRing.centerX-preRing.centerX
    offsetZ+=bodyRing.centerZ-preRing.centerZ
    headOut=transformPrimitive(head.primitive,{scale,offset:[offsetX,offsetY,offsetZ]})
  }
  const headHeight=h.height*scale
  const neckMinWorld=head.neckMinY*scale+offsetY
  const cutY=b.y
  const headBottom=h.y*scale+offsetY
  const blendTop=cutY+Math.max(0.14*headHeight,0.010*b.height)
  const ring=rimExtents(headOut.positions,headBottom-1e-4,headBottom+1e-4)
  const bodyRim=rimExtents(body.primitive.positions,b.y-1e-5,b.y+1e-5)
  // Match the head's clipped neck ring to the body's cut rim edge for edge so
  // the two open rings meet without a step, overhang or dark seam, then blend
  // smoothly into the natural neck above.
  const wantX=ring&&bodyRim?Math.max(0.55,Math.min(1.6,bodyRim.width/ring.width)):1
  const wantZ=ring&&bodyRim?Math.max(0.55,Math.min(1.6,bodyRim.depth/ring.depth)):1
  const flareX=wantX,flareZ=wantZ
  const tuck=0.75
  const pos=headOut.positions
  let flared=0
  for(let i=0;i<pos.length;i+=3){
    const y=pos[i+1]
    if(y>=blendTop)continue
    let k
    if(y>=cutY){
      const t=Math.min(1,Math.max(0,(blendTop-y)/Math.max(1e-6,blendTop-cutY)))
      k=t*t*(3-2*t)
    }else{
      const t=Math.min(1,Math.max(0,(cutY-y)/Math.max(1e-6,cutY-headBottom)))
      k=1-(1-tuck)*(t*t*(3-2*t))
    }
    pos[i]=bodyRing.centerX+(pos[i]-bodyRing.centerX)*(1+(flareX-1)*k)
    pos[i+2]=bodyRing.centerZ+(pos[i+2]-bodyRing.centerZ)*(1+(flareZ-1)*k)
    flared++
  }
  const headAdj={...headOut,positions:pos}
  const composed=[body.primitive,headAdj]
  const box=bbox(Float32Array.from([...body.primitive.positions,...headAdj.positions]))
  return {primitives:composed,parts:{body:body.primitive,head:headAdj},info:{scale,bodySkullWidth,headSkullWidth,bodyNeck:b,headNeck:h,headCutY:h.y*scale+offsetY,neckMinWorld,flareX,flareZ,flared,bbox:box}}
}

// Write a binary glTF with one mesh and one primitive per input surface.
export function writeGlb(primitives,{generator='Humanoit generated characters'}={}){
  const bufferParts=[],bufferViews=[],accessors=[],textures=[],images=[],materials=[],meshPrimitives=[]
  let offset=0,imageIndex=0
  const usedWebp=[]
  function align(){
    const pad=(4-(offset%4))%4
    if(pad){bufferParts.push(Buffer.alloc(pad));offset+=pad}
  }
  function addView(data,target){
    align()
    const view={buffer:0,byteOffset:offset,byteLength:data.byteLength}
    if(target)view.target=target
    bufferViews.push(view)
    bufferParts.push(Buffer.from(data.buffer,data.byteOffset,data.byteLength))
    offset+=data.byteLength
    return bufferViews.length-1
  }
  function addAccessor(array,type,componentType,target,minmax){
    const view=addView(Buffer.from(array.buffer,array.byteOffset,array.byteLength),target)
    const a={bufferView:view,componentType,count:array.length/COMPONENTS[type],type}
    if(minmax){a.min=minmax.min;a.max=minmax.max}
    accessors.push(a)
    return accessors.length-1
  }
  function addTexture(image){
    if(!image)return null
    const data=Buffer.from(image.data)
    const view=addView(data)
    images.push({bufferView:view,mimeType:image.mimeType})
    const index=imageIndex++
    const texture={sampler:0}
    if(image.mimeType==='image/webp'){texture.extensions={EXT_texture_webp:{source:index}};usedWebp.push(index)}
    else texture.source=index
    textures.push(texture)
    return textures.length-1
  }
  primitives.forEach((prim,index)=>{
    const localIndex=new Uint32Array(prim.indices)
    const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity]
    for(let i=0;i<prim.positions.length;i+=3)for(let d=0;d<3;d++){
      const v=prim.positions[i+d]
      if(v<min[d])min[d]=v
      if(v>max[d])max[d]=v
    }
    const attributes={POSITION:addAccessor(prim.positions,'VEC3',5126,34962,{min,max})}
    if(prim.normals)attributes.NORMAL=addAccessor(prim.normals,'VEC3',5126,34962)
    if(prim.uvs)attributes.TEXCOORD_0=addAccessor(prim.uvs,'VEC2',5126,34962)
    if(prim.tangents)attributes.TANGENT=addAccessor(prim.tangents,'VEC4',5126,34962)
    const indices=addAccessor(localIndex,'SCALAR',5125,34963)
    const s=prim.surface??{}
    const pbr={metallicFactor:s.metallicFactor??1,roughnessFactor:s.roughnessFactor??1}
    const baseColorIndex=addTexture(s.baseColor)
    if(baseColorIndex!=null)pbr.baseColorTexture={index:baseColorIndex}
    const mrIndex=addTexture(s.metallicRoughness)
    if(mrIndex!=null)pbr.metallicRoughnessTexture={index:mrIndex}
    const material={pbrMetallicRoughness:pbr,alphaMode:'OPAQUE',doubleSided:false}
    const normalIndex=addTexture(s.normal)
    if(normalIndex!=null)material.normalTexture={index:normalIndex}
    materials.push(material)
    meshPrimitives.push({attributes,indices,material:index})
  })
  align()
  const bin=Buffer.concat(bufferParts)
  const gltf={
    asset:{version:'2.0',minVersion:'2.0',generator},
    scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0}],
    meshes:[{primitives:meshPrimitives}],
    materials,samplers:[{}],textures,images,accessors,bufferViews,
    buffers:[{byteLength:bin.length}],
  }
  if(usedWebp.length)gltf.extensionsUsed=['EXT_texture_webp']
  const jsonBuffer=Buffer.from(JSON.stringify(gltf),'utf8')
  const jsonPad=(4-(jsonBuffer.length%4))%4
  const jsonChunk=Buffer.concat([jsonBuffer,Buffer.alloc(jsonPad,0x20)])
  const binPad=(4-(bin.length%4))%4
  const binChunk=Buffer.concat([bin,Buffer.alloc(binPad)])
  const header=Buffer.alloc(12)
  header.writeUInt32LE(MAGIC,0);header.writeUInt32LE(2,4)
  header.writeUInt32LE(12+8+jsonChunk.length+8+binChunk.length,8)
  const jsonHeader=Buffer.alloc(8)
  jsonHeader.writeUInt32LE(jsonChunk.length,0);jsonHeader.writeUInt32LE(CHUNK_JSON,4)
  const binHeader=Buffer.alloc(8)
  binHeader.writeUInt32LE(binChunk.length,0);binHeader.writeUInt32LE(CHUNK_BIN,4)
  return Buffer.concat([header,jsonHeader,jsonChunk,binHeader,binChunk])
}

// Compose a body GLB buffer and a head GLB buffer into one figure GLB.
export function composeGlb(bodyBuffer,headBuffer,options={}){
  const body=readModel(bodyBuffer)[0]
  const head=readModel(headBuffer)[0]
  const composed=compose(body,head,options)
  return {buffer:writeGlb(composed.primitives),info:composed.info,parts:composed.parts}
}

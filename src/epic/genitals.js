import {smooth} from '../math/mesh.js'
import {regionSettings} from './breasts.js'

export const genitalControls=[
  ['size','Size',-30,40,'%','Grow around the existing attachment and keep the cleft clear.'],
  ['projection','Projection',-12,20,'mm','Move the front surface forward or back.'],
  ['lift','Lift',-10,12,'mm','Raise or lower the shape around its attachment.'],
  ['spread','Fullness position',-100,100,'%','Transfer fullness from the center toward the outer thigh.'],
  ['width','Base width',-14,14,'mm','Change the lateral silhouette on each side.'],
  ['length','Length',0,25,'mm','Extend the coverage down the inner thigh.'],
  ['crease','Crease definition',-100,100,'%','Sharpen or soften the fold into the thigh.']
].map(([id,label,min,max,unit,tip])=>({id,label,min,max,unit,tip,step:unit==='mm'?.5:1}))
export const genitalSettings=input=>regionSettings(input,genitalControls)
const bell=(v,width)=>Math.exp(-((v/width)**2))
const cache=new WeakMap()

// Material coordinates on the unposed mesh. The band sits anterior to the
// pelvis, near the midline, between the crotch and the lower abdomen. It
// stays clear of the glute patches, which own the rear and outer thigh.
function patches(body){
  if(cache.has(body))return cache.get(body)
  const a=body.anchor
  const result=[1,-1].map(sign=>{
    const points=[],mobile=[]
    for(let i=0;i<a.length;i+=3){
      const x=sign*a[i]*1000,y=a[i+1]*1000,z=a[i+2]*1000
      if(x<=0||x>=96||y<=615||y>=950||z<=24)continue
      const u=(x-28)/42,v=(y-780)/92,w=(z-95)/58
      const core=smooth(2.4,.7,u*u+v*v+w*w)
      const lift=smooth(810,890,y)*smooth(70,22,x)*smooth(105,150,z)
      const down=smooth(780,645,y)*smooth(84,32,x)*smooth(104,54,z)
      const wide=smooth(8,56,x)*smooth(945,770,y)
      const creaseY=762-24*smooth(8,72,x)
      const crease=smooth(36,86,z)*bell(y-creaseY,24)*smooth(96,34,x)
      // A signed pair of lobes moves the peak without pulling vertices
      // across the cleft, like the glute lateral redistribution.
      const shift=(bell(x-54,24)-bell(x-12,14))*core
      if(!core&&!lift&&!down&&!wide&&!crease)continue
      mobile.push(i)
      points.push({i,core,lift,down,wide,crease,shift})
    }
    return {points,mobile,sign,side:sign>0?'left':'right'}
  })
  cache.set(body,result)
  return result
}

export function shapeGenitals(body,rest,input){
  const settings=genitalSettings(input)
  if(!settings)return rest
  const p=rest.positions.slice()
  for(const {side,sign,points} of patches(body)){
    if(!settings[side])continue
    const {size=0,projection=0,lift=0,spread=0,width=0,length=0,crease=0}=settings[side]
    for(const pt of points){
      const {i,core}=pt
      const lateral=pt.wide*(width+.15*size)+pt.shift*spread*.09
      // Leave clearance across the medial plane on narrower skeletons: cap
      // the inward part of the move by the room left to the midline, so no
      // vertex is pulled across the cleft.
      const room=Math.max(0,sign*p[i]*1000-4)
      p[i]+=sign*.001*Math.max(lateral,-room*.75)
      p[i+1]+=.001*pt.lift*lift-.0005*pt.down*length
      const depth=core*(.48*size+projection)
      p[i+2]+=.001*(40*Math.tanh(depth/40)-.06*crease*pt.crease)
    }
  }
  return {...rest,positions:p}
}
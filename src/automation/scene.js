// humanoit_scene handler — validate both poses against the bundled
// templates and open the query-driven scene preview. The browser opens the
// tab; node runs (tests) return opened:false with the same URL.
import {templateFor,lyingPartners} from '../posing/templates.js'

export async function run(ctx,name,args){
  const poseA=args.poseA
  const poseB=args.poseB??lyingPartners[poseA]??'supineRelaxed'
  if(!templateFor(poseA))throw new Error('Unknown scene pose '+poseA)
  if(!templateFor(poseB))throw new Error('Unknown scene pose '+poseB)
  const url='/scene-preview.html?poseA='+encodeURIComponent(poseA)+'&poseB='+encodeURIComponent(poseB)
  const open=typeof window!=='undefined'&&typeof window.open==='function'
  if(open)window.open(url,'_blank')
  return {opened:!!open,poseA,poseB,url}
}

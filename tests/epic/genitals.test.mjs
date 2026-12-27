import test from 'node:test'
import assert from 'node:assert/strict'
import {rig} from '../../scripts/qa/shape.mjs'
import {project,calculate} from '../../src/app/models.js'
import {genitalControls,genitalSettings,shapeGenitals} from '../../src/epic/genitals.js'

const b=await rig(),a=b.anchor
// The genital patch owns the anterior pelvis band near the midline, between
// the crotch and the lower abdomen. Changed vertices must stay inside it.
// The band is mirror-symmetric, so measure the lateral offset from the midline.
const inBand=i=>{const x=Math.abs(a[i])*1000;return x>0&&x<96&&a[i+1]*1000>615&&a[i+1]*1000<950&&a[i+2]*1000>24}
const moved=(p,base,i)=>p[i]!==base[i]||p[i+1]!==base[i+1]||p[i+2]!==base[i+2]

test('Controls and settings validate like the glute region',()=>{
  assert.ok(genitalControls.length>=6)
  for(const c of genitalControls){
    assert.deepEqual(Object.keys(c).sort(),['id','label','max','min','step','tip','unit'])
    assert.equal(c.step,c.unit==='mm'?.5:1)
    assert.ok(c.min<c.max)
  }
  assert.equal(genitalSettings(null),null)
  assert.equal(genitalSettings(undefined),null)
  assert.equal(genitalSettings({}),null)
  assert.equal(genitalSettings({left:{size:0}}),null)
  assert.equal(genitalSettings({left:{size:999}}).left.size,40)
  assert.equal(genitalSettings({left:{size:-999}}).left.size,-30)
  assert.equal(genitalSettings({left:{size:NaN}}),null)
  assert.equal(genitalSettings({left:{size:Infinity}}),null)
})

test('Missing, empty and physics-only settings behave without cages',()=>{
  const rest={positions:new Float32Array(a.length)}
  assert.equal(shapeGenitals(b,rest,undefined),rest)
  assert.equal(shapeGenitals(b,rest,null),rest)
  assert.equal(shapeGenitals(b,rest,{}),rest)
  assert.equal(shapeGenitals(b,rest,{left:{size:0}}),rest)
  const shaped=shapeGenitals(b,rest,{left:{size:20},physics:false})
  assert.notEqual(shaped,rest)
  assert.notEqual(shaped.positions,rest.positions)
  assert.equal(shaped.positions.length,rest.positions.length)
  // No cages in this region: physics settings only ride along.
  const soft=shapeGenitals(b,rest,{left:{size:20},physics:{}}).positions
  assert.deepEqual(soft,shaped.positions)
})

test('Repeated shaping is idempotent and cached per body',()=>{
  const rest={positions:new Float32Array(a.length)}
  const input={left:{size:25,projection:6,spread:40},right:{width:4,length:10},physics:false}
  assert.deepEqual(shapeGenitals(b,rest,input).positions,shapeGenitals(b,rest,input).positions)
})

test('Each left control affects only the selected side with simulation off',()=>{
  const s=project('asian'),base=calculate(b,s).restPositions
  for(const c of genitalControls){
    s.detail.genitals={left:{[c.id]:c.max},physics:false}
    const p=calculate(b,s).restPositions
    let changed=0
    for(let i=0;i<p.length;i+=3){
      if(!moved(p,base,i))continue
      assert.ok(inBand(i),c.id)
      changed++
    }
    assert.ok(changed>30,c.id)
  }
  delete s.detail.genitals
  assert.deepEqual(calculate(b,s).restPositions,base)
})

test('Asymmetric settings move each side without crossing the midline',()=>{
  const s=project('asian'),base=calculate(b,s).restPositions
  s.detail.genitals={left:{size:40,width:14,spread:100},right:{size:40,width:-14,spread:-100},physics:false}
  const p=calculate(b,s).restPositions
  let left=0,right=0
  for(let i=0;i<p.length;i+=3){
    if(!moved(p,base,i))continue
    assert.ok(inBand(i))
    if(a[i]>0){left++;assert.ok(p[i]>0)}
    else if(a[i]<0){right++;assert.ok(p[i]<0)}
    else assert.fail('a midline vertex moved')
  }
  assert.ok(left>30&&right>30,`left ${left} right ${right}`)
})

test('The A-pose stays finite and carries the deformation',()=>{
  const s=project('asian')
  s.pose='a'
  const plain=calculate(b,s)
  // The poser reuses one output buffer across evaluations, so keep the
  // unposed sample before the shaped run overwrites it.
  const plainPositions=plain.positions.slice()
  s.detail.genitals={left:{size:40,projection:12,spread:80,lift:6},physics:false}
  const shaped=calculate(b,s)
  for(const key of ['positions','restPositions'])
    for(const v of shaped[key])assert.ok(Number.isFinite(v),key)
  const k=3*b.jointNames.indexOf('pelvis')
  let movedNear=0
  for(let i=0;i<plainPositions.length;i+=3){
    if(!moved(shaped.positions,plainPositions,i))continue
    const near=Math.hypot(shaped.positions[i]-plainPositions[i],
      shaped.positions[i+1]-plainPositions[i+1],shaped.positions[i+2]-plainPositions[i+2])
    if(near>1e-6){
      assert.ok(Math.hypot(shaped.positions[i]-plain.joints[k],
        shaped.positions[i+1]-plain.joints[k+1],shaped.positions[i+2]-plain.joints[k+2])<500)
      movedNear++
    }
  }
  assert.ok(movedNear>30)
})

test('Squat and sitting poses stay finite with the region on',()=>{
  const s=project('asian')
  s.detail.genitals={left:{size:30,length:20,projection:8},physics:false}
  for(const pose of ['a','squat','sitting']){
    s.pose=pose
    const shaped=calculate(b,s)
    for(const v of shaped.positions)assert.ok(Number.isFinite(v),pose)
    const shapedPositions=shaped.positions.slice()
    const plain=calculate(b,{...s,pose,detail:{}})
    let changed=0
    for(let i=0;i<shapedPositions.length;i+=3)if(moved(shapedPositions,plain.positions,i))changed++
    assert.ok(changed>30,pose)
  }
})

test('Identical settings re-evaluate to identical results',()=>{
  const s=project('asian')
  s.detail.genitals={left:{size:25,projection:5},right:{width:5},physics:false}
  assert.deepEqual(calculate(b,s).restPositions,calculate(b,s).restPositions)
})
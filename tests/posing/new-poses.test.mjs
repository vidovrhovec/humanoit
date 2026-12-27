import {test} from 'node:test'
import assert from 'node:assert/strict'
import {rig} from '../../scripts/qa/shape.mjs'
import {project,calculate} from '../../src/app/models.js'
import {configure} from '../../src/posing/poses.js'
import {templates,templateFor,templateRotations} from '../../src/posing/templates.js'

// One shared rig for the whole file (EC6): the lying templates are compiled
// once and every pose below solves against it.
const b=await rig()
const s=project('asian')
const newIds=['supine','supineRelaxed','sideLying','prone','tallKneeling','reclinedPropped']
const finite=(values)=>values.every(Number.isFinite)

test('Lying templates carry distinct ids and English labels',()=>{
  const existingTemplates=Object.entries(templates).filter(([id])=>!newIds.includes(id))
  const existingLabels=new Set(existingTemplates.map(([,t])=>t.label))
  for(const id of newIds){
    const template=templateFor(id)
    assert.ok(template,'template missing: '+id)
    assert.equal(typeof template.label,'string')
    assert.ok(template.label.length>0&&template.label.trim().length>0,'empty label: '+id)
    assert.equal(template.base,'relaxed')
    assert.ok(!existingTemplates.some(([other])=>other===id),'id collides: '+id)
    assert.ok(!existingLabels.has(template.label),'label collides: '+template.label)
  }
  assert.equal(new Set(newIds.map(id=>templateFor(id))).size,6)
  assert.equal(templateFor('nope'),null)
})

test('Every lying template compiles through configure',()=>{
  assert.doesNotThrow(()=>configure(b))
  for(const id of newIds){
    const rotations=Object.entries(templateRotations(templateFor(id)))
    assert.ok(rotations.length>0,'no channels: '+id)
    for(const [name,xyz] of rotations){
      assert.ok(b.jointNames.includes(name),'unknown joint name: '+name)
      assert.equal(xyz.length,3,'channel not length 3: '+name)
      assert.ok(finite(xyz),'non-finite channel: '+name)
    }
  }
})

test('Lying poses flow into the poses catalog with their labels',()=>{
  for(const id of newIds)assert.equal(b.poses[id],templateFor(id).label)
  // Existing catalog entries keep their labels.
  assert.equal(b.poses.sitting,'Sitting')
  assert.equal(b.poses.kawaii,'Kawaii')
})

test('Every lying pose solves to finite joints and positions',()=>{
  for(const id of newIds){
    const model=calculate(b,{...s,pose:id})
    assert.ok(finite(model.positions),'non-finite positions: '+id)
    assert.ok(finite(model.joints),'non-finite joints: '+id)
  }
})

test('Partial and full blends stay finite (EC3)',()=>{
  for(const id of newIds){
    for(const amount of [0,50]){
      const model=calculate(b,{...s,pose:id,amount})
      assert.ok(finite(model.positions),'non-finite positions: '+id+' amount '+amount)
      assert.ok(finite(model.joints),'non-finite joints: '+id+' amount '+amount)
    }
  }
})

test('Poses without a template still resolve to their base (EC4)',()=>{
  // 'reach' has no template, so the solver falls back to template?.base??id.
  const model=calculate(b,{...s,pose:'reach'})
  assert.ok(finite(model.positions))
  assert.ok(finite(model.joints))
  // A genuinely unknown id is rejected by the poser, not silently posed.
  assert.throws(()=>calculate(b,{...s,pose:'not-a-pose'}),RangeError)
})
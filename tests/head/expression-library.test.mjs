// Expression library: the new facial states (tongue, tears) exist as
// channels, every preset composes only real channel ids, and the tear
// boost clamps so the lacrimal film stays inside 0..1.
import test from 'node:test'
import assert from 'node:assert/strict'
import {faces,allExpressionPresets} from '../../src/head/catalog.js'
import {tearBoost} from '../../src/portrait/eye-accessories.js'

const channelIds=new Set(faces.map(([id])=>id))

test('tongue and tear flow are expression channels',()=>{
  for(const id of ['tongueOut','tongueWide','tongueRight','tears'])
    assert.ok(channelIds.has(id),id+' is a channel')
  assert.deepEqual(faces.find(([id])=>id==='tears'),['tears','Tear flow','Eyes',['eyeWiden',.22],['eyeRelax',.18]])
})

test('every new preset composes existing channels',()=>{
  for(const id of ['lick','pain','fear','tears','drool','kiss','angry']){
    const preset=allExpressionPresets[id]
    assert.ok(preset,id+' preset exists')
    assert.ok(preset.label)
    assert.ok(Object.keys(preset.values).length,'the preset is not empty')
    for(const [channel,value] of Object.entries(preset.values)){
      assert.ok(channelIds.has(channel),id+' uses the unknown channel '+channel)
      assert.ok(value>=0&&value<=1,id+'.'+channel+' is a strength')
    }
  }
})

test('the tear boost clamps into the film range',()=>{
  assert.equal(tearBoost(0),1)
  assert.equal(tearBoost(undefined),1)
  assert.equal(tearBoost(-2),1)
  assert.equal(tearBoost(.5),3)
  assert.equal(tearBoost(2),5)
})

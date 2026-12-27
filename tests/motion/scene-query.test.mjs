// Query-driven two-character scenes: ?poseA/&poseB build the demo layout,
// anything unknown or missing falls back to null (the page then plays the
// bundled demo scene).
import test from 'node:test'
import assert from 'node:assert/strict'
import {sceneFromQuery} from '../../src/motion/scene-preview-page.js'
import {parseScene} from '../../src/motion/scene-schema.js'

test('poseA and poseB build the partner layout with the contact anchor',()=>{
  const scene=sceneFromQuery('?poseA=supine&poseB=sideLying')
  assert.equal(scene.characters.length,2)
  assert.equal(scene.characters[0].poses[0].pose,'supine')
  assert.equal(scene.characters[1].poses[0].pose,'sideLying')
  assert.equal(scene.characters[1].placement.heading,Math.PI/2)
  assert.deepEqual(scene.characters[0].contactAnchors[0],{a:'ada',b:'bo',partA:'foot_l',partB:'foot_l'})
  // The built scene is valid scene data: parseScene accepts it unchanged.
  const parsed=parseScene(scene)
  assert.deepEqual(parsed.characters.map(c=>c.id),['ada','bo'])
})

test('every lying template pairs with its partner pose',()=>{
  for(const pose of ['supine','supineRelaxed','sideLying','prone','tallKneeling','reclinedPropped']){
    const scene=sceneFromQuery('?poseA='+pose)
    assert.equal(scene,null,'poseB is required')
    const paired=sceneFromQuery('?poseA='+pose+'&poseB='+pose)
    assert.equal(paired.characters[1].poses[0].pose,pose)
  }
})

test('unknown, empty and missing ids fall back to null',()=>{
  assert.equal(sceneFromQuery(''),null)
  assert.equal(sceneFromQuery('?poseA=supine'),null)
  assert.equal(sceneFromQuery('?poseB=sideLying'),null)
  assert.equal(sceneFromQuery('?poseA=standing&poseB=sideLying'),null)
  assert.equal(sceneFromQuery('?poseA=supine&poseB=nonsense'),null)
})

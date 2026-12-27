// humanoit_scene — the assistant-facing scene command: validates poses,
// defaults the partner pose and opens the query-driven preview URL.
import test from 'node:test'
import assert from 'node:assert/strict'
import {runEditorCommand} from '../../src/automation/editor.js'

const ctx=()=>({s:{engine:'epic',name:'private'},tab:'Pose',edit:fn=>fn(ctx.s),switchTab:()=>{}})

test('scene command opens the query URL with the partner pose',async t=>{
  const original=globalThis.document
  globalThis.document={querySelector:()=>null}
  t.after(()=>{if(original)globalThis.document=original;else delete globalThis.document})
  const result=await runEditorCommand(ctx(),'control','humanoit_scene',{poseA:'supine'},{})
  assert.deepEqual(result,{opened:false,poseA:'supine',poseB:'sideLying',url:'/scene-preview.html?poseA=supine&poseB=sideLying'})
})

test('explicit poseB overrides the partner pose',async t=>{
  const original=globalThis.document
  globalThis.document={querySelector:()=>null}
  t.after(()=>{if(original)globalThis.document=original;else delete globalThis.document})
  const result=await runEditorCommand(ctx(),'control','humanoit_scene',{poseA:'prone',poseB:'tallKneeling'},{})
  assert.equal(result.poseB,'tallKneeling')
  assert.equal(result.url,'/scene-preview.html?poseA=prone&poseB=tallKneeling')
})

test('unknown poses, inspect access and stray arguments are rejected',async t=>{
  const original=globalThis.document
  globalThis.document={querySelector:()=>null}
  t.after(()=>{if(original)globalThis.document=original;else delete globalThis.document})
  await assert.rejects(async()=>runEditorCommand(ctx(),'control','humanoit_scene',{poseA:'standing'},{}) ,/Unknown scene pose/)
  await assert.rejects(async()=>runEditorCommand(ctx(),'inspect','humanoit_scene',{poseA:'supine'},{}) ,/Inspect only/)
  await assert.rejects(async()=>runEditorCommand(ctx(),'control','humanoit_scene',{poseA:'supine',extra:1},{}),/Invalid/)
})

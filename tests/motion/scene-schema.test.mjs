import test from 'node:test'
import assert from 'node:assert/strict'
import {parseScene,createSceneSample,DEFAULT_SEGMENT_SECONDS} from '../../src/motion/scene-schema.js'
import {contactDelta} from '../../src/posing/contact-pose.js'
import {smoothstep} from '../../src/motion/pose-scene.js'

// Synthetic fixtures (AGENTS.md): four joints -> 36 channel floats each.
// jointNames order: pelvis, foot_l, foot_r, foot_l_toe. Translation slots:
// foot_l y is float 4, foot_l_toe y is float 10, foot_r y is float 7.
// Values stay in quarter-multiples so every midpoint is exact in Float32.
const jointNames=['pelvis','foot_l','foot_r','foot_l_toe']
const WIDTH=36
const makeChannels=(seed,{footLY=0,toeY=0}={})=>{
  const a=new Float32Array(WIDTH)
  for(let i=0;i<WIDTH;i++)a[i]=seed+0.25*(i%7)
  a[4]=footLY
  a[10]=toeY
  return a
}
const channels={
  ada:{relaxed:makeChannels(1,{footLY:0.5,toeY:0.25}),sitting:makeChannels(2,{footLY:0.75,toeY:0.5})},
  bo:{relaxed:makeChannels(3,{footLY:0.25,toeY:0}),sitting:makeChannels(4,{footLY:0.5,toeY:0.25})},
}
const twoSegments=[{pose:'relaxed',seconds:2},{pose:'sitting',seconds:2}]
const scene=parseScene({
  version:0,
  characters:[
    {id:'ada',ref:'project://rig-a',poses:twoSegments,
     contactAnchors:[{a:'ada',b:'bo',partA:'foot_l',partB:'foot_l'}]},
    {id:'bo',poses:twoSegments},
  ],
})
const length=scene.characters[0].poses.reduce((total,s)=>total+s.seconds,0)
const sample=createSceneSample(scene,{channels,jointNames}).sample

const finiteCheck=(out,t)=>{
  for(const [id,arr] of Object.entries(out.characters)){
    assert.ok(arr instanceof Float32Array,'not a Float32Array for '+id+' at t='+t)
    assert.equal(arr.length,WIDTH,'wrong channel length for '+id+' at t='+t)
    for(const v of arr)assert.ok(Number.isFinite(v),'non-finite value for '+id+' at t='+t)
  }
}

// AC1 — parsing, normalization and idempotency.
test('A valid v0 scene parses into the normalized shape (AC1)',()=>{
  assert.equal(scene.version,0)
  assert.equal(DEFAULT_SEGMENT_SECONDS,4)
  assert.deepEqual(scene.characters.map(c=>c.id),['ada','bo'])
  assert.equal(scene.characters[0].ref,'project://rig-a')
  assert.deepEqual(scene.characters[0].poses,twoSegments.map(seg=>({...seg})))
  // Bare pose ids normalize to segments with the default duration.
  const bare=parseScene({version:0,characters:[{id:'bo',poses:['relaxed','sitting']}]})
  assert.deepEqual(bare.characters[0].poses,
    [{pose:'relaxed',seconds:DEFAULT_SEGMENT_SECONDS},{pose:'sitting',seconds:DEFAULT_SEGMENT_SECONDS}])
  assert.deepEqual(scene.characters[0].contactAnchors,[{a:'ada',b:'bo',partA:'foot_l',partB:'foot_l'}])
  assert.deepEqual(scene.props,[])
  assert.deepEqual(scene.events,[])
  assert.ok(Object.isFrozen(scene),'scene must be frozen')
  assert.ok(Object.isFrozen(scene.characters[0].poses),'segments must be frozen')
  // A JSON string parses the same way.
  assert.deepEqual(parseScene(JSON.stringify(scene)),scene)
})

test('Parse is idempotent and props/events default to arrays (EC7)',()=>{
  assert.deepEqual(parseScene(scene),scene)
  assert.deepEqual(parseScene(parseScene(scene)),scene)
  const withPayload=parseScene({version:0,characters:[{id:'solo',poses:['relaxed']}],props:[{kind:'prop'}],events:[{kind:'cue'}]})
  assert.deepEqual(withPayload.props,[{kind:'prop'}])
  assert.deepEqual(withPayload.events,[{kind:'cue'}])
})

// AC2 — validation rejects and names the offender.
test('Empty or missing characters are rejected (AC2, EC1)',()=>{
  assert.throws(()=>parseScene(null),RangeError)
  assert.throws(()=>parseScene({}),RangeError)
  assert.throws(()=>parseScene({characters:[]}),RangeError)
  assert.throws(()=>parseScene([]),RangeError)
  assert.throws(()=>parseScene(42),RangeError)
})

test('Duplicate character ids are named (AC2, EC2)',()=>{
  assert.throws(()=>parseScene({version:0,characters:[
    {id:'ada',poses:['relaxed']},{id:'ada',poses:['relaxed']},
  ]}),/Duplicate character id: ada/)
})

test('Unknown pose ids name the pose (AC2, EC4)',()=>{
  assert.throws(()=>parseScene({version:0,characters:[{id:'ada',poses:['ghost']}]}),/ghost/)
  assert.throws(()=>parseScene({version:0,characters:[{id:'ada',poses:[{pose:'ghost',seconds:2}]}]}),/ghost/)
})

test('Non-positive and non-finite seconds are rejected (AC2, EC3)',()=>{
  for(const seconds of [0,-1,NaN,Infinity,-Infinity,'2',undefined]){
    assert.throws(()=>parseScene({version:0,characters:[
      {id:'ada',poses:[{pose:'relaxed',seconds}]}],}),RangeError)
  }
})

test('Anchors need distinct, known characters (AC2, EC5)',()=>{
  const bindAnchors=anchors=>parseScene({version:0,characters:[
    {id:'ada',poses:['relaxed'],contactAnchors:anchors},{id:'bo',poses:['relaxed']},
  ]})
  assert.throws(()=>bindAnchors([{a:'ada',b:'nosuch',partA:'foot_l',partB:'foot_l'}]),/nosuch/)
  assert.throws(()=>bindAnchors([{a:'nosuch',b:'bo',partA:'foot_l',partB:'foot_l'}]),/nosuch/)
  assert.throws(()=>bindAnchors([{a:'ada',b:'ada',partA:'foot_l',partB:'foot_l'}]),/ada/)
})

test('Anchor parts must be non-empty strings (AC2, EC6)',()=>{
  const build=(partA,partB)=>parseScene({version:0,characters:[
    {id:'ada',poses:['relaxed'],contactAnchors:[{a:'ada',b:'bo',partA,partB}]},
    {id:'bo',poses:['relaxed']},
  ]})
  for(const bad of [undefined,'',5,{},null])assert.throws(()=>build(bad,'foot_l'),RangeError)
  for(const bad of [undefined,'',5,{},null])assert.throws(()=>build('foot_l',bad),RangeError)
})

test('Unknown versions are rejected (AC2)',()=>{
  for(const version of [1,'0',-1,2.5])assert.throws(()=>parseScene({version,characters:[{id:'ada',poses:['relaxed']}]}),RangeError)
})

// AC3 — both characters sample finite joints at every tested t.
test('Both characters yield finite joints at interior, boundary, wrap and out-of-range times (AC3)',()=>{
  const times=[0,0.5,1,1.999,2,2.001,3,3.999,length,length+0.5,-0.5,-1,2*length,100]
  for(const t of times){
    const out=sample(t)
    assert.deepEqual(Object.keys(out.characters),['ada','bo'],'characters missing at t='+t)
    finiteCheck(out,t)
  }
})

test('Each character wraps on its own scene length (AC3)',()=>{
  assert.deepEqual(sample(0),sample(length))
  assert.deepEqual(sample(-0.5),sample(length-0.5))
  assert.deepEqual(sample(2*length),sample(0))
})

// AC4 — contact anchors resolve via the sole-style contactDelta path.
test('Contact anchors resolve sole-style offsets and apply them to character B (AC4)',()=>{
  const out=sample(0)
  const a=out.characters.ada,b=out.characters.bo
  // At t=0 both characters hold their first pose exactly.
  const lowA=Math.min(channels.ada.relaxed[4],channels.ada.relaxed[10]) // 0.25
  const lowB=Math.min(channels.bo.relaxed[4],channels.bo.relaxed[10])   // 0
  // contactDelta semantics: lift B's lowest partB point to A's height.
  const expected=contactDelta({positions:makeChannels(3,{footLY:0.25,toeY:0})},
    {i:1,sole:[1,3],vertices:null,weights:null,height:lowA})
  assert.equal(expected.y,0.25)
  assert.equal(out.anchors.length,1)
  const anchor=out.anchors[0]
  assert.deepEqual({a:anchor.a,b:anchor.b,partA:anchor.partA,partB:anchor.partB},
    {a:'ada',b:'bo',partA:'foot_l',partB:'foot_l'})
  assert.equal(anchor.offset.x,0)
  assert.equal(anchor.offset.y,0.25)
  assert.equal(anchor.offset.z,0)
  // B's partB joints (foot_l=1, foot_l_toe=3) carry the offset; the rest does not.
  assert.equal(b[4],channels.bo.relaxed[4]+0.25)
  assert.equal(b[10],channels.bo.relaxed[10]+0.25)
  assert.equal(b[7],channels.bo.relaxed[7],'non-anchor joints stay untouched')
  assert.equal(b[1],channels.bo.relaxed[1])
  // A's own joints are untouched by the binding.
  assert.equal(a[4],channels.ada.relaxed[4])
  assert.ok(lowA===0.25&&lowB===0,'fixture sanity')
})

test('Anchor offsets are deterministic and recompute per frame (AC4)',()=>{
  const again=sample(0)
  assert.equal(again.anchors[0].offset.y,sample(0).anchors[0].offset.y)
  // Mid-segment: B is blended first, then lifted to A's live lowest point.
  const mid=sample(1)
  const w=smoothstep(0.5)
  const blend=(x,y)=>x+w*(y-x)
  const lowA=Math.min(blend(channels.ada.relaxed[4],channels.ada.sitting[4]),
                      blend(channels.ada.relaxed[10],channels.ada.sitting[10]))
  const lowB=Math.min(blend(channels.bo.relaxed[4],channels.bo.sitting[4]),
                      blend(channels.bo.relaxed[10],channels.bo.sitting[10]))
  assert.equal(mid.anchors[0].offset.y,lowA-lowB)
  assert.equal(mid.characters.bo[4],blend(channels.bo.relaxed[4],channels.bo.sitting[4])+lowA-lowB)
})

// AC5 — buffer independence, mirroring pose-scene EC8.
test('Repeated sample calls return independent buffers (AC5)',()=>{
  const r1=sample(0),r2=sample(0)
  assert.notStrictEqual(r1.characters.ada,r2.characters.ada)
  assert.deepEqual(r1.characters.ada,r2.characters.ada)
  r1.characters.ada[0]=99
  assert.notEqual(r2.characters.ada[0],99,'shared scratch buffer aliasing')
  assert.notStrictEqual(r1.anchors[0].offset,r2.anchors[0].offset)
  assert.deepEqual(sample(0).characters.ada,r2.characters.ada)
})

// EC8 — non-finite time propagates the scene RangeError.
test('Non-finite time propagates the pose-scene RangeError (EC8)',()=>{
  assert.throws(()=>sample(NaN),RangeError)
  assert.throws(()=>sample(Infinity),RangeError)
})

// EC9 — channel shape is enforced up front.
test('Channel-length mismatches and non-9 widths are rejected (EC9)',()=>{
  assert.throws(()=>createSceneSample(scene,{channels,jointNames,
    channels:{...channels,ada:{...channels.ada,sitting:new Float32Array(45)}}}),RangeError)
  assert.throws(()=>createSceneSample(scene,{channels:{ada:{relaxed:new Float32Array(21)}},jointNames}),/nine floats per joint/)
  assert.throws(()=>createSceneSample(scene,{channels,jointNames:['pelvis','foot_l']}),RangeError)
  assert.throws(()=>createSceneSample(scene,{channels:{bo:channels.bo},jointNames}),/ada/)
  assert.throws(()=>createSceneSample(scene,{jointNames}),RangeError)
})

// EC10 — unknown part names resolve to a null offset, never a throw.
test('Unknown part names give a null offset without throwing (EC10)',()=>{
  const ghost=parseScene({version:0,characters:[
    {id:'ada',poses:['relaxed'],contactAnchors:[{a:'ada',b:'bo',partA:'ghost',partB:'foot_l'}]},
    {id:'bo',poses:['relaxed']},
  ]})
  const out=createSceneSample(ghost,{channels,jointNames}).sample(0)
  assert.equal(out.anchors.length,1)
  assert.equal(out.anchors[0].offset,null)
  assert.equal(out.characters.bo[4],channels.bo.relaxed[4],'unbound joints stay untouched')
  const ghostB=parseScene({version:0,characters:[
    {id:'ada',poses:['relaxed'],contactAnchors:[{a:'ada',b:'bo',partA:'foot_l',partB:'ghost'}]},
    {id:'bo',poses:['relaxed']},
  ]})
  assert.equal(createSceneSample(ghostB,{channels,jointNames}).sample(0).anchors[0].offset,null)
})

// EC11 — samplers built from the same scene are independent.
test('Two scene samplers on one scene share no scratch state (EC11)',()=>{
  const first=createSceneSample(scene,{channels,jointNames})
  const second=createSceneSample(scene,{channels,jointNames})
  assert.equal(first.length,second.length)
  const r1=first.sample(0),r2=second.sample(0)
  assert.deepEqual(r1.characters.ada,r2.characters.ada)
  r1.characters.ada[4]=99
  r1.anchors[0].offset.y=42
  assert.notEqual(second.sample(0).characters.ada[4],99)
  assert.notEqual(second.sample(0).anchors[0].offset.y,42)
})
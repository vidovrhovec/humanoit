import reference from './asian.pose.json' with {type:'json'}
import kawaii from './kawaii.pose.json' with {type:'json'}

// All entries use the rig's local XYZ axes in degrees. Mirrored limb
// frames accept the same local angles on both sides. User offsets are
// applied independently after the composed template has been scaled.
// Preserve the original reference stance. A second stance brings the
// knees slightly closer under the hips while keeping the ankles aligned.
const fitted=structuredClone(reference)
fitted.label='Petite · Fitted'
fitted.shortLabel='Fitted T'
fitted.bilateral.thigh[1]+=1.55
fitted.bilateral.calf[1]-=2.95
fitted.bilateral.foot[1]+=1.4
const sitting={
  label:'Sitting',base:'relaxed',
  joints:{
    spine_01:[-1.13, 4.87, -0.05],
    spine_02:[-0.7, 5.96, -1.04],
    spine_03:[0.16, 5.0, -1.99],
    spine_04:[0.49, 2.96, -2.99],
    spine_05:[0.31, 1.98, -1.99],
    neck_01:[15.07, -4.15, 1.31],
    neck_02:[13.91, -3.33, 0.28],
    head:[16.88, -7.29, 0.96],
    clavicle_l:[-0.04, 4.08, -4.66],
    upperarm_l:[-1.36, -30.07, -9.34],
    lowerarm_l:[6.39, -1.75, 9.0],
    hand_l:[19.94, 13.94, -72.18],
    thumb_01_l:[4,-26,-4],
    thumb_02_l:[0,0,-5],
    index_01_l:[0,0,-5],middle_01_l:[0,0,-1],
    ring_01_l:[0,0,-3],pinky_01_l:[0,0,-6],
    clavicle_r:[-0.23, 6.01, -5.57],
    upperarm_r:[23.69, -9.49, -28.87],
    lowerarm_r:[-5.66, 0.3, -32.2],
    hand_r:[60.05, 26.04, -13.5],
    thumb_01_r:[2,-17,-2],
    index_01_r:[0,-6,2],middle_01_r:[0,-2,3],
    ring_01_r:[0,3,4],pinky_01_r:[0,6,4],
    index_02_r:[0,0,6],middle_02_r:[0,0,7],
    ring_02_r:[0,0,8],pinky_02_r:[0,0,8]
  }
}
// Lying and reclined positions. They ride base:'relaxed' — prepareLegs
// early-returns for these ids, so the hip, knee and foot angles live in the
// template channels themselves. Pelvis Z pitches the whole body toward the
// support; the leg chains stay pelvis-relative.
const lyingTorso={
  spine_01:[0,0,-1],spine_02:[0,0,-1],spine_03:[0,0,-0.6],
  spine_04:[0,0,-0.4],spine_05:[0,0,-0.3]
}
const lyingArms={
  clavicle_l:[0,1,-2],clavicle_r:[0,1,-2],
  upperarm_l:[0,-18,-6],upperarm_r:[0,-18,-6],
  lowerarm_l:[0,0,-10],lowerarm_r:[0,0,-10],
  hand_l:[-4,2,-6],hand_r:[4,-2,-6],
  thumb_01_l:[2,-6,-2],thumb_02_l:[0,0,-3],
  index_01_l:[0,0,-4],middle_01_l:[0,0,-3],ring_01_l:[0,0,-3],pinky_01_l:[0,0,-5],
  thumb_01_r:[2,-6,-2],thumb_02_r:[0,0,-3],
  index_01_r:[0,0,-4],middle_01_r:[0,0,-3],ring_01_r:[0,0,-3],pinky_01_r:[0,0,-5]
}
const supine={
  label:'Supine',base:'relaxed',
  joints:{
    pelvis:[0,0,88],
    ...lyingTorso,
    neck_01:[-3,0,0],neck_02:[-2,0,0],head:[-4,0,0],
    ...lyingArms,
    // Legs straight; ankles plantar-flexed deep enough that the heels,
    // not the thighs, become the lowest contact on every preset.
    thigh_l:[0,0,0],thigh_r:[0,0,0],
    calf_l:[0,0,0],calf_r:[0,0,0],
    foot_l:[0,0,-110],foot_r:[0,0,-110]
  }
}
const supineRelaxed={
  label:'Supine Relaxed',base:'relaxed',
  joints:{
    pelvis:[0,0,88],
    ...lyingTorso,
    neck_01:[-3,0,0],neck_02:[-2,0,0],head:[-4,0,0],
    ...lyingArms,
    // Knees bent and lifted, heels resting on the support. Deep ankle
    // plantar-flexion puts the heels at the lowest contact plane.
    thigh_l:[0,0,42],thigh_r:[0,0,42],
    calf_l:[0,0,-80],calf_r:[0,0,-80],
    foot_l:[0,0,-100],foot_r:[0,0,-100]
  }
}
const sideLying={
  label:'Side Lying',base:'relaxed',
  joints:{
    pelvis:[0,84,6],
    ...lyingTorso,
    neck_01:[0,-5,0],neck_02:[0,-3,0],head:[0,-8,0],
    // Lower arm rests along the body, upper arm reaches forward.
    clavicle_l:[0,1,-2],clavicle_r:[0,2,-3],
    upperarm_l:[0,4,0],upperarm_r:[-4,8,-4],
    lowerarm_l:[0,0,-8],lowerarm_r:[0,0,-25],
    hand_l:[-3,2,-5],hand_r:[2,4,-8],
    thumb_01_l:[2,-6,-2],thumb_02_l:[0,0,-3],
    index_01_l:[0,0,-4],middle_01_l:[0,0,-3],ring_01_l:[0,0,-3],pinky_01_l:[0,0,-5],
    thumb_01_r:[2,-6,-2],thumb_02_r:[0,0,-3],
    index_01_r:[0,0,-4],middle_01_r:[0,0,-3],ring_01_r:[0,0,-3],pinky_01_r:[0,0,-5],
    // Knees folded side-lying, upper leg adducted toward the point where
    // both feet reach the support (the crossing differs per preset, so the
    // foot lock still closes a small residual gap by draping one leg).
    thigh_l:[0,-13,-30],thigh_r:[0,8,-30],
    calf_l:[0,5,-60],calf_r:[0,5,-60],
    foot_l:[0,0,-4],foot_r:[0,0,-4]
  }
}
const prone={
  label:'Prone',base:'relaxed',
  joints:{
    pelvis:[0,0,-88],
    spine_01:[0,0,1],spine_02:[0,0,1],spine_03:[0,0,0.6],
    spine_04:[0,0,0.4],spine_05:[0,0,0.3],
    // Face turned aside on the support.
    neck_01:[0,-10,0],neck_02:[0,-6,0],head:[0,-16,0],
    clavicle_l:[0,1,-2],clavicle_r:[0,1,-2],
    upperarm_l:[0,-14,-6],upperarm_r:[0,-14,-6],
    lowerarm_l:[0,0,-10],lowerarm_r:[0,0,-10],
    hand_l:[-4,2,-6],hand_r:[4,-2,-6],
    thumb_01_l:[2,-6,-2],thumb_02_l:[0,0,-3],
    index_01_l:[0,0,-4],middle_01_l:[0,0,-3],ring_01_l:[0,0,-3],pinky_01_l:[0,0,-5],
    thumb_01_r:[2,-6,-2],thumb_02_r:[0,0,-3],
    index_01_r:[0,0,-4],middle_01_r:[0,0,-3],ring_01_r:[0,0,-3],pinky_01_r:[0,0,-5],
    thigh_l:[0,0,0],thigh_r:[0,0,0],
    calf_l:[0,0,0],calf_r:[0,0,0],
    foot_l:[0,0,-4],foot_r:[0,0,-4]
  }
}
const tallKneeling={
  label:'Tall Kneeling',base:'relaxed',
  joints:{
    pelvis:[0,0,-6],
    spine_01:[0,0,0.5],spine_02:[0,0,0.5],spine_03:[0,0,0.3],
    spine_04:[0,0,0.2],spine_05:[0,0,0.1],
    neck_01:[2,0,0],neck_02:[1,0,0],head:[3,0,0],
    clavicle_l:[0,1,-2],clavicle_r:[0,1,-2],
    upperarm_l:[0,-12,-20],upperarm_r:[0,-12,-20],
    lowerarm_l:[0,0,-25],lowerarm_r:[0,0,-25],
    hand_l:[0,2,-8],hand_r:[0,-2,-8],
    thumb_01_l:[2,-6,-2],thumb_02_l:[0,0,-3],
    index_01_l:[0,0,-4],middle_01_l:[0,0,-3],ring_01_l:[0,0,-3],pinky_01_l:[0,0,-5],
    thumb_01_r:[2,-6,-2],thumb_02_r:[0,0,-3],
    index_01_r:[0,0,-4],middle_01_r:[0,0,-3],ring_01_r:[0,0,-3],pinky_01_r:[0,0,-5],
    // Shins flat on the support, knees under the hips, ankles pointed
    // back. 65 degrees keeps the foot region at the knee contact plane;
    // deeper breaks lift the soles off the support.
    thigh_l:[0,0,-4],thigh_r:[0,0,-4],
    calf_l:[0,0,-90],calf_r:[0,0,-90],
    foot_l:[0,0,65],foot_r:[0,0,65]
  }
}
const reclinedPropped={
  label:'Reclined Propped',base:'relaxed',
  joints:{
    pelvis:[0,0,45],
    spine_01:[0,0,-0.8],spine_02:[0,0,-0.8],spine_03:[0,0,-0.5],
    spine_04:[0,0,-0.3],spine_05:[0,0,-0.2],
    neck_01:[-2,0,0],neck_02:[-1,0,0],head:[-3,0,0],
    // Upper body raised on the supports behind, arms braced.
    clavicle_l:[0,1,-2],clavicle_r:[0,1,-2],
    upperarm_l:[0,-6,-25],upperarm_r:[0,-6,-25],
    lowerarm_l:[0,0,-20],lowerarm_r:[0,0,-20],
    hand_l:[-4,2,-6],hand_r:[4,-2,-6],
    thumb_01_l:[2,-6,-2],thumb_02_l:[0,0,-3],
    index_01_l:[0,0,-4],middle_01_l:[0,0,-3],ring_01_l:[0,0,-3],pinky_01_l:[0,0,-5],
    thumb_01_r:[2,-6,-2],thumb_02_r:[0,0,-3],
    index_01_r:[0,0,-4],middle_01_r:[0,0,-3],ring_01_r:[0,0,-3],pinky_01_r:[0,0,-5],
    thigh_l:[0,0,-20],thigh_r:[0,0,-20],
    calf_l:[0,0,-45],calf_r:[0,0,-45],
    foot_l:[0,0,25],foot_r:[0,0,25]
  }
}
export const templates={asianReference:reference,asianFitted:fitted,kawaii,sitting,supine,supineRelaxed,sideLying,prone,tallKneeling,reclinedPropped}
// Lying positions rest on their feet. The posing engine runs the same
// foot-leveling lock on them as on the standing weight-bearing poses.
export const lyingFootIds=new Set(['supine','supineRelaxed','sideLying','prone','tallKneeling','reclinedPropped'])
// Partner poses for the two-character scene: each lying position gets a
// natural partner so "view in a scene" always opens a readable pair.
export const lyingPartners=Object.freeze({
  supine:'sideLying',sideLying:'supine',
  supineRelaxed:'reclinedPropped',reclinedPropped:'supineRelaxed',
  prone:'tallKneeling',tallKneeling:'prone',
})
export function templateFor(id){
  return Object.hasOwn(templates,id)?templates[id]:null
}
export function templateRotations({posture={},bilateral={},joints={}}){
  const rotations={...posture}
  for(const [bone,angles] of Object.entries(bilateral)){
    rotations[bone+'_l']=angles
    rotations[bone+'_r']=angles
  }
  return {...rotations,...joints}
}

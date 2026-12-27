// Bundled two-character demo scene (JSON v0) played by scene-preview.html.
// Two built-in characters in lying and reclined positions, linked by one
// sole-style contact anchor that lifts character B onto character A's
// contact plane. Pure data: parseScene validates it, and re-parsing a parsed
// scene is a no-op, so this object round-trips through JSON unchanged.
export const DEMO_SCENE=Object.freeze({
  version:0,
  characters:Object.freeze([
    Object.freeze({
      id:'ada',ref:'demo://ada',
      poses:Object.freeze([{pose:'supine',seconds:3},{pose:'reclinedPropped',seconds:3}]),
      contactAnchors:Object.freeze([Object.freeze({a:'ada',b:'bo',partA:'foot_l',partB:'foot_l'})]),
    }),
    Object.freeze({
      id:'bo',ref:'demo://bo',
      poses:Object.freeze([{pose:'supineRelaxed',seconds:3},{pose:'sideLying',seconds:3}]),
      // Partner layout: B lies across A's contact point instead of on top of
      // it, so the two bodies read as one scene rather than one tangle.
      placement:Object.freeze({heading:Math.PI/2,x:0,y:0,z:0.45}),
    }),
  ]),
  props:Object.freeze([]),
  events:Object.freeze([]),
})
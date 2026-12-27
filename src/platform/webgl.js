// WebGL probe — three r181 rethrows through its own catch parameter when
// context creation fails (the parameter shadows the helper), so every
// renderer site probes first and reports a readable reason instead of the
// shadowed-helper TypeError.
export function hasWebgl(){
  const probe=document.createElement('canvas')
  return !!probe.getContext('webgl2')||!!probe.getContext('webgl')
}

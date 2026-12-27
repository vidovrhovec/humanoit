// Scene command — opens the two-character scene preview for the editor or
// an assistant: one lying pose per character, partner placement and the sole
// contact anchor resolved by the scene schema.
import {z} from 'zod'

export const commands={
  humanoit_scene:{
    description:'Open the two-character scene preview in a new tab. poseA and poseB are lying template ids: supine, supineRelaxed, sideLying, prone, tallKneeling, reclinedPropped. poseB defaults to the partner pose of poseA. Character B keeps the partner layout and the sole contact anchor, so the bodies read as one scene. Requires control.',
    inputSchema:z.strictObject({poseA:z.string().min(1),poseB:z.string().min(1).optional()}),
    outputSchema:z.strictObject({opened:z.boolean(),poseA:z.string(),poseB:z.string(),url:z.string()}),
  }
}

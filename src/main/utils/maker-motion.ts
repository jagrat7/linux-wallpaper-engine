import type { MakerAnimation, MakerRig } from '@wallpaperx/contracts/maker'
import type { MakerMotion } from '@wallpaperx/contracts/maker-motion'

/**
 * What an animation layer plays, as scene.json names it: `animation`, or 2.9's `blendanimation` and
 * `statemachine` with the target and parameter values it starts from. The blends and machines are
 * beside the model as `lwemotion`; Wallpaper Engine keeps its own inside the `.mdl`, so a `native`
 * scene plays the clip instead.
 */
export function motionSource(
  { clip, source }: MakerAnimation,
  native = false,
): Record<string, unknown> {
  if (!source || native) return { animation: clip }
  const values = Object.entries(source.parameters ?? {})
  return {
    [source.kind === 'machine' ? 'statemachine' : 'blendanimation']: source.id,
    ...(source.kind === 'machine' && { target: source.target ?? -1 }),
    ...(values.length > 0 && {
      parameters: values.map(([id, value]) => ({ id: Number(id), value })),
    }),
  }
}

/** The name scripts find an animation layer by. */
export function motionName(rig: MakerRig, { clip, source }: MakerAnimation, motion?: MakerMotion) {
  if (!source || !motion) return rig.clips.find(({ id }) => id === clip)?.name ?? ''
  const all = source.kind === 'machine' ? motion?.machines : motion?.blends
  return all?.find(({ id }) => id === source.id)?.name ?? ''
}

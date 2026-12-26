import { Schema } from 'effect'

export const MakerTiming = Schema.Struct({
  fps: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 120 })),
  length: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 36000 })),
  mode: Schema.Literals(['loop', 'mirror', 'single']),
})
export type MakerTiming = typeof MakerTiming.Type
export const DEFAULT_TIMING: MakerTiming = { fps: 30, length: 60, mode: 'loop' }

const Handle = Schema.Finite.check(Schema.isBetween({ minimum: 0.05, maximum: 0.95 }))
const Key = Schema.Struct({
  frame: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 36000 })),
  value: Schema.Finite,
  incoming: Schema.optional(Handle),
  outgoing: Schema.optional(Handle),
})
export type MakerKey = typeof Key.Type

/** Sorted keys per component, in editor units. For example origin.1 holds top-down Y. */
export const MakerTracks = Schema.Record(Schema.String, Schema.Array(Key))
export type MakerTracks = typeof MakerTracks.Type

/** AnimationTimeline.cpp uses horizontal Bézier handles, half the native tangent length. */
export function sampleKeys(keys: readonly MakerKey[], frame: number, fallback: number) {
  const index = keys.findIndex((key) => key.frame >= frame)
  if (index < 0) return keys.at(-1)?.value ?? fallback
  const end = keys[index]
  if (!index || end.frame === frame) return end.value
  const start = keys[index - 1]
  const t = (frame - start.frame) / (end.frame - start.frame)
  const a = start.outgoing ?? 0.5
  const b = 1 - (end.incoming ?? 0.5)
  let s = t
  for (let i = 0; i < 6; i++) {
    const u = 1 - s
    const x = 3 * u * u * s * a + 3 * u * s * s * b + s * s * s
    const dx = 3 * u * u * a + 6 * u * s * (b - a) + 3 * s * s * (1 - b)
    if (Math.abs(dx) < 1e-6) break
    s = Math.min(1, Math.max(0, s - (x - t) / dx))
  }
  return start.value + (end.value - start.value) * s * s * (3 - 2 * s)
}

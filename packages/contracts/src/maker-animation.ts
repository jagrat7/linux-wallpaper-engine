import { Schema } from 'effect'

export const MakerTiming = Schema.Struct({
  fps: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 120 })),
  length: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 36000 })),
  wraploop: Schema.optional(Schema.Boolean),
  /** `timeofday` goes through the frames once a day, whatever the frame rate. */
  mode: Schema.Literals(['loop', 'mirror', 'single', 'timeofday']),
})
export type MakerTiming = typeof MakerTiming.Type
export const DEFAULT_TIMING: MakerTiming = { fps: 30, length: 60, mode: 'loop' }

/** Numeric frames are retained for callers seeking on the legacy document clock. */
export const MakerPlayhead = Schema.Union([
  Schema.Finite,
  Schema.Struct({
    seconds: Schema.Finite,
    /** While editing, the last frame of a non-wrapped loop is reachable. */
    end: Schema.optional(Schema.Boolean),
  }),
])
export type MakerPlayhead = typeof MakerPlayhead.Type

const AnimationEvent = Schema.Struct({
  name: Schema.NonEmptyString,
  frame: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 36000 })),
})
export type MakerAnimationEvent = typeof AnimationEvent.Type

const Animation = Schema.Struct({
  timing: MakerTiming,
  relative: Schema.optional(Schema.Boolean),
  /** A sibling property on the same layer or effect. Children keep a copy of its timing. */
  parent: Schema.optional(Schema.NonEmptyString),
  /** An animation of the document that several layers share. Members keep a copy of its timing. */
  shared: Schema.optional(Schema.Int),
  /** Frames that call `animationEvent` in the layer's scripts. Linked properties keep them on the parent. */
  events: Schema.optional(Schema.Array(AnimationEvent)),
})
export type MakerAnimation = typeof Animation.Type
export const MakerAnimations = Schema.Record(Schema.String, Animation)

/** One clock for properties of several layers, which Wallpaper Engine calls a global animation. */
export const MakerSharedAnimation = Schema.Struct({
  id: Schema.Int.check(Schema.isGreaterThan(0)),
  name: Schema.NonEmptyString,
  timing: MakerTiming,
})
export type MakerSharedAnimation = typeof MakerSharedAnimation.Type

export function playbackFrame(elapsed: number, { length, mode }: MakerTiming) {
  if (mode === 'single' || mode === 'timeofday') return Math.min(length, elapsed)
  if (mode === 'loop') return elapsed % length
  return length - Math.abs((elapsed % (2 * length)) - length)
}

const Handle = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 0.95 }))
const Key = Schema.Struct({
  frame: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 36000 })),
  value: Schema.Finite,
  linear: Schema.optional(Schema.Boolean),
  incoming: Schema.optional(Handle),
  outgoing: Schema.optional(Handle),
})
export type MakerKey = typeof Key.Type

/** Sorted keys per component, in editor units. For example origin.1 holds top-down Y. */
export const MakerTracks = Schema.Record(Schema.String, Schema.Array(Key))
export type MakerTracks = typeof MakerTracks.Type

/** As in the renderer, surround a smooth loop with the adjacent cycles' keys. */
export function curveKeys(keys: readonly MakerKey[], timing?: MakerTiming) {
  if (timing?.mode !== 'loop' || !timing.wraploop) return keys
  const inner = keys.filter((key) => key.frame < timing.length)
  if (inner.length < 2) return inner
  const last = inner[inner.length - 1]
  return [
    { ...last, frame: last.frame - timing.length },
    ...inner,
    { ...inner[0], frame: inner[0].frame + timing.length },
  ]
}

/** AnimationTimeline.cpp uses horizontal Bézier handles, half the native tangent length. */
export function sampleKeys(keys: readonly MakerKey[], frame: number, fallback: number) {
  const index = keys.findIndex((key) => key.frame >= frame)
  if (index < 0) return keys.at(-1)?.value ?? fallback
  const end = keys[index]
  if (!index || end.frame === frame) return end.value
  const start = keys[index - 1]
  const t = (frame - start.frame) / (end.frame - start.frame)
  if (start.linear && end.linear) return start.value + (end.value - start.value) * t
  const a = start.linear ? 0 : (start.outgoing ?? 0.5)
  const b = end.linear ? 1 : 1 - (end.incoming ?? 0.5)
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

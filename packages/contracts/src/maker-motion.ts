import { Schema } from 'effect'

// Blend animations, synchronization markers and state machines of a 3D model, as Wallpaper Engine
// 2.9's model editor has them. scene.json names them by the ids given here.

const Id = Schema.Int.check(Schema.isGreaterThan(0))
const Name = Schema.String
const Seconds = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))

/** A value scripts can set, such as a speed, that mixes the animations of a blend. */
export const MakerBlendParameter = Schema.Struct({
  id: Id,
  name: Name,
  min: Schema.Finite,
  max: Schema.Finite,
  initial: Schema.Finite,
})
export type MakerBlendParameter = typeof MakerBlendParameter.Type

/** Animations mixed by one parameter, or by two; each plays alone where its sample is. */
export const MakerBlend = Schema.Struct({
  id: Id,
  name: Name,
  parameters: Schema.Array(Id).check(Schema.isMinLength(1), Schema.isMaxLength(2)),
  samples: Schema.Array(
    Schema.Struct({ clip: Schema.Int, x: Schema.Finite, y: Schema.optional(Schema.Finite) }),
  ),
})
export type MakerBlend = typeof MakerBlend.Type

/** A moment of an animation, such as a foot touching the ground, that others have by the same name. */
export const MakerMarker = Schema.Struct({
  clip: Schema.Int,
  name: Schema.NonEmptyString,
  frame: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
})
export type MakerMarker = typeof MakerMarker.Type

/** What a state plays. */
const Source = Schema.Struct({ kind: Schema.Literals(['clip', 'blend']), id: Schema.Int })

export const MakerState = Schema.Struct({
  id: Id,
  name: Name,
  source: Source,
  rate: Schema.Finite.check(Schema.isGreaterThan(0)),
  /** How many more times it plays: between these, picked anew each time. */
  repeats: Schema.Tuple([Schema.Int, Schema.Int]),
  /** Goes on where it was left, when it was. */
  resume: Schema.optional(Schema.Boolean),
  /** Events for `animationEvent` in the layer's scripts. */
  onEnter: Schema.optional(Schema.Array(Schema.NonEmptyString)),
  onExit: Schema.optional(Schema.Array(Schema.NonEmptyString)),
  /** Where the editor shows it. */
  place: Schema.Tuple([Schema.Finite, Schema.Finite]),
})
export type MakerState = typeof MakerState.Type

/** When a requested transition leaves the state it is in. */
export const MAKER_EXITS = ['now', 'cycle', 'repeats', 'common', 'marker', 'time'] as const
/** Where the next state's animation starts. */
export const MAKER_STARTS = ['beginning', 'time', 'share', 'cycle', 'markers'] as const
export const MAKER_EASINGS = ['linear', 'in', 'out', 'inout'] as const

export const MakerTransition = Schema.Struct({
  id: Id,
  from: Schema.Array(Id).check(Schema.isMinLength(1)),
  to: Id,
  /** The target it is taken for; without one it is taken when its state has played out. */
  target: Schema.optional(Id),
  /** How long the two animations mix, in seconds. */
  blend: Seconds,
  easing: Schema.Literals(MAKER_EASINGS),
  /** How likely it is among others that could be taken. */
  weight: Schema.Finite.check(Schema.isGreaterThan(0)),
  exit: Schema.Literals(MAKER_EXITS),
  /** The marker it leaves at, or the second. */
  exitMarker: Schema.optional(Schema.String),
  exitTime: Schema.optional(Seconds),
  start: Schema.Literals(MAKER_STARTS),
  /** The second, or share of its length, the next animation starts at. */
  startAt: Schema.optional(Seconds),
  /** The request is met once this is taken, rather than when its state is reached. */
  consume: Schema.optional(Schema.Boolean),
})
export type MakerTransition = typeof MakerTransition.Type

/** A name scripts ask for, and the state it leads to. */
export const MakerTarget = Schema.Struct({ id: Id, name: Name, entry: Id })
export type MakerTarget = typeof MakerTarget.Type

export const MakerMachine = Schema.Struct({
  id: Id,
  name: Name,
  /** The target it starts from. */
  initial: Id,
  targets: Schema.Array(MakerTarget),
  states: Schema.Array(MakerState),
  transitions: Schema.Array(MakerTransition),
})
export type MakerMachine = typeof MakerMachine.Type

export const MakerMotion = Schema.Struct({
  /** The highest id given out, so none is used twice. */
  lastId: Schema.Int,
  parameters: Schema.Array(MakerBlendParameter),
  blends: Schema.Array(MakerBlend),
  markers: Schema.Array(MakerMarker),
  machines: Schema.Array(MakerMachine),
  /** The bone whose way moves the whole model, and what of it does. */
  root: Schema.optional(
    Schema.Struct({ bone: Schema.Int, position: Schema.Boolean, rotation: Schema.Boolean }),
  ),
})
export type MakerMotion = typeof MakerMotion.Type
export const NO_MOTION: MakerMotion = {
  lastId: 0,
  parameters: [],
  blends: [],
  markers: [],
  machines: [],
}

/** What an animation of a layer plays in place of a clip. */
export const MakerMotionSource = Schema.Struct({
  kind: Schema.Literals(['blend', 'machine']),
  id: Id,
  /** The target a machine starts from here, when not from its own. */
  target: Schema.optional(Id),
  /** Values of parameters by their id. */
  parameters: Schema.optional(Schema.Record(Schema.String, Schema.Finite)),
})
export type MakerMotionSource = typeof MakerMotionSource.Type

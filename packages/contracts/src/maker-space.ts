import { Schema } from 'effect'
import { MakerTiming, MakerTracks } from './maker-animation'

/** X, Y and Z in scene units, Y up, as scene.json has them. */
export const MakerVector = Schema.mutable(
  Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite]),
)
export type MakerVector = typeof MakerVector.Type

/** Where the editor looks from in a 3D scene, which the wallpaper shows while no camera layer does. */
export const MakerView = Schema.Struct({ eye: MakerVector, center: MakerVector, up: MakerVector })
export type MakerView = typeof MakerView.Type

/** Where a new 3D scene is seen from: Wallpaper Engine's own model scene (assets/scenes/modeleditor). */
export const MAKER_DEFAULT_VIEW: MakerView = {
  eye: [1.7, 1, 2.9],
  center: [0, 0, 0],
  up: [0, 1, 0],
}

/** A layer's place in a 3D scene, within the group it is in. */
export const MakerPlace = Schema.Struct({
  origin: MakerVector,
  /** Degrees around X, Y and Z, counterclockwise. */
  rotation: MakerVector,
  scale: MakerVector,
})
export type MakerPlace = typeof MakerPlace.Type
export const MAKER_DEFAULT_PLACE: MakerPlace = {
  origin: [0, 0, 0],
  rotation: [0, 0, 0],
  scale: [1, 1, 1],
}

/** What a camera path can key: the view, and how much of the scene it shows. */
export const MAKER_CAMERA_CHANNELS = ['eye', 'center', 'up', 'fov', 'zoom'] as const
export type MakerCameraChannel = (typeof MAKER_CAMERA_CHANNELS)[number]

/** One shot of a camera layer. Its keys share one clock, and one kept to Loop or Mirror never ends. */
export const MakerCameraPath = Schema.Struct({
  id: Schema.Int.check(Schema.isGreaterThan(0)),
  name: Schema.String,
  /** Left out while the paths play, without being removed. */
  hidden: Schema.optional(Schema.Boolean),
  timing: MakerTiming,
  events: Schema.optional(
    Schema.Array(Schema.Struct({ name: Schema.NonEmptyString, frame: Schema.Int })),
  ),
  /** Keys by channel and axis: `eye.0` is X, in scene units, Y up. */
  tracks: MakerTracks,
})
export type MakerCameraPath = typeof MakerCameraPath.Type

export const MAKER_CAMERA_FOV = 50
/** A new path, as Wallpaper Engine makes one: two seconds, played once. */
export const MAKER_PATH_TIMING: MakerTiming = { fps: 30, length: 60, mode: 'single' }

/** What a camera layer has besides its place. */
export const MakerCameraFields = {
  /** Degrees from the bottom of the picture to its top, in a 3D scene. */
  fov: Schema.Finite.check(Schema.isBetween({ minimum: 0.1, maximum: 179.9 })),
  /** How large a 2D scene is shown. */
  zoom: Schema.Finite.check(Schema.isGreaterThan(0)),
  paths: Schema.mutable(Schema.Array(MakerCameraPath)),
  /** In which order the paths play. */
  order: Schema.Literals(['random', 'sequential']),
  /** Whether they start over once each has played. They do when left out. */
  repeat: Schema.optional(Schema.Boolean),
  /** Hands the view back once each has played. */
  disableAfter: Schema.optional(Schema.Boolean),
  /** Whether they go on while another camera has the view. They do when left out. */
  background: Schema.optional(Schema.Boolean),
}

/** A view with how much it shows: `fov` for a 3D scene, `zoom` for a 2D one. */
export const MakerCameraPose = Schema.Struct({
  ...MakerView.fields,
  fov: MakerCameraFields.fov,
  zoom: MakerCameraFields.zoom,
})
export type MakerCameraPose = typeof MakerCameraPose.Type

import { Schema } from 'effect'

/** The pictures Wallpaper Engine brings for a spot light to project (assets/materials/cookie). */
export const MAKER_COOKIES = [
  'cookie/flashlight1',
  'cookie/flashlight2',
  'cookie/flashlight3',
  'cookie/flashlight4',
] as const

const AtLeastZero = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))

/** Light seen in the air it shines through. */
export const MakerVolumetrics = Schema.Struct({
  /** How thick the air is: scene.json's `density`. */
  thickness: AtLeastZero,
  brightness: AtLeastZero,
  /** How soon it fades away from the light. */
  falloff: AtLeastZero,
  /** How far off sunlight is still seen in the air, in scene units. */
  distance: AtLeastZero,
})
export type MakerVolumetrics = typeof MakerVolumetrics.Type
export const MAKER_VOLUMETRICS: MakerVolumetrics = {
  thickness: 1,
  brightness: 1,
  falloff: 1,
  distance: 20,
}

/** What the lights of a scene can do besides shining, by the shapes Wallpaper Engine offers it for. */
export const MAKER_LIGHT_CAN = {
  shadow: ['point', 'spot', 'directional'],
  volumetrics: ['point', 'spot', 'directional'],
  cookie: ['spot'],
} as const
/** Lights at once that can cast shadows from a place, project a picture, or shadow a whole scene. */
export const MAKER_LIGHT_LIMITS = { shadow: 3, cookie: 1, cascades: 1 } as const

/** What a light layer has besides its place, colour, strength and shape. */
export const MakerLightFields = {
  /** How soon it fades towards the end of its reach. Two when left out. */
  falloff: Schema.optional(Schema.Finite.check(Schema.isGreaterThan(0))),
  castShadow: Schema.optional(Schema.Boolean),
  /** How far off sunlight's sharp, middling and coarse shadows end, in scene units. */
  cascades: Schema.optional(
    Schema.mutable(Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite])),
  ),
  /** Nothing nearer to a bulb than this shades it, such as the lamp around it. */
  sourceSize: Schema.optional(AtLeastZero),
  /** The picture a spot light projects: a texture under materials/, one of Wallpaper Engine's too. */
  cookie: Schema.optional(Schema.String.check(Schema.isPattern(/^(cookie\/)?[a-z0-9_-]+$/))),
  volumetrics: Schema.optional(MakerVolumetrics),
}
export const MAKER_CASCADES: [number, number, number] = [3, 10, 100]
export const MAKER_FALLOFF = 2

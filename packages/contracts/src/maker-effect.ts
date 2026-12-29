import { Schema } from 'effect'

// What an effect is: the settings its shaders declare, its passes and its files. The effects
// Wallpaper Engine ships are in maker-catalog.gen.ts, and a project's own are in its document.

/**
 * What Wallpaper Engine's brush paints: where an effect shows, how near each part of the picture is,
 * which way it flows, or its colours.
 */
export const MAKER_PAINTS = ['mask', 'depth', 'flow', 'color'] as const
export type MakerPaint = (typeof MAKER_PAINTS)[number]

/** Shows a property only while a combo holds (or, with `negate`, doesn't hold) a value. */
const Comparison = {
  key: Schema.String,
  value: Schema.Finite,
  negate: Schema.optional(Schema.Boolean),
  atLeast: Schema.optional(Schema.Boolean),
}
export const MakerCondition = Schema.Struct({
  ...Comparison,
  /** Holds too when any of these do. */
  or: Schema.optional(Schema.Array(Schema.Struct(Comparison))),
})
export type MakerCondition = typeof MakerCondition.Type

const PropertyBase = {
  /** The key written to scene.json: a `constantshadervalues` id, a `combos` name, or a texture slot key. */
  key: Schema.String,
  label: Schema.String,
  /** Which override block of the effect instance the value goes in. */
  target: Schema.Literals(['value', 'combo', 'texture']),
  /** Indexes of the effect's material passes that declare this property. */
  passes: Schema.Array(Schema.Int),
  when: Schema.optional(Schema.Array(MakerCondition)),
}

export const MakerEffectProperty = Schema.Union([
  Schema.Struct({
    ...PropertyBase,
    control: Schema.Literal('slider'),
    default: Schema.Finite,
    min: Schema.Finite,
    max: Schema.Finite,
    step: Schema.Finite,
  }),
  Schema.Struct({
    ...PropertyBase,
    control: Schema.Literal('number'),
    default: Schema.Finite,
  }),
  Schema.Struct({
    ...PropertyBase,
    control: Schema.Literal('bool'),
    default: Schema.Boolean,
  }),
  Schema.Struct({
    ...PropertyBase,
    control: Schema.Literal('combo'),
    default: Schema.Finite,
    options: Schema.Array(Schema.Struct({ label: Schema.String, value: Schema.Finite })),
  }),
  /** Unit-range RGB as a space-separated string, the form scene.json stores. */
  Schema.Struct({
    ...PropertyBase,
    control: Schema.Literal('color'),
    default: Schema.String,
  }),
  /** Space-separated components. */
  Schema.Struct({
    ...PropertyBase,
    control: Schema.Literal('vector'),
    default: Schema.String,
    size: Schema.Int,
  }),
  /** Imported texture stem under materials/, or empty for the effect's own default. */
  Schema.Struct({
    ...PropertyBase,
    control: Schema.Literal('texture'),
    default: Schema.String,
    slot: Schema.Int,
    combo: Schema.optional(Schema.String),
    /** What the brush paints in the slot; absent when it only takes a picture. */
    paint: Schema.optional(Schema.Literals(MAKER_PAINTS)),
    /** Takes a normal map, whose red and green lean the surface right and down. */
    normal: Schema.optional(Schema.Boolean),
  }),
])
export type MakerEffectProperty = typeof MakerEffectProperty.Type

/**
 * What linux-wallpaperengine drew for a built-in effect or particle preset on its own with
 * default settings: a visible change, no visible change, or a blank or failed frame.
 */
export const MAKER_EFFECT_SUPPORT = ['works', 'neutral', 'broken'] as const
export type MakerEffectSupport = (typeof MAKER_EFFECT_SUPPORT)[number]

/** A folder under effects/: a name, or `workshop/<item>/<name>` for one from the Workshop. */
export const MakerEffectId = Schema.String.check(
  Schema.isPattern(/^[A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+)*$/),
)

/**
 * The channels of a picture's surface map, red first: how much of a metal each part is, how rough,
 * how much it mirrors and how much it glows. Each is a mask of its own here, under `<name>_map`.
 */
export const MAKER_SURFACE_MAPS = ['metallic', 'roughness', 'reflection', 'emissive'] as const

/**
 * How a material goes over what is below it, by the names Wallpaper Engine's materials use: blend
 * states of the graphics card, which cost nothing.
 */
export const MAKER_PICTURE_BLENDING = [
  { value: 'translucent', label: 'Translucent' },
  { value: 'normal', label: 'Opaque' },
  { value: 'additive', label: 'Additive' },
  { value: 'screen', label: 'Screen' },
  { value: 'multiply', label: 'Multiply' },
  { value: 'subtractive', label: 'Subtractive' },
  { value: 'exclusion', label: 'Exclusion' },
  { value: 'lighten', label: 'Lighten' },
  { value: 'darken', label: 'Darken' },
  { value: 'modulate2x', label: 'Modulate 2×' },
  { value: 'negativetint', label: 'Negative tint' },
  { value: 'inversemultiply', label: 'Inverse multiply' },
  { value: 'modulatedadditive', label: 'Modulated additive' },
] as const

export const MakerEffectDefinition = Schema.Struct({
  id: MakerEffectId,
  name: Schema.String,
  description: Schema.String,
  group: Schema.String,
  /**
   * One entry per material pass, in order; an effect instance carries one override block per
   * pass. `textures` are the slots the pass's material fills, which the instance repeats.
   */
  passes: Schema.Array(
    Schema.Struct({
      textures: Schema.optional(Schema.Array(Schema.NullOr(Schema.String))),
    }),
  ),
  /**
   * Files the project needs, copied from the Wallpaper Engine assets directory. A project's own
   * effect has none: its files are in the project already.
   */
  files: Schema.Array(Schema.Struct({ from: Schema.String, to: Schema.String })),
  properties: Schema.Array(MakerEffectProperty),
  support: Schema.Literals(MAKER_EFFECT_SUPPORT),
})
export type MakerEffectDefinition = typeof MakerEffectDefinition.Type

/** Wallpaper Engine's empty effect, which a new one starts as a copy of. */
export const MAKER_EMPTY_EFFECT = '_empty'

/** A text file of one of the project's own effects, by its path in the project. */
export const MakerEffectFile = Schema.Struct({
  path: Schema.String.check(
    Schema.isPattern(/^(effects|materials|shaders)(\/[A-Za-z0-9_-]+)+\.(json|vert|frag|geom|h)$/),
  ),
  text: Schema.String,
})
export type MakerEffectFile = typeof MakerEffectFile.Type

/** An effect that can be imported into a project. */
export interface MakerFoundEffect {
  /** Its effect.json, as an absolute path. */
  path: string
  name: string
  /** The Workshop item or folder it is in. */
  from: string
}

/** What stops a shader from compiling, at the line of the file it was written on. */
export interface MakerShaderError {
  /** The file's path in the project, or the shader's without an extension when it has no line. */
  file: string
  line?: number
  message: string
}

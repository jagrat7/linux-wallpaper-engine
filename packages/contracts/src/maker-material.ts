import { Schema } from 'effect'

const Values = Schema.Record(
  Schema.String,
  Schema.Union([Schema.Finite, Schema.Boolean, Schema.String]),
)

const Look = {
  /** By combo or `constantshadervalues` name, as `MAKER_MATERIAL_OPTIONS` lists them. */
  values: Values,
  /** Draws the backs of its triangles too. */
  bothSides: Schema.optional(Schema.Boolean),
  depthTest: Schema.optional(Schema.Boolean),
  depthWrite: Schema.optional(Schema.Boolean),
}

/** What was changed of a model's material; the rest stays as its file has it. */
export const MakerMaterial = Schema.Struct({
  ...Look,
  /** What its file has, to show for what was not changed. */
  file: Schema.optional(Schema.Struct(Look)),
  blending: Schema.optional(Schema.Literals(['normal', 'translucent', 'additive'])),
  /** What its pictures do past their edge, across and down. */
  wrapU: Schema.optional(Schema.Literals(['repeat', 'mirror', 'clamp'])),
  wrapV: Schema.optional(Schema.Literals(['repeat', 'mirror', 'clamp'])),
})
export type MakerMaterial = typeof MakerMaterial.Type

/** What a sprite layer has besides its place. */
export const MakerSpriteFields = {
  /** A texture under materials/, one of Wallpaper Engine's too. */
  texture: Schema.String.check(Schema.isPattern(/^(sprites\/)?[a-z0-9_-]+$/)),
  /** Its width in scene units; its height follows its picture. */
  size: Schema.Finite.check(Schema.isGreaterThan(0)),
  color: Schema.String,
  alpha: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
  facing: Schema.Literals(['screen', 'upright', 'fixed']),
  /** What it turns about when upright, and the way it faces when fixed. */
  axis: Schema.mutable(Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite])),
  /** Degrees. */
  turn: Schema.Finite,
  /** Adds its light, so black does not show; without, it is an ordinary picture with depth. */
  glow: Schema.Boolean,
  /** Stays as far from the camera wherever that goes, like the sun. */
  far: Schema.optional(Schema.Boolean),
  /** Its top points to the middle of the screen. */
  towardsCenter: Schema.optional(Schema.Boolean),
  /** Fades as models cover it. It does when left out. */
  occlusion: Schema.optional(Schema.Boolean),
  occlusionScale: Schema.optional(Schema.Finite.check(Schema.isGreaterThan(0))),
}
export const MAKER_SPRITE_FACINGS = ['screen', 'upright', 'fixed'] as const
/** The sun Wallpaper Engine brings (assets/materials/sprites). */
export const MAKER_SUN = 'sprites/sunsprite'

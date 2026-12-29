import { Schema, SchemaTransformation } from 'effect'

// A puppet the way Wallpaper Engine's editor saves it, `models/<name>_puppet.json`. Create edits
// puppets in this form too. Every object keeps the fields this doesn't name, so a file that came
// from the editor goes back with all it had. Fields: docs/re/formats/puppet-source.md

/** Numbers as the editor writes them: one string, with spaces between. */
const Vector = (size: number, rest = 0) =>
  Schema.String.pipe(
    Schema.decodeTo(
      Schema.Array(Schema.Finite),
      SchemaTransformation.transform({
        decode: (text): readonly number[] => {
          const numbers = text.trim().split(/\s+/).map(Number)
          return Array.from({ length: size }, (_, index) =>
            Number.isFinite(numbers[index]) ? numbers[index] : rest,
          )
        },
        encode: (numbers: readonly number[]) => numbers.join(' '),
      }),
    ),
  )

const open = <const Fields extends Schema.Struct.Fields>(fields: Fields) =>
  Schema.StructWithRest(Schema.Struct(fields), [Schema.Record(Schema.String, Schema.Unknown)])
const { optional } = Schema

const Handle = open({
  x: optional(Schema.Finite),
  y: optional(Schema.Finite),
  enabled: optional(Schema.Boolean),
})
export const PuppetKey = open({
  frame: Schema.Finite,
  value: Schema.Finite,
  /** Holds the value before it until its own frame. */
  step: optional(Schema.Boolean),
  /** Bends the curve before it: `x` counts half the gap to the key there, `y` is a value. */
  back: optional(Handle),
  front: optional(Handle),
})
export type PuppetKey = typeof PuppetKey.Type

const Keys = Schema.Array(PuppetKey)
/** Keys per axis; the editor also writes a string or nothing for what does not move. */
export const PuppetChannel = Schema.Union([
  open({ c0: optional(Keys), c1: optional(Keys), c2: optional(Keys) }),
  Schema.String,
  Schema.Null,
])
export type PuppetChannel = typeof PuppetChannel.Type
// One value's keys, on their own or as the first axis
const Track = Schema.Union([Keys, open({ c0: optional(Keys) }), Schema.String, Schema.Null])

/** Ties a bone to `target`, by an amount each animation sets. */
export const PuppetBlendRule = open({
  target: Schema.Union([Schema.String, Schema.Finite]),
  /** What it takes over: all of the bone's placing, or only where it is. */
  mode: optional(Schema.String),
})

const BlendRules = Schema.Array(Schema.Union([PuppetBlendRule, Schema.String]))

/** How a bone moves by itself. The rest of the keys are those of `Dynamics` in the renderer. */
export const PuppetConstraints = open({
  /** Springs back, or only keeps the motion it was given. */
  se: optional(Schema.Boolean),
  re: optional(Schema.Boolean),
  /** The end of a chain that reaches for a target, `ikd` bones long. */
  ik: optional(Schema.Boolean),
  ikd: optional(Schema.Finite),
  /** `rope` hangs the chain between its ends instead. */
  ikm: optional(Schema.String),
  /** Stretches past its length, or hangs with a loose end. */
  ikse: optional(Schema.Boolean),
  ikfe: optional(Schema.Boolean),
  /** Has a second controller that picks the side it bends to. */
  ikg: optional(Schema.Boolean),
  /** A joint of a chain that turns no further than from `ikrmin` to `ikrmax`, in radians. */
  ikce: optional(Schema.Boolean),
  ikrmin: optional(Schema.Finite),
  ikrmax: optional(Schema.Finite),
  blendrules: optional(BlendRules),
})
export type PuppetConstraints = typeof PuppetConstraints.Type

export const PuppetVertex = open({
  id: optional(Schema.Finite),
  /** In pixels from the picture's centre, with Y up. */
  position: Vector(3),
  /** Where it was dragged to from there. */
  offset: optional(Vector(3)),
  uvs: Vector(2),
  /** The ids of the four bones that move it, and each one's share. */
  indices: optional(Vector(4)),
  weights: optional(Vector(4)),
  /** The separate piece of the mesh it belongs to. */
  vertexisland: optional(Schema.Finite),
})
export type PuppetVertex = typeof PuppetVertex.Type

export const PuppetBone = open({
  id: optional(Schema.Finite),
  name: optional(Schema.String),
  /** From the picture's centre, not from the bone it hangs on. */
  origin: Vector(3),
  angles: Vector(3),
  /** The place in the list of the bone it hangs on, which comes before it; -1 for none. */
  parent: optional(Schema.Finite),
  /** Parts of later bones are drawn over those of earlier ones, unless these say otherwise. */
  priority: optional(Schema.Finite),
  priorityoffset: optional(Schema.Finite),
  constraints: optional(PuppetConstraints),
  blendrules: optional(BlendRules),
})
export type PuppetBone = typeof PuppetBone.Type

export const PuppetAnimationBone = open({
  id: optional(Schema.Finite),
  enabled: optional(Schema.Boolean),
  origin: optional(PuppetChannel),
  angles: optional(PuppetChannel),
  scale: optional(PuppetChannel),
  alpha: optional(Track),
  priorityoffset: optional(Track),
})
export type PuppetAnimationBone = typeof PuppetAnimationBone.Type

export const PuppetAnimation = open({
  id: Schema.Finite,
  name: Schema.String,
  mode: Schema.Literals(['loop', 'mirror', 'single']),
  fps: Schema.Finite,
  /** The number of its last frame. */
  length: Schema.Finite,
  /** Bends the end of a loop into its start. */
  wraploop: optional(Schema.Boolean),
  bones: optional(Schema.Array(PuppetAnimationBone)),
  controllers: optional(
    Schema.Array(
      open({
        /** The bone at the end of the chain. */
        id: Schema.Finite,
        type: Schema.Finite,
        enabled: optional(Schema.Boolean),
        origin: optional(PuppetChannel),
        angles: optional(PuppetChannel),
      }),
    ),
  ),
  /** How much each blend rule ties its bone, from 0 to 1. */
  blendrules: optional(
    Schema.Array(open({ id: Schema.Finite, target: Schema.Finite, animation: optional(Track) })),
  ),
  expressionchannels: optional(
    Schema.Array(open({ id: Schema.Finite, animation: optional(Track) })),
  ),
  appearanceselections: optional(
    Schema.Array(
      open({
        group: Schema.Finite,
        keys: optional(Schema.Array(open({ frame: Schema.Finite, appearance: Schema.Finite }))),
      }),
    ),
  ),
  events: optional(
    Schema.Array(open({ name: optional(Schema.String), frame: optional(Schema.Finite) })),
  ),
})
export type PuppetAnimation = typeof PuppetAnimation.Type

/** Another placing of the mesh's points, to blend to. */
export const PuppetBlendShape = open({
  id: Schema.Finite,
  name: optional(Schema.String),
  scriptaccess: optional(Schema.Boolean),
  vertices: Schema.Array(
    open({ id: Schema.Finite, offset: Vector(3), alpha: optional(Schema.Finite) }),
  ),
})
export type PuppetBlendShape = typeof PuppetBlendShape.Type

/** Several blend shapes on one slider: from the set at x = 0 to the one at 1, and on. */
export const PuppetExpression = open({
  id: Schema.Finite,
  name: optional(Schema.String),
  modifydefault: optional(Schema.Boolean),
  blendshapematrix: Schema.Array(
    open({
      x: optional(Schema.Finite),
      y: optional(Schema.Finite),
      /** Blend shape ids to how much of each. */
      blendshapes: Schema.Record(Schema.String, Schema.Unknown),
    }),
  ),
})
export type PuppetExpression = typeof PuppetExpression.Type

/** Drawings of one part that take each other's place. */
export const PuppetAppearanceGroup = open({
  id: Schema.Finite,
  name: Schema.String,
  /** The appearance the others are lined up with, and the one shown unless an animation says. */
  reference: Schema.Finite,
  default: Schema.Finite,
  /** One mesh with several pictures, or a mesh for each. */
  type: Schema.Literals(['uv', 'mesh']),
  vertexislands: optional(Schema.Array(Schema.Finite)),
  appearances: Schema.Array(
    open({
      id: Schema.Finite,
      name: Schema.String,
      /** How far its drawing is from the reference on the sheet, in pixels with Y down. */
      offset: Vector(2),
      vertexislands: optional(Schema.Array(Schema.Finite)),
    }),
  ),
})
export type PuppetAppearanceGroup = typeof PuppetAppearanceGroup.Type

export const PuppetMask = open({
  id: Schema.Finite,
  name: optional(Schema.String),
  /** The painted picture under materials/, which shows where the clipped parts do. */
  texture: Schema.String,
  invert: optional(Schema.Boolean),
  hidemaskgeometry: optional(Schema.Boolean),
})
export type PuppetMask = typeof PuppetMask.Type

export const PuppetBody = open({
  texture: Schema.String,
  material: optional(Schema.String),
  vertices: Schema.Array(PuppetVertex),
  /** Three places in `vertices` each, not their ids. */
  faces: Schema.Array(Schema.Array(Schema.Finite)),
  bones: Schema.Array(PuppetBone),
  /** What was moved to put a character sheet back together, before each bone's own placing. */
  referencepose: optional(Schema.Array(open({ id: Schema.Finite, transform: Vector(16) }))),
  attachments: optional(
    Schema.Array(open({ name: Schema.String, parent: Schema.Finite, transform: Vector(16) })),
  ),
  blendshapes: optional(Schema.Array(PuppetBlendShape)),
  expressions: optional(Schema.Array(PuppetExpression)),
  clippingmasks: optional(Schema.Array(PuppetMask)),
  vertexislands: optional(
    Schema.Array(
      open({
        id: Schema.Finite,
        name: optional(Schema.String),
        clippingmaskid: optional(Schema.Finite),
        /** `additive` brightens what is below. */
        clippingmaskblendmode: optional(Schema.String),
      }),
    ),
  ),
  appearancegroups: optional(Schema.Array(PuppetAppearanceGroup)),
  controllers: optional(
    Schema.Array(
      open({ id: Schema.Finite, type: Schema.Finite, origin: Vector(3), angles: Vector(3) }),
    ),
  ),
  /** The chains that reach, by the places of their bones in the list. */
  iksets: optional(
    Schema.Array(
      open({
        bone: Schema.Finite,
        subbases: Schema.Array(
          open({
            bone: Schema.Finite,
            chains: Schema.Array(
              open({ endbone: Schema.Finite, joints: Schema.Array(Schema.Finite) }),
            ),
          }),
        ),
      }),
    ),
  ),
})
export type PuppetBody = typeof PuppetBody.Type

export const PuppetSource = open({
  version: Schema.Literals(['PUED0002', 'PUED0003']),
  materialbasedirectory: optional(Schema.String),
  puppet: PuppetBody,
  animations: optional(Schema.Array(PuppetAnimation)),
})
export type PuppetSource = typeof PuppetSource.Type
/** As it is in the file, and on its way between the editor and the app. */
export type PuppetSourceJson = typeof PuppetSource.Encoded

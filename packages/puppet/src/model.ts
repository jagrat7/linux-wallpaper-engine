// A model before it is written to a `.mdl` file. Layout: docs/re/formats/mdl.md

/** Draws the parts `clipped` only where the painted parts `by` are. */
export interface ModelMask {
  id: number
  /** The painted picture under materials/, without its extension. */
  texture: string
  invert: boolean
  /** Leaves the painted parts themselves out of the picture. */
  hide: boolean
  /** Brightens what is below instead of covering it. */
  additive: boolean
  clipped: number[]
  by: number[]
}

export interface ModelMesh {
  /** Material JSON, relative to the project folder. */
  material: string
  /** Three numbers per vertex. */
  positions: ArrayLike<number>
  /** Three per vertex; worked out from the triangles when left out. */
  normals?: ArrayLike<number>
  /** Two per vertex, with V counting down from the top of the picture. */
  uvs: ArrayLike<number>
  /** Three vertices per triangle, counterclockwise as seen from its front. */
  indices: ArrayLike<number>
  /** The four bones that move each vertex, and by how much of the whole. */
  joints?: ArrayLike<number>
  weights?: ArrayLike<number>
  /** Four per vertex from 0 to 1: red, green, blue and opacity. */
  colors?: ArrayLike<number>
  /** Runs of `indices` that are drawn one after another, and the bone whose priority each has. */
  parts?: { bone: number; first: number; count: number }[]
  masks?: ModelMask[]
}

export interface ModelBone {
  name: string
  /** The bone it hangs on, which comes before it, or -1. */
  parent: number
  /** 4×4 and relative to its parent, with its place in elements 12 to 14. */
  matrix: ArrayLike<number>
  /** How it swings on its own: JSON the renderer reads, or empty. */
  physics?: string
}

/** What the end of a chain reaches for (`kind` 0), or bends towards (1). */
export interface ModelController {
  bone: number
  kind: number
  matrix: ArrayLike<number>
}

/** Bones that move together, from the one that stays in place to the one that reaches. */
export interface ModelChain {
  joints: number[]
  /** Its length when straight. */
  length: number
  rope: boolean
  stretch: boolean
}

/** Ties a bone to another, by an amount each clip sets. */
export interface ModelRule {
  bone: number
  target: number
  /** Only its place, not how it is turned. */
  placeOnly: boolean
}

export interface ModelClip {
  id: number
  name: string
  mode: 'loop' | 'mirror' | 'single'
  fps: number
  /** The number of the last frame. */
  frames: number
  /** Per bone and per frame from 0: place, turn (radians about X, Y and Z) and scale, nine numbers. */
  tracks: ArrayLike<number>[]
  /** Bones another clip may move, as this one leaves them alone. */
  disabled?: boolean[]
  /** Like `tracks`, for each controller. */
  controllers?: ArrayLike<number>[]
  /** One number per frame for each rule. */
  rules?: ArrayLike<number>[]
  /** One number per frame for each bone: how opaque its part of the picture is. */
  alphas?: ArrayLike<number>[]
  /** Added to the bones' priorities, per frame. */
  priorities?: ArrayLike<number>[]
  /** One number per frame for the shapes it blends to, by their place in `morphs`. */
  morphs?: { morph: number; weights: ArrayLike<number> }[]
  events?: { seconds: number; payload: string }[]
}

/** Another placing of some of the first mesh's vertices. */
export interface ModelMorph {
  id: number
  name: string
  /** By vertex: how far it moves on X, Y and Z, and how opaque it gets. */
  vertices: ReadonlyMap<number, readonly [number, number, number, number]>
  /** Only near this bone, or along its X axis: less from `start` to `end` pixels away. */
  near?: { bone: number; axis: boolean; start: number; end: number }
}

export interface ModelData {
  meshes: ModelMesh[]
  bones?: ModelBone[]
  controllers?: ModelController[]
  chains?: ModelChain[]
  rules?: ModelRule[]
  /** Per bone; parts of higher ones are drawn over those of lower ones. */
  priorities?: number[]
  attachments?: { bone: number; name: string; matrix: ArrayLike<number> }[]
  clips?: ModelClip[]
  morphs?: ModelMorph[]
  /** Where the bones were before the pose the puppet is drawn in, and the vertices. */
  unposed?: { matrices: ArrayLike<number>[]; positions: ArrayLike<number> }
  /** A flat picture its bones bend, rather than a 3D model. */
  puppet?: boolean
}

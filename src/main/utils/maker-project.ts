import { createHash } from 'node:crypto'
import { existsSync, rmSync } from 'node:fs'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import {
  MAKER_BLEND_TIME,
  MAKER_BEND_MODES,
  MAKER_HANDLE_MODES,
  PARTICLE_SCRIPT_KEYS,
  type ScriptConsole,
  MAKER_DOCUMENT_FILE,
  MAKER_DOCUMENT_VERSION,
  MAKER_EFFECTS,
  MAKER_FRAME_HEADER_BYTES,
  MAKER_LIGHT_DEFAULTS,
  MAKER_MODELS,
  MAKER_POINTER_SAMPLE_BYTES,
  MAKER_PREVIEW_FPS,
  MAKER_PREVIEW_SIDE,
  MAKER_ZOOMED_PREVIEW_SIDE,
  MAKER_MASK_DIR,
  MAKER_PARTICLE_PRESETS,
  MAKER_PICTURE_MATERIAL,
  MAKER_SURFACE_MAPS,
  MAKER_TEXT_PADDING,
  MAKER_PARTICLE_VALUES,
  MAKER_PROJECT_PREFIX,
  MAKER_HDR_OPTIONS,
  findMakerEffect,
  makerLayerEffects,
  isMakerComposition,
  isMakerLayerTurnable,
  isMakerPropertyActive,
  makerBindingName,
  makerEffectValue,
  makerRig,
  nextMakerId,
  MakerDocument,
  MakerDraft,
  MakerProjectId,
  type MakerBinding,
  type MakerEffectFile,
  type MakerEffectInstance,
  type MakerLayer,
  type MakerModelName,
  type MakerProject,
  type MakerRig,
  type MakerSceneSettings,
  type MakerSnapshot,
  type MakerTextureSource,
  type MakerValue,
} from '@wallpaperx/contracts/maker'
import {
  DEFAULT_TIMING,
  sampleKeys,
  type MakerAnimation,
  type MakerTiming,
  type MakerKey,
  type MakerPlayhead,
  curveKeys,
  playbackFrame,
} from '@wallpaperx/contracts/maker-animation'
import { type MakerParticleLinks } from '@wallpaperx/contracts/maker-particles'
import { movableParticlePoints } from '@wallpaperx/maker-particles'
import { PROPERTY_LAYOUT_TYPES, WALLPAPER_LANGUAGES } from '@wallpaperx/contracts/wallpaper'
import {
  MAKER_CAMERA_FOV,
  MAKER_DEFAULT_PLACE,
  type MakerCameraPose,
  type MakerVector,
} from '@wallpaperx/contracts/maker-space'
import { makerSceneSections, placePoint } from '@wallpaperx/maker-space'
import {
  followedPath,
  followPose,
  pathAt,
  pathHandles,
  pathLayer,
  pathProperty,
} from '@wallpaperx/maker-path'
import { Schema } from 'effect'
import type { ChildProcess } from 'node:child_process'
import { Duplex } from 'node:stream'
import {
  attachScripts,
  scripted,
  LIVE_LAYER,
  vector,
  scriptConsoles,
  collectScriptOutput,
} from './maker-scripts'
import { hostExecFileAsync, hostSpawn } from './host'
import {
  isJson,
  mergeProject,
  mergeScene,
  readOriginal,
  type MakerManifests,
  type MakerOriginal,
} from './maker-source'
import {
  particleSystemFile,
  particleSystemFiles,
  writeParticleSheet,
  type ParticleSheetFile,
} from './maker-particles'
import { projectSettings } from './maker-properties'
import { parseProjectProperties } from './wallpaper-properties'
import type { MakerMotion } from '@wallpaperx/contracts/maker-motion'
import {
  applyMaterials,
  materialPatches,
  spriteFields,
  spriteMaterial,
  spritePass,
  type MaterialPatch,
} from './maker-material'
import { motionName, motionSource } from './maker-motion'
import { lightCounts, lightFields } from './maker-light'
import {
  cameraFields,
  cameraPathFile,
  cameraPaths,
  lookFrom,
  placeFields,
  toRadians,
} from './maker-space'
import { writeMdl } from './mdl-writer'
import { skeletonFile, skeletonModel, skeletonRig } from './skeleton'
import { joinChannels } from './tex'

// ── Scene generation (pure) ────────────────────────────────────────────────
//
// The shapes below follow what the Wallpaper Engine 2.8.52 editor wrote for the same actions
// (docs/re/live-editor.md): file names, the model and material per image, ids, key order and
// value encodings. Where the installed renderer needs something else, a comment says so.

/** A file the maker writes itself, relative to the project folder. */
export interface MakerFile {
  path: string
  data: string | Buffer
}

/** A file copied from the Wallpaper Engine assets directory. */
export interface MakerCopy {
  from: string
  to: string
  /** Rewrites a particle definition for one layer: its projection, and its children's folder. */
  particle?: { folder: string; perspective: boolean }
}

/** A picture's surface map, put together from the masks of its channels (`MAKER_SURFACE_MAPS`). */
export interface MakerSurface {
  /** The texture to write, by its stem under materials/. */
  to: string
  /** The texture each channel is read from, if it has one. */
  channels: Array<string | null>
}

export interface MakerBuild {
  files: MakerFile[]
  surfaces: MakerSurface[]
  copies: MakerCopy[]
  /** How a particle system's own pictures are cut into frames. */
  sheets: ParticleSheetFile[]
  usesDepthShader: boolean
  /** It was made elsewhere, with effect files of its own its scene counts on. */
  opened: boolean
  materials: MaterialPatch[]
}

export const MAKER_PREVIEW_FILE = 'preview.jpg'
/** The picture that shows a project: the author's, else the one drawn of it, which replaces no file of an opened wallpaper or web page. */
export const previewFile = ({ preview, source, media }: MakerDocument) =>
  preview ?? (source || media ? `wpx-${MAKER_PREVIEW_FILE}` : MAKER_PREVIEW_FILE)

/** What the editor writes next to an imported picture; its compiler reads it to rebuild the .tex. */
export const MAKER_TEXTURE_SETTINGS = {
  bleedtransparentcolors: true,
  clampuvs: true,
  format: 'rgba8888',
  halfmip: true,
  nonpoweroftwo: true,
}

// How a picture's material draws, whatever its shader
const flatPass = (space: boolean) => ({
  blending: 'translucent',
  cullmode: 'nocull',
  // In a 3D scene what is nearer covers it
  depthtest: space ? 'enabled' : 'disabled',
  depthwrite: 'disabled',
})

// Keys in alphabetical order at every level, as the editor saves them
const sorted = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(sorted)
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(
    Object.entries(value)
      .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, entry]) => [key, sorted(entry)]),
  )
}

export const makerJson = (value: unknown) => `${JSON.stringify(sorted(value), null, '\t')}\n`

/**
 * A unit-range colour as the editor writes one, every channel with decimals. The installed
 * renderer reads a colour without a decimal point, such as `1 1 1`, as 0-255 channels, so
 * white text drew black.
 */
const unitColor = (color: string) =>
  vector(
    ...color
      .trim()
      .split(/\s+/)
      .map((channel) => Number(channel) || 0),
  )

const WHITE = unitColor('1 1 1')

/**
 * The installed renderer splits a text value on ASCII spaces and reads it as a vector, so a
 * caption with a space draws nothing. It draws a tab as a blank of the same width, and reads
 * text byte by byte, so a no-break space or any other non-ASCII stand-in comes out as garbage.
 */
const captionText = (text: string) => text.replaceAll(' ', '\t')

// A literal, or the `{ user, value }` wrapper when a user property drives the field
const bound = (value: MakerValue, binding: MakerBinding | undefined, known: ReadonlySet<string>) =>
  binding && known.has(makerBindingName(binding)) ? { user: binding, value } : value

/** What a slot shows in place of its own texture, if that is still among the wallpaper's settings. */
const textureSource = (
  binding: MakerBinding | undefined,
  known: ReadonlySet<string>,
): MakerTextureSource | undefined =>
  binding &&
  (typeof binding === 'string' || !('condition' in binding)) &&
  (known.has(makerBindingName(binding)) || makerBindingName(binding).startsWith('$media'))
    ? binding
    : undefined

/** Every scene option as scene.json's `general` block writes it, defaults included. */
function sceneOptions(
  scene: MakerSceneSettings | undefined,
  known: ReadonlySet<string>,
  space: boolean,
  /** Whether HDR can change while the wallpaper runs; else it is written as plain values. */
  followsHdr: boolean,
) {
  const settings = scene ?? { values: {} }
  const options = makerSceneSections(space).flatMap(({ toggle, options }) => [
    ...(toggle ? [toggle] : []),
    ...options,
  ])
  return Object.fromEntries(
    options.map((option) => {
      const value = makerEffectValue(settings, option)
      const written = option.control === 'color' ? unitColor(String(value)) : value
      if (!followsHdr && MAKER_HDR_OPTIONS.includes(option.key)) return [option.key, written]
      return [
        option.key,
        scripted(bound(written, settings.bindings?.[option.key], known), settings, option.key),
      ]
    }),
  )
}

/** The seconds a preview is at. A plain number counts frames of the document's clock. */
const playheadSeconds = (frame: MakerPlayhead | undefined, timing: MakerTiming) =>
  typeof frame === 'number' ? frame / timing.fps : (frame?.seconds ?? 0)

/** Write native channels on disk, or their sampled values for the editable preview. */
function animate(
  target: Record<string, unknown>,
  owner: Pick<MakerEffectInstance, 'tracks' | 'animations'>,
  property: string,
  fallback: MakerValue,
  timing: MakerTiming,
  frame?: MakerPlayhead,
  convert = (value: number, _axis: number) => value,
) {
  const { tracks, animations } = owner
  if (!tracks) return
  const settings = animations?.[property]
  const clock = settings?.timing ?? timing
  const relative = settings?.relative
  const offset = (value: number, axis: number) =>
    convert(value, axis) - (relative ? convert(0, axis) : 0)
  const raw = target[property] ?? fallback
  // An exposed user property owns the value until the binding is removed.
  if (typeof raw !== 'number' && typeof raw !== 'string' && typeof raw !== 'boolean') return
  const components = typeof raw === 'string' ? raw.trim().split(/\s+/).map(Number) : [Number(raw)]
  const channels = components.map((_, axis) => {
    const input = tracks[property + '.' + axis] ?? []
    const keys =
      clock.wraploop && clock.mode === 'loop' ? input.filter((k) => k.frame < clock.length) : input
    // Hold a boolean until its key. Native float channels otherwise turn 1 to 0
    // immediately after the first key, when the renderer converts them to integers.
    if (property !== 'visible') return keys
    const held = keys.flatMap((key, i) =>
      i && keys[i - 1].value !== key.value
        ? [{ frame: key.frame - 0.01, value: keys[i - 1].value }, key]
        : [key],
    )
    const last = keys.at(-1)
    if (clock.wraploop && last && last.value !== keys[0].value) {
      held.push({ frame: (keys[0].frame || clock.length) - 0.01, value: last.value })
      held.sort((a, b) => a.frame - b.frame)
    }
    return held
  })
  if (!channels.some((keys) => keys.length)) return
  if (frame !== undefined) {
    const elapsed = playheadSeconds(frame, timing) * clock.fps
    const end = typeof frame === 'number' || frame.end
    const at =
      end && Math.abs(elapsed - clock.length) < 1e-7 ? clock.length : playbackFrame(elapsed, clock)
    const values = components.map((base, axis) => {
      if (!channels[axis].length) return base
      const value = sampleKeys(curveKeys(channels[axis], clock), at, 0)
      return offset(value, axis) + (relative ? base : 0)
    })
    target[property] =
      values.length === 1
        ? property === 'visible'
          ? Math.trunc(values[0])
          : values[0]
        : vector(...values)
    return
  }
  const animation: Record<string, unknown> = {
    // A renderer that doesn't know shared animations plays this copy of the timing
    options: { ...clock },
    ...(settings?.shared && { scope: 'global', globalanimation: settings.shared }),
    ...(relative && { relative }),
  }
  channels.forEach((keys, axis) => {
    const samples = keys.length ? keys : [{ frame: 0, value: relative ? 0 : components[axis] }]
    animation['c' + axis] = samples.map((key) => ({
      frame: key.frame,
      value: keys.length ? offset(key.value, axis) : key.value,
      // The 2.9 editor disables both handles for constant-speed traversal. Linux
      // currently uses its default easing for disabled handles, so use zero length.
      back: {
        enabled: !key.linear || property !== 'pathprogress',
        x: key.linear && property !== 'pathprogress' ? 0 : -2 * (key.incoming ?? 0.5),
        y: 0,
      },
      front: {
        enabled: !key.linear || property !== 'pathprogress',
        x: key.linear && property !== 'pathprogress' ? 0 : 2 * (key.outgoing ?? 0.5),
        y: 0,
      },
    }))
  })
  target[property] = { value: raw, animation }
}

/** Add events and links to the wrappers that made it into the scene. Bindings or a hidden layer can suppress one. */
function finishAnimations(
  owner: Pick<MakerEffectInstance, 'animations'>,
  targets: Record<string, unknown>[],
) {
  if (!owner.animations) return
  const options = (key: string) =>
    targets.flatMap((target) => {
      const wrapper = target[key]
      if (!wrapper || typeof wrapper !== 'object' || !('animation' in wrapper)) return []
      const { options } = wrapper.animation as {
        options: MakerTiming & {
          children?: { key: string }[]
          parent?: { key: string }
          events?: MakerAnimation['events']
        }
      }
      return [options]
    })
  for (const [key, { events }] of Object.entries(owner.animations)) {
    // An effect value in several passes would run its events once for each
    const [clock] = options(key)
    if (clock && events?.length) clock.events = events
  }
  for (const [child, { parent }] of Object.entries(owner.animations)) {
    if (!parent || parent === child || owner.animations[parent]?.parent) continue
    const parents = options(parent)
    const children = options(child)
    if (!parents.length || !children.length) continue
    for (const clock of parents) {
      if (!clock.children?.some((item) => item.key === child))
        (clock.children ??= []).push({ key: child })
    }
    for (const clock of children) clock.parent = { key: parent }
  }
}

/**
 * Gives effect passes whose id is taken another. A pass takes the ids after its effect's, and an
 * effect that was given more passes since would run into the next one's.
 */
function separatePasses(objects: Record<string, unknown>[]) {
  const effects = objects.flatMap(
    (object) => (object.effects ?? []) as { id: number; passes: { id: number }[] }[],
  )
  const used = new Set([...objects, ...effects].map(({ id }) => Number(id)))
  let free =
    Math.max(0, ...used, ...effects.flatMap(({ passes }) => passes.map(({ id }) => id))) + 1
  for (const pass of effects.flatMap(({ passes }) => passes)) {
    if (used.has(pass.id)) pass.id = free++
    used.add(pass.id)
  }
  return objects
}

function effectObject(
  instance: MakerEffectInstance,
  own: MakerDocument['effects'],
  known: ReadonlySet<string>,
  timing: MakerTiming,
  frame?: MakerPlayhead,
) {
  const definition = findMakerEffect(instance.effect, own)
  if (!definition) {
    if (!instance.file) return null
    const visible = bound(instance.visible, instance.bindings?.visible, known)
    return {
      file: instance.file,
      id: instance.id,
      visible: scripted(visible, instance, 'visible'),
      passes: [],
    }
  }

  // One override block per material pass, in pass order. The editor writes every value of
  // the branch the combos select, not only the changed ones, and combos only once changed
  const passes = definition.passes.map((pass, passIndex) => {
    const combos: Record<string, number> = {}
    const constantshadervalues: Record<string, unknown> = {}
    const textures: Array<string | null> = [...(pass.textures ?? [])]
    const usertextures: Array<MakerTextureSource | null> = []
    for (const property of definition.properties) {
      if (!property.passes.includes(passIndex)) continue
      if (property.target === 'combo') {
        const value = instance.values[property.key]
        if (value !== undefined) combos[property.key] = Number(value)
      } else if (property.control === 'texture') {
        if (!isMakerPropertyActive(instance, definition, property)) continue
        const value = instance.values[property.key]
        const source = textureSource(instance.bindings?.[property.key], known)
        if (source) {
          while (usertextures.length <= property.slot) usertextures.push(null)
          usertextures[property.slot] = source
          if (property.combo) combos[property.combo] = 1
        }
        if (typeof value !== 'string' || value.length === 0) continue
        while (textures.length <= property.slot) textures.push(null)
        textures[property.slot] = value
        if (property.combo) combos[property.combo] = 1
      } else if (isMakerPropertyActive(instance, definition, property)) {
        const { key } = property
        constantshadervalues[key] = bound(
          makerEffectValue(instance, property),
          instance.bindings?.[key],
          known,
        )
        animate(constantshadervalues, instance, key, property.default, timing, frame)
        constantshadervalues[key] = scripted(constantshadervalues[key], instance, key)
      }
    }
    return {
      ...(Object.keys(combos).length > 0 && { combos }),
      ...(Object.keys(constantshadervalues).length > 0 && { constantshadervalues }),
      // Pass ids follow the effect's own
      id: instance.id + 1 + passIndex,
      ...(textures.some((texture) => texture !== null) && { textures }),
      ...(usertextures.length > 0 && { usertextures }),
    }
  })

  if (frame === undefined)
    finishAnimations(
      instance,
      passes.map((pass) => pass.constantshadervalues ?? {}),
    )
  return {
    file: `effects/${definition.id}/effect.json`,
    id: instance.id,
    name: '',
    passes,
    visible: scripted(
      bound(instance.visible, instance.bindings?.visible, known),
      instance,
      'visible',
    ),
  }
}

// The editor's Y runs down and scene.json's runs up, which reverses turns about X and Z
const layerAngles = ({
  tiltX = 0,
  tiltY = 0,
  rotation = 0,
}: {
  tiltX?: number
  tiltY?: number
  rotation?: number
}) => {
  const radians = [-tiltX, tiltY, -rotation].map((degrees) => (degrees * Math.PI) / 180)
  return vector(...radians)
}

const turnAngle = (degrees: number, axis: number) =>
  ((axis === 1 ? degrees : -degrees) * Math.PI) / 180

// A preset may be shared by two emitters with different projections, so each gets its own files
const particleFolder = (id: number, perspective: boolean) =>
  `particles/wpx-${id}-${perspective ? 'deep' : 'flat'}`

/** The animations a puppet or 3D model plays, as scene.json lists them. */
const animationLayers = (rig?: MakerRig, motion?: MakerMotion, native = false) =>
  rig?.animations.length
    ? {
        animationlayers: rig.animations.map((animation) => ({
          id: animation.id,
          rate: animation.rate,
          blend: animation.blend,
          additive: animation.additive,
          ...motionSource(animation, native),
          ...((animation.blendIn || animation.blendOut) && {
            blendin: animation.blendIn ?? false,
            blendout: animation.blendOut ?? false,
            blendtime: animation.blendTime ?? MAKER_BLEND_TIME,
          }),
          name: motionName(rig, animation, native ? undefined : motion),
          visible: true,
        })),
      }
    : {}

/** Wallpaper Engine's post-processing layer and its full composition layer. */
const COVER_MODELS = { screen: 'fullscreenlayer', canvas: 'projectlayer' }
type Kind<K extends MakerLayer['kind']> = Extract<MakerLayer, { kind: K }>

/** Wallpaper Engine's own layer models; in a 3D scene, those that what is nearer covers. */
const utilModel = (name: string, space: boolean) =>
  `models/util/${name}${space ? '_depthtest' : ''}.json`

/** Places a model on a 2D scene's canvas: by its size in pixels, `x` and `y` being its group's corner. */
function flatModel(
  object: Record<string, unknown>,
  layer: Kind<'model'>,
  y: number,
  x: number,
  timing: MakerTiming,
  frame?: MakerPlayhead,
) {
  const [pitch, yaw, roll] = layer.rotation.map(toRadians)
  const scale = layer.size / layer.extent
  Object.assign(object, {
    origin: vector(layer.origin[0] - x, y - layer.origin[1], layer.depth ?? 0),
    // Clockwise about Z, like a picture's rotation
    angles: vector(pitch, yaw, -roll),
    scale: vector(scale, scale, scale),
  })
  animate(object, layer, 'origin', 0, timing, frame, (v, axis) =>
    axis === 0 ? v - x : axis === 1 ? y - v : v,
  )
  animate(object, layer, 'angles', 0, timing, frame, (v, axis) => toRadians(axis === 2 ? -v : v))
  // One size keys all three axes
  const sizes = layer.tracks?.['scale.0']
  if (!sizes) return
  const tracks = { 'scale.0': sizes, 'scale.1': sizes, 'scale.2': sizes }
  animate(object, { ...layer, tracks }, 'scale', 0, timing, frame, (v) => v / layer.extent)
}

/** Places a light on a 2D scene's canvas. */
function flatLight(
  object: Record<string, unknown>,
  layer: Kind<'light'>,
  y: number,
  x: number,
  timing: MakerTiming,
  frame?: MakerPlayhead,
) {
  const { direction, tilt } = { ...MAKER_LIGHT_DEFAULTS, ...layer }
  object.origin = vector(layer.origin[0] - x, y - layer.origin[1], layer.depth)
  animate(object, layer, 'origin', 0, timing, frame, (v, axis) =>
    axis === 0 ? v - x : axis === 1 ? y - v : v,
  )
  if (layer.shape === 'point') return
  // A light points along its own X. Clockwise about Z, like a picture's rotation
  object.angles = vector(0, layer.shape === 'tube' ? 0 : toRadians(tilt), toRadians(-direction))
  animate(object, layer, 'angles', 0, timing, frame, (v, axis) => toRadians(axis === 2 ? -v : v))
}

/**
 * Where a layer is from the point of a puppet it moves with, as scene.json places it: along the
 * point's own axes, with Y up. It takes on how the puppet is turned and sized, so `turn` and
 * `scale` are what its own must make up for. Null when that puppet or point is gone.
 */
export function attachedPlace(
  layer: MakerLayer,
  layers: readonly MakerLayer[],
): { origin: [number, number]; turn: number; scale: [number, number] } | null {
  const attach = 'attach' in layer ? layer.attach : undefined
  const puppet = layers.find(({ id }) => id === attach?.layer)
  if (puppet?.kind !== 'image') return null
  const point = puppet.puppet?.points?.find(({ name }) => name === attach?.point)
  if (!point) return null
  const turn = (degrees: number, [x, y]: readonly [number, number]): [number, number] => {
    const [cos, sin] = [Math.cos, Math.sin].map((part) => part((degrees * Math.PI) / 180))
    return [cos * x - sin * y, sin * x + cos * y]
  }
  const rotation = puppet.rotation ?? 0
  const [px, py] = turn(rotation, [
    (point.place[0] - puppet.size[0] / 2) * puppet.scale[0],
    (point.place[1] - puppet.size[1] / 2) * puppet.scale[1],
  ])
  const away = turn(-rotation, [
    layer.origin[0] - puppet.origin[0] - px,
    layer.origin[1] - puppet.origin[1] - py,
  ])
  const scale: [number, number] = [puppet.scale[0] || 1, puppet.scale[1] || 1]
  const [x, y] = turn(-point.angle, [away[0] / scale[0], away[1] / scale[1]])
  return { origin: [x, -y], turn: rotation + point.angle, scale }
}

function layerObject(
  layer: MakerLayer,
  known: ReadonlySet<string>,
  groups: ReadonlyMap<number, MakerLayer>,
  canvas: Pick<MakerDocument, 'width' | 'height' | 'effects'>,
  timing: MakerTiming,
  frame?: MakerPlayhead,
  modelStem?: string,
  native = false,
  space = false,
  attached: ReturnType<typeof attachedPlace> = null,
): Record<string, unknown> | null {
  const { height } = canvas
  // The editor leaves out fields at their defaults; a hidden or bound `visible` is not one. A
  // layer hidden in the editor stays hidden whichever dropdown choice is picked
  const shownWhen = layer.bindings?.visible
  const visible = bound(layer.visible, layer.visible ? shownWhen : undefined, known)
  const depth = 'parallaxDepth' in layer ? layer.parallaxDepth : undefined
  // The editor counts Y down from the top of the canvas and scene.json counts it up from the
  // bottom. A layer in a group sits relative to it, and the renderer adds the group's origin back
  const parent = 'parent' in layer ? layer.parent : undefined
  const group = parent === undefined ? undefined : groups.get(parent)
  const [x, y] = group?.origin ?? [0, height]
  // Wallpaper Engine picks the camera layer by layer, so a composition's has to be set on the
  // layers in it too
  const perspective =
    !space &&
    ((layer.kind !== 'particle' && 'perspective' in layer && layer.perspective) ||
      (group?.kind === 'image' && group.perspective))
  // What a layer on a puppet's point takes on from it is taken off again
  const taken = attached ?? { turn: 0, scale: [1, 1] }
  const turnable = isMakerLayerTurnable(layer)
  const own = (turnable && layer.scale) || [1, 1]
  const scale = turnable && ([own[0] / taken.scale[0], own[1] / taken.scale[1]] as const)
  const rotation = turnable ? (layer.rotation ?? 0) - taken.turn : 0
  const base = {
    disablepropagation: false,
    id: layer.id,
    name: layer.name,
    ...(layer.locked && { locktransforms: true }),
    origin: attached
      ? vector(...attached.origin, 0)
      : vector(layer.origin[0] - x, y - layer.origin[1], 0),
    ...(group && { parent }),
    ...(attached &&
      'attach' in layer && { parent: layer.attach?.layer, attachment: layer.attach?.point }),
    ...(scale && (scale[0] !== 1 || scale[1] !== 1) && { scale: vector(...scale, 1) }),
    ...(turnable &&
      (layer.tiltX || layer.tiltY || rotation) && { angles: layerAngles({ ...layer, rotation }) }),
    ...(perspective && { perspective }),
    ...(depth && (depth[0] !== 1 || depth[1] !== 1) && { parallaxDepth: vector(...depth) }),
    ...(visible !== true && { visible }),
    ...(space && placeFields(layer.place)),
  }

  const effects = makerLayerEffects(layer).flatMap(
    (instance) => effectObject(instance, canvas.effects, known, timing, frame) ?? [],
  )

  if ('tracks' in layer) {
    const apply = (
      key: string,
      value: MakerValue,
      convert?: (value: number, axis: number) => number,
    ) => animate(base, layer, key, value, timing, frame, convert)
    if ((turnable || space) && !attached)
      apply(
        'origin',
        base.origin,
        space ? undefined : (v, axis) => (axis === 0 ? v - x : axis === 1 ? y - v : v),
      )
    if ((layer.kind === 'image' || layer.kind === 'solid') && layer.visible) apply('visible', true)
    if (turnable && layer.kind !== 'group' && layer.kind !== 'text')
      apply('parallaxDepth', vector(1, 1))
    if (turnable || space) {
      apply('scale', vector(1, 1, 1), (value, axis) => value / (taken.scale[axis] ?? 1))
      apply(
        'angles',
        vector(0, 0, 0),
        space
          ? toRadians
          : (degrees, axis) => turnAngle(axis === 2 ? degrees - taken.turn : degrees, axis),
      )
    }
    if (layer.kind === 'group' && frame === undefined) finishAnimations(layer, [base])
  }
  if (layer.kind === 'image') {
    const alpha = bound(layer.alpha ?? 1, layer.bindings?.alpha, known)
    const color = layer.color === undefined ? WHITE : unitColor(layer.color)
    const image = {
      ...base,
      ...(alpha !== 1 && { alpha }),
      ...((layer.brightness ?? 1) !== 1 && { brightness: layer.brightness }),
      ...(color !== WHITE && { color }),
      ...(layer.colorBlendMode && { colorBlendMode: layer.colorBlendMode }),
      ...animationLayers(layer.puppet ?? (layer.skeleton && skeletonRig(layer.skeleton))),
      ...(effects.length > 0 && { effects }),
      image:
        layer.model ??
        (!isMakerComposition(layer)
          ? `models/${modelStem}.json`
          : layer.covers
            ? `models/util/${COVER_MODELS[layer.covers]}.json`
            : utilModel('composelayer', space)),
      size: vector(layer.size[0], layer.size[1]),
      ...(layer.covers && {
        origin: vector(canvas.width / 2, canvas.height / 2, 0),
        size: vector(canvas.width, canvas.height),
        parallaxDepth: vector(0, 0),
      }),
    }
    animate(image, layer, 'alpha', 1, timing, frame)
    animate(image, layer, 'brightness', 1, timing, frame)
    animate(image, layer, 'color', WHITE, timing, frame)
    if (frame === undefined) finishAnimations(layer, [image])
    return image
  }

  if (layer.kind === 'solid') {
    const solid = {
      ...base,
      ...(layer.alpha !== undefined && { alpha: bound(layer.alpha, layer.bindings?.alpha, known) }),
      image: modelStem === undefined ? utilModel('solidlayer', space) : `models/${modelStem}.json`,
      size: vector(...layer.size),
      color: unitColor(layer.color),
    }
    animate(solid, layer, 'alpha', 1, timing, frame)
    animate(solid, layer, 'color', WHITE, timing, frame)
    if (frame === undefined) finishAnimations(layer, [solid])
    return solid
  }

  if (layer.kind === 'camera') {
    const camera = {
      ...base,
      // A 2D scene's camera is where it is off the middle of the canvas, with Y up
      ...(!space && { origin: vector(...layer.origin, 0) }),
      ...cameraFields(layer),
    }
    if (!space) animate(camera, layer, 'origin', 0, timing, frame)
    animate(camera, layer, 'fov', layer.fov, timing, frame)
    animate(camera, layer, 'zoom', layer.zoom, timing, frame)
    if (frame === undefined) finishAnimations(layer, [camera])
    return camera
  }

  if (layer.kind === 'sprite') {
    // Only a 3D scene has sprites
    if (!space) return null
    const sprite = {
      ...base,
      ...spriteFields(layer),
      color: unitColor(layer.color),
      alpha: layer.alpha,
    }
    for (const field of ['size', 'alpha'] as const) animate(sprite, layer, field, 1, timing, frame)
    animate(sprite, layer, 'color', WHITE, timing, frame)
    if (frame === undefined) finishAnimations(layer, [sprite])
    return sprite
  }

  if (layer.kind === 'model') {
    const model = {
      ...base,
      ...animationLayers(layer.rig, layer.motion, native),
      ...(layer.motion && !native && { lwemotion: layer.motion }),
      ...(layer.rootMotion === false && { rootmotion: false }),
      ...(layer.castShadow === false && { castshadow: false }),
      model: layer.model,
    }
    if (!space) flatModel(model, layer, y, x, timing, frame)
    if (frame === undefined) finishAnimations(layer, [model])
    return model
  }

  if (layer.kind === 'light') {
    const { cone, length } = { ...MAKER_LIGHT_DEFAULTS, ...layer }
    const light = {
      ...base,
      light: `l${layer.shape}`,
      color: unitColor(layer.color),
      intensity: layer.intensity,
      radius: layer.radius,
      ...(layer.shape === 'spot' && { innercone: cone[0], outercone: cone[1] }),
      ...(layer.shape === 'tube' && { controlpoint: vector(length, 0, 0) }),
      ...lightFields(layer),
    }
    if (!space) flatLight(light, layer, y, x, timing, frame)
    animate(light, layer, 'color', WHITE, timing, frame)
    animate(light, layer, 'intensity', 1, timing, frame)
    animate(light, layer, 'radius', 1, timing, frame)
    animate(light, layer, 'innercone', cone[0], timing, frame)
    animate(light, layer, 'outercone', cone[1], timing, frame)
    if (frame === undefined) finishAnimations(layer, [light])
    return light
  }

  if (layer.kind === 'path') {
    // Unlike a layer's origin these values are relative to the path, including the handles.
    const keyed: Record<string, unknown> = {}
    const read = (id: number, side: 'position' | 'incoming' | 'outgoing', at: [number, number]) => {
      const name = pathProperty(id, side)
      const value = vector(at[0], -at[1], 0)
      keyed[name] = value
      animate(keyed, layer, name, value, timing, frame, (v, axis) => (axis ? -v : v))
      return () => ({ [side]: keyed[name] })
    }
    const points = layer.points.map(({ id, mode, position }, index) => {
      const manual = mode === 'Mirror' || mode === 'Independent'
      const { incoming, outgoing } = pathHandles(layer, index)
      const values = [
        read(id, 'position', position),
        ...(manual ? [read(id, 'incoming', incoming), read(id, 'outgoing', outgoing)] : []),
      ]
      return { id, mode: MAKER_HANDLE_MODES.indexOf(mode), values }
    })
    if (frame === undefined) finishAnimations(layer, [keyed])
    return {
      ...base,
      solid: false,
      scale: vector(...(layer.scale ?? [1, 1]), 1),
      angles: layerAngles(layer),
      pathquality: layer.quality,
      path: {
        closed: layer.closed,
        points: points.map(({ values, ...point }) =>
          Object.assign(point, ...values.map((value) => value())),
        ),
      },
    }
  }

  if (layer.kind === 'group' || layer.kind === 'kept') return base

  if (layer.kind === 'sound') {
    // The renderer plays a sound whatever its `visible` says, so a muted one is left out
    if (!layer.visible && layer.source === undefined) return null
    return {
      ...base,
      playbackmode: layer.pause ? 'random' : layer.loop ? 'loop' : 'single',
      ...(layer.pause && { mintime: layer.pause[0], maxtime: layer.pause[1] }),
      sound: [layer.sound, ...(layer.more ?? [])],
      ...(layer.startSilent && { startsilent: true }),
      ...(layer.spatial && {
        spatialization: true,
        attenuation: layer.spatial.attenuation,
        mindistance: layer.spatial.near,
      }),
      volume: layer.volume,
    }
  }

  if (layer.kind === 'text') {
    const text = {
      ...base,
      ...(layer.alpha !== undefined && { alpha: bound(layer.alpha, layer.bindings?.alpha, known) }),
      color: bound(unitColor(layer.color), layer.bindings?.color, known),
      ...(effects.length > 0 && { effects }),
      // The editor's default is `systemfont_arial`, which only resolves on Windows; a font
      // from the assets directory draws in both
      font: layer.font,
      anchor: layer.anchor ?? 'none',
      backgroundcolor: unitColor(layer.background ?? '0 0 0'),
      blockalign: layer.justify ?? false,
      horizontalalign: layer.horizontalAlign ?? 'center',
      limitrows: layer.maxRows !== undefined,
      limituseellipsis: layer.useEllipsis ?? false,
      limitwidth: layer.maxWidth !== undefined,
      maxrows: layer.maxRows ?? 1,
      maxwidth: layer.maxWidth ?? 500,
      opaquebackground: layer.background !== undefined,
      // The editor writes a two-component string here ("32.00000 32.00000"); the installed
      // renderer aborts on anything but a number, which the editor's own older projects use. An
      // export is in the library too, so it has a number as well
      padding: layer.padding ?? MAKER_TEXT_PADDING,
      pointsize: layer.pointSize,
      spacing: vector(...(layer.spacing ?? ([0, 0] as const))),
      text: bound(
        native || layer.scripts?.text?.trim() ? layer.text : captionText(layer.text),
        layer.bindings?.text,
        known,
      ),
      verticalalign: layer.verticalAlign ?? 'center',
      // Smooth font scaling, which the font effects are part of
      ...((layer.smooth || layer.outline || layer.blur !== undefined || layer.shadow) && {
        msdf: true,
      }),
      ...(layer.outline && {
        outline: true,
        outlinecolor: unitColor(layer.outline.color),
        outlinethickness: layer.outline.thickness,
      }),
      ...(layer.blur !== undefined && { blur: true, blursize: layer.blur }),
      ...(layer.shadow && {
        dropshadow: true,
        dropshadowcolor: unitColor(layer.shadow.color),
        dropshadowoffset: vector(...layer.shadow.offset),
        dropshadowopacity: layer.shadow.opacity,
        dropshadowsize: layer.shadow.size,
      }),
    }
    animate(text, layer, 'alpha', 1, timing, frame)
    animate(text, layer, 'pointsize', layer.pointSize, timing, frame)
    animate(text, layer, 'color', WHITE, timing, frame)
    if (frame === undefined) finishAnimations(layer, [text])
    return text
  }

  const preset = MAKER_PARTICLE_PRESETS.find((candidate) => candidate.id === layer.preset)
  if (!preset && !layer.file && !layer.system) return null
  const { color, ...numbers } = layer.overrides ?? {}
  const tint = color === undefined ? WHITE : unitColor(color)
  const instanceoverride: Record<string, unknown> = {
    ...Object.fromEntries(
      Object.entries(numbers).filter(([, value]) => value !== undefined && value !== 1),
    ),
    ...(tint !== WHITE && { colorn: tint }),
  }
  for (const { field } of MAKER_PARTICLE_VALUES)
    animate(instanceoverride, layer, field, 1, timing, frame)
  animate(instanceoverride, layer, 'colorn', WHITE, timing, frame)
  for (const { key, offset, worldspace } of movableParticlePoints(layer.system)) {
    const from = !worldspace
      ? [0, 0, 0]
      : space
        ? worldPoint(layer, groups)
        : [layer.origin[0], height - layer.origin[1], 0]
    const place = (value: number, axis: number) => value + from[axis]
    const resting = vector(...offset.split(/\s+/).map((part, axis) => place(Number(part), axis)))
    animate(instanceoverride, layer, key, resting, timing, frame, place)
    if (layer.scripts?.[key]?.trim()) {
      instanceoverride[key] = scripted(instanceoverride[key] ?? resting, layer, key)
    }
  }
  if (frame === undefined) finishAnimations(layer, [base, instanceoverride])
  for (const key of PARTICLE_SCRIPT_KEYS) {
    if (!layer.scripts?.[key]?.trim()) continue
    const value = instanceoverride[key] ?? (key === 'colorn' ? WHITE : 1)
    instanceoverride[key] = scripted(value, layer, key)
  }
  const file = layer.system ? particleSystemFile(layer) : (layer.file ?? preset?.particle)
  return {
    ...base,
    particle:
      layer.system || layer.file || layer.perspective === undefined
        ? file
        : `${particleFolder(layer.id, layer.perspective)}/${file}`,
    solid: true,
    ...(Object.keys(instanceoverride).length > 0 && { instanceoverride }),
  }
}

/** Where a layer of a 3D scene is, through every group it is in. */
function worldPoint(layer: MakerLayer, groups: ReadonlyMap<number, MakerLayer>): MakerVector {
  const place = layer.place ?? MAKER_DEFAULT_PLACE
  let point = place.origin
  let at = groups.get(('parent' in layer && layer.parent) || 0)
  while (at) {
    point = placePoint(at.place ?? MAKER_DEFAULT_PLACE, point)
    at = groups.get(('parent' in at && at.parent) || 0)
  }
  return point
}

/** How a layer bends along a path. A renderer that can't bend draws it flat, where it was on the canvas. */
function applyBend(
  object: Record<string, unknown>,
  document: MakerDocument,
  layer: MakerLayer,
  frame: MakerPlayhead | undefined,
) {
  if (!('bend' in layer) || !layer.bend || !pathLayer(document, layer.bend.source)) return
  const { bend } = layer
  Object.assign(object, {
    pathdeform: true,
    pathdeformsource: bend.source,
    pathdeformmode: MAKER_BEND_MODES.indexOf(bend.mode),
    pathdeformprogress: bend.progress,
    pathdeformalignstart: !bend.slideIn,
    pathdeformalignend: !bend.slideOut,
    pathdeformwidth: bend.width ?? 0,
    pathdeformlength: bend.length ?? 0,
    pathdeformfeather: bend.feather ?? 0,
    ...(layer.kind === 'text' && { pathdeformalign: !bend.level }),
    // The layer lies on the path, so where it was on the canvas no longer counts
    origin: vector(0, 0, 0),
  })
  const timing = document.timing ?? DEFAULT_TIMING
  animate(object, layer, 'pathdeformprogress', bend.progress, timing, frame)
  if (frame === undefined) finishAnimations(layer, [object])
}

/**
 * A renderer without `paths` plays position and angle keys but doesn't evaluate 2.9 path sources, so for
 * it a save samples the traversal into keys, along the shape the path starts with. The editable curve
 * stays in the document, and a preview samples one pose for a seek.
 */
function applyPath(
  object: Record<string, unknown>,
  document: MakerDocument,
  layer: MakerLayer,
  frame: MakerPlayhead | undefined,
  native: boolean,
) {
  if (!isMakerLayerTurnable(layer) || !layer.follow) return
  const source = followedPath(document, layer)
  if (!source) return
  const { align, progress, offset } = layer.follow
  const timing = document.timing ?? DEFAULT_TIMING
  const settings = layer.animations?.pathprogress
  const clock = settings?.timing ?? timing
  const keys = layer.tracks?.['pathprogress.0'] ?? []
  if (native && frame === undefined) {
    Object.assign(object, {
      origin: vector(offset?.[0] ?? 0, -(offset?.[1] ?? 0), 0),
      pathsource: source.id,
      pathfollow: true,
      pathalign: align,
      pathprogress: progress,
    })
    animate(object, layer, 'pathprogress', progress, timing)
    finishAnimations(layer, [object])
    return
  }

  const path = pathAt(source, playheadSeconds(frame, timing), timing)
  const poseAt = (at: number) => followPose(path, layer, at)
  const elapsed = playheadSeconds(frame, timing) * clock.fps
  const end = typeof frame === 'number' || frame?.end
  const first = poseAt(
    end && Math.abs(elapsed - clock.length) < 1e-7 ? clock.length : playbackFrame(elapsed, clock),
  )
  object.origin = vector(first.origin[0], document.height - first.origin[1], 0)
  // Keys of the layer's own size or turn already play on top of the pose it starts in
  if (typeof object.scale !== 'object' && first.scale) object.scale = vector(...first.scale, 1)
  const turns = align || !!path.rotation
  if (turns && typeof object.angles !== 'object') object.angles = layerAngles(first)
  if (frame !== undefined || keys.length === 0) return

  // Preserve authored key positions. Cap the number of intermediate keys on long traversals.
  const count = Math.min(clock.length, [240, 720, 1440][path.quality])
  const frames = new Set(
    Array.from({ length: count + 1 }, (_, i) => Math.round((i * clock.length) / count)),
  )
  for (const key of keys) frames.add(key.frame)
  const xs: MakerKey[] = [],
    ys: MakerKey[] = [],
    angles: MakerKey[] = []
  for (const frame of [...frames].sort((a, b) => a - b)) {
    const pose = poseAt(frame)
    xs.push({ frame, value: pose.origin[0], linear: true })
    ys.push({ frame, value: document.height - pose.origin[1], linear: true })
    if (align) {
      let angle = turnAngle(pose.rotation ?? 0, 2)
      const before = angles.at(-1)?.value ?? angle
      angle += Math.round((before - angle) / (2 * Math.PI)) * (2 * Math.PI)
      angles.push({ frame, value: angle, linear: true })
    }
  }
  // The baked position takes the progress animation's place, events and links included
  const baked = (key?: string) => (key === 'pathprogress' ? 'origin' : key)
  const { pathprogress: _progress, ...others } = layer.animations ?? {}
  const parent = baked(settings?.parent)
  const motion = {
    tracks: { 'origin.0': xs, 'origin.1': ys, 'angles.2': angles },
    animations: {
      ...Object.fromEntries(
        Object.entries(others).map(([key, other]) => [
          key,
          { ...other, parent: baked(other.parent) },
        ]),
      ),
      origin: { timing: clock, events: settings?.events, parent },
      ...(align && { angles: { timing: clock, parent: parent ?? 'origin' } }),
    },
  }
  animate(object, motion, 'origin', vector(0, 0, 0), clock)
  if (align) animate(object, motion, 'angles', vector(0, 0, 0), clock)
  finishAnimations(motion, [object])
}

/** Names the layers a particle system takes a path or a picture from, while they exist. */
function linkParticles(
  object: Record<string, unknown>,
  { layers }: MakerDocument,
  links: MakerParticleLinks,
) {
  const dependencies = layers.flatMap(({ id, kind }) =>
    (id === links.path && kind === 'path') || (id === links.image && kind === 'image')
      ? [{ id, index: 0, type: kind === 'path' ? 'path' : 'emitterimage' }]
      : [],
  )
  if (dependencies.length > 0) object.dependencies = dependencies
}

/** A picture's material, with the surface map it reads if it has one. */
function pictureMaterial(
  { flag, animated, material }: Extract<MakerLayer, { kind: 'image' }>,
  texture: string,
  source: MakerTextureSource | undefined,
  space: boolean,
): { json: unknown; surface?: MakerSurface } {
  const base = {
    ...flatPass(space),
    ...(material?.blending && { blending: material.blending }),
    ...(source && { usertextures: [source] }),
  }
  if (flag) {
    const pass = {
      ...base,
      shader: 'flag',
      textures: [texture, 'flag/flag_normal', 'flag/cloth'],
      combos: { TINT: 0 },
      constantshadervalues: { Speed: flag.speed, Strength: flag.strength },
    }
    return { json: { passes: [pass] } }
  }
  const settings = { values: material?.values ?? {} }
  const combos: Record<string, number> = animated ? { SPRITESHEET: 1 } : {}
  const values: Record<string, MakerValue> = {}
  const textures: Array<string | null> = [texture]
  const channels: Array<string | null> = MAKER_SURFACE_MAPS.map(() => null)
  for (const property of MAKER_PICTURE_MATERIAL) {
    const { key } = property
    const active = isMakerPropertyActive(settings, { properties: MAKER_PICTURE_MATERIAL }, property)
    const value = settings.values[key]
    if (!active || value === undefined || value === '') continue
    if (property.target === 'combo') combos[key] = Number(value)
    else if (property.control !== 'texture') {
      values[key] = property.control === 'color' ? unitColor(String(value)) : value
    } else {
      const channel = MAKER_SURFACE_MAPS.findIndex((map) => key === `${map}_map`)
      if (channel < 0) textures[property.slot] = String(value)
      else channels[channel] = String(value)
      if (property.combo) combos[property.combo] = 1
    }
  }
  const surface = channels.some((channel) => channel !== null) && {
    // Named after what is in it, so painting a stroke makes a new one
    to: `${MAKER_MASK_DIR}/surface_${createHash('sha1').update(channels.join(' ')).digest('hex')}`,
    channels,
  }
  if (surface) {
    textures[2] = surface.to
    combos.PBRMASKS = 1
  }
  const pass = {
    ...base,
    shader: 'genericimage4',
    textures: Array.from(textures, (slot) => slot ?? null),
    combos,
    ...(Object.keys(values).length > 0 && { constantshadervalues: values }),
  }
  return { json: { passes: [pass] }, ...(surface && { surface }) }
}

/**
 * Everything a scene project consists of besides its textures: project.json, scene.json, a
 * model and material per image layer, the maker's own document, and the list of effect and
 * particle files to bring over from the Wallpaper Engine assets directory.
 */
export function buildProject(
  document: MakerDocument,
  frame?: MakerPlayhead,
  /** `paths` for a renderer that evaluates path sources, `native` for Wallpaper Engine itself. */
  format: 'linux' | 'paths' | 'native' = 'linux',
  original?: MakerOriginal,
): MakerBuild {
  const { files, copies, sheets, surfaces, materials, usesDepthShader, ...next } = generateProject(
    document,
    frame,
    format,
  )
  let { project, scene } = next
  if (document.source) {
    if (!original) throw new Error('The wallpaper this project was opened from is missing')
    const base = generateProject(original.document, undefined, format)
    project = mergeProject(original.project, base, next)
    scene = mergeScene(original.scene, base, next)
    if (format !== 'native')
      scene.objects = withoutMuted(scene.objects, document, original.document)
  }
  files.push({ path: 'project.json', data: makerJson(project) })
  if (!document.media) files.push({ path: 'scene.json', data: makerJson(scene) })
  return {
    files,
    copies,
    sheets,
    surfaces,
    materials,
    usesDepthShader,
    opened: document.source !== undefined,
  }
}

// The Linux renderer plays a sound whatever its `visible` says, so one muted here is left out
function withoutMuted(objects: unknown, document: MakerDocument, opened: MakerDocument) {
  const muted = new Set(
    document.layers.flatMap(({ kind, visible, id, source }) =>
      kind === 'sound' && !visible && opened.layers.find((layer) => layer.id === source)?.visible
        ? [id]
        : [],
    ),
  )
  return muted.size === 0 || !Array.isArray(objects)
    ? objects
    : objects.filter((object) => !muted.has(object?.id))
}

// An opened wallpaper can have its own version of a preset's files, so one picked here gets a folder
const ownPreset = (layer: MakerLayer): MakerLayer => {
  if (layer.kind !== 'particle' || layer.file || layer.system || layer.perspective !== undefined)
    return layer
  const preset = MAKER_PARTICLE_PRESETS.find(({ id }) => id === layer.preset)
  return { ...layer, perspective: preset?.perspective ?? false }
}

/** What Create itself knows of a project: all of it, or for an opened wallpaper what it could read. */
function generateProject(
  given: MakerDocument,
  frame: MakerPlayhead | undefined,
  format: 'linux' | 'paths' | 'native',
): Omit<MakerBuild, 'opened'> & MakerManifests {
  const document = given.source ? { ...given, layers: given.layers.map(ownPreset) } : given
  const native = format === 'native'
  const known = new Set(document.properties.map((property) => property.name))
  const groups = new Map(document.layers.map((layer) => [layer.id, layer]))
  const files: MakerFile[] = []
  const sheets: ParticleSheetFile[] = []
  const copies = new Map<string, MakerCopy>()
  const models = new Map<number, string>()
  const surfaces = new Map<string, MakerSurface>()
  // The material each texture's first layer wrote
  const materials = new Map<string, string>()

  for (const layer of document.layers) {
    for (const instance of makerLayerEffects(layer)) {
      const effect = findMakerEffect(instance.effect, document.effects)
      for (const file of effect?.files ?? []) copies.set(file.to, file)
    }
    const source = textureSource(layer.bindings?.texture, known)
    if (layer.kind === 'solid' && source) {
      // The editor's Solid Placeholder, as a material of the layer's own: white, in its colour
      const stem = `layers/${layer.id}/placeholder`
      models.set(layer.id, stem)
      files.push(
        {
          path: `models/${stem}.json`,
          data: makerJson({ material: `materials/${stem}.json`, solidlayer: true }),
        },
        {
          path: `materials/${stem}.json`,
          data: makerJson({
            passes: [
              {
                ...flatPass(document.space !== undefined),
                shader: 'genericimage4',
                textures: ['util/white'],
                usertextures: [source],
              },
            ],
          }),
        },
      )
    }
    if (layer.kind === 'image' && layer.texture !== undefined) {
      // Copies share the pixels but their bones and motions are edited independently.
      const shared = materials.has(layer.texture)
      const stem = shared || source ? `layers/${layer.id}/${layer.texture}` : layer.texture
      models.set(layer.id, stem)
      const { json, surface } = pictureMaterial(
        layer,
        layer.texture,
        source,
        document.space !== undefined,
      )
      if (surface) surfaces.set(surface.to, surface)
      const material = makerJson(json)
      // A copy with settings of its own needs a material of its own too
      const alone =
        !layer.puppet &&
        (source !== undefined || (shared && materials.get(layer.texture) !== material))
      const file = `materials/${alone ? stem : layer.texture}.json`
      if (!shared && !source) materials.set(layer.texture, material)
      files.push({
        path: `models/${stem}.json`,
        data: makerJson({
          autosize: true,
          material: file,
          ...(layer.puppet && { puppet: layer.puppet.model }),
          ...(layer.skeleton && { puppet: skeletonFile(stem) }),
        }),
      })
      if (layer.skeleton) {
        const model = skeletonModel(layer.skeleton, layer.size, file)
        files.push({ path: skeletonFile(stem), data: writeMdl(model) })
      }
      // A puppet keeps the material it came with, which adding it wrote
      if ((shared && !alone) || (layer.puppet && !layer.puppet.drawn)) continue
      files.push({ path: file, data: material })
    }
    if (layer.kind === 'sprite')
      files.push({
        path: spriteMaterial(layer.id),
        data: makerJson({ passes: [spritePass(layer)] }),
      })
    if (layer.kind === 'camera')
      files.push({ path: cameraPathFile(layer.id), data: makerJson(cameraPaths(layer)) })
    if (layer.kind === 'particle' && layer.system) {
      const written = particleSystemFiles({ ...layer, system: layer.system })
      sheets.push(...written.sheets)
      for (const { path, content } of written.files) files.push({ path, data: makerJson(content) })
    } else if (layer.kind === 'particle' && !layer.file) {
      const preset = MAKER_PARTICLE_PRESETS.find((candidate) => candidate.id === layer.preset)
      for (const file of preset?.files ?? []) {
        if (file.to.startsWith('particles/') && layer.perspective !== undefined) {
          const folder = particleFolder(layer.id, layer.perspective)
          const to = `${folder}/${file.to}`
          copies.set(to, {
            from: file.from,
            to,
            particle: { folder, perspective: layer.perspective },
          })
        } else copies.set(file.to, file)
      }
    }
  }

  const settings = projectSettings(document.properties)
  const properties: Record<string, unknown> = {
    schemecolor: {
      order: 0,
      text: 'ui_browse_properties_scheme_color',
      type: 'color',
      value: document.schemeColor ?? '0 0 0',
    },
    ...settings.properties,
  }
  const lightconfig = lightCounts(document.layers)
  const audioReactive = document.layers.some((layer) =>
    makerLayerEffects(layer).some((effect) => Number(effect.values.AUDIOPROCESSING) > 0),
  )

  const project = {
    file: document.media?.file ?? 'scene.json',
    general: {
      properties,
      ...(settings.localization && { localization: settings.localization }),
      ...(audioReactive && { supportsaudioprocessing: true }),
    },
    // Not written by the editor until a wallpaper is shared; this app's library shows it
    preview: previewFile(document),
    tags: ['Unspecified'],
    title: document.title,
    type: document.media?.kind ?? 'scene',
    version: 0,
  }

  const scene = {
    camera: document.space
      ? {
          center: vector(...document.space.center),
          eye: vector(...document.space.eye),
          up: vector(...document.space.up),
        }
      : { center: vector(0, 0, 0), eye: vector(0, 0, 1), up: vector(0, 1, 0) },
    general: {
      camerafade: true,
      ...(document.layers.some((layer) => layer.kind === 'image' && layer.animated) && {
        spritesheetrefreshsync: true,
      }),
      camerapreview: true,
      clearenabled: true,
      farz: 10000,
      fov: 50,
      gravitydirection: vector(0, -1, 0),
      gravitystrength: 1,
      ...(Object.keys(lightconfig).length > 0 && { lightconfig }),
      nearz: 0.01,
      orthogonalprojection: document.space
        ? null
        : { height: document.height, width: document.width },
      skylightcolor: vector(0.3, 0.3, 0.3),
      winddirection: '0.70700 0.70700 0.00000',
      windenabled: false,
      windstrength: 1,
      ...sceneOptions(document.scene, known, document.space !== undefined, format !== 'linux'),
    },
    objects: separatePasses(
      document.layers.flatMap((layer) => {
        const object = layerObject(
          layer,
          known,
          groups,
          document,
          document.timing ?? DEFAULT_TIMING,
          frame,
          models.get(layer.id),
          native,
          document.space !== undefined,
          document.space ? null : attachedPlace(layer, document.layers),
        )
        if (!object) return []
        // A path is drawn on the canvas, which a 3D scene has none of
        if (!document.space) {
          applyPath(object, document, layer, frame, format !== 'linux')
          if (format !== 'linux') applyBend(object, document, layer, frame)
        }
        if (layer.kind === 'particle' && layer.system && layer.links)
          linkParticles(object, document, layer.links)
        return [attachScripts(object, layer)]
      }),
    ),
    ...(document.sharedAnimations?.length && {
      globalanimations: document.sharedAnimations.map(({ id, name, timing }) => ({
        id,
        options: { ...timing, name },
      })),
    }),
    version: 5,
  }

  if (!native)
    files.push({ path: MAKER_DOCUMENT_FILE, data: `${JSON.stringify(document, null, 2)}\n` })

  return {
    document,
    project,
    scene,
    files,
    copies: [...copies.values()],
    sheets,
    surfaces: [...surfaces.values()],
    materials: materialPatches(document.layers),
    usesDepthShader:
      !native && document.layers.some(({ kind }) => kind === 'model' || kind === 'particle'),
  }
}

/** An image layer for a picture, centred on the canvas at its own size. */
export function imageLayer(
  document: Pick<MakerDocument, 'width' | 'height'>,
  id: number,
  texture: string,
  width: number,
  height: number,
): Extract<MakerLayer, { kind: 'image' }> {
  return {
    kind: 'image',
    id,
    name: texture,
    visible: true,
    origin: [document.width / 2, document.height / 2],
    texture,
    size: [width, height],
    scale: [1, 1],
    effects: [],
  }
}

/** A new scene, empty for the 2D template or with one picture filling its canvas. */
export function newDocument(
  title: string,
  width: number,
  height: number,
  texture: string | null = 'background',
): MakerDocument {
  const document: MakerDocument = {
    version: MAKER_DOCUMENT_VERSION,
    title,
    width,
    height,
    layers: [],
    properties: [],
  }
  if (texture !== null) {
    document.layers.push(imageLayer(document, nextMakerId(document), texture, width, height))
  }
  return document
}

// ── Files ──────────────────────────────────────────────────────────────────

/** The editor's own project folder next to an assets directory, so both apps list the result. */
export const installProjectsDir = (assetsDir: string) =>
  path.join(path.dirname(assetsDir), 'projects/myprojects')

// In 2.9 the fragment shaders include this file inside #if SOFTBLENDING. Linux 1.4
// moves includes above that guard, so even scenes with soft blending off try to
// sample an undeclared depth texture. Keep the guard on the project's own include.
async function guardDepthShader(projectDir: string, assetsDir: string) {
  const file = 'shaders/common_softblending.h'
  const target = path.join(projectDir, file)
  if (existsSync(target)) return
  const source = await fs.readFile(path.join(assetsDir, file), 'utf8').catch((error) => {
    if (error.code !== 'ENOENT') throw error
    return ''
  })
  if (!source.includes('SOFTBLEND_DEPTH_SAMPLER')) return
  await fs.mkdir(path.dirname(target), { recursive: true })
  await fs.writeFile(target, `#if SOFTBLENDING\n${source}\n#endif\n`, { flag: 'wx' })
}

/** Writes a build into a project folder and brings over the assets it references. */
export async function writeProject(
  projectDir: string,
  build: MakerBuild,
  assetsDir: string | null,
): Promise<void> {
  for (const file of build.files) {
    const target = path.join(projectDir, file.path)
    await fs.mkdir(path.dirname(target), { recursive: true })
    await fs.writeFile(target, file.data)
  }
  // One picture can be in several systems; the last one that cuts it into frames decides
  const sheets = new Map<string, ParticleSheetFile>()
  for (const entry of build.sheets) {
    if (entry.sheet || !sheets.has(entry.texture)) sheets.set(entry.texture, entry)
  }
  for (const entry of sheets.values()) await writeParticleSheet(projectDir, entry)
  for (const { to, channels } of build.surfaces) {
    const target = path.join(projectDir, `materials/${to}.tex`)
    if (existsSync(target)) continue
    const masks = await Promise.all(
      channels.map(async (stem) =>
        stem === null ? null : fs.readFile(path.join(projectDir, `materials/${stem}.tex`)),
      ),
    )
    await fs.mkdir(path.dirname(target), { recursive: true })
    await fs.writeFile(target, joinChannels(masks))
  }
  await applyMaterials(projectDir, build.materials)
  if (!assetsDir) return
  if (build.usesDepthShader) await guardDepthShader(projectDir, assetsDir)
  for (const copy of build.copies) {
    const target = path.join(projectDir, copy.to)
    if (build.opened && existsSync(target)) continue
    await fs.mkdir(path.dirname(target), { recursive: true })
    const source = path.join(assetsDir, copy.from)
    if (!copy.particle) await fs.copyFile(source, target)
    else {
      const { folder, perspective } = copy.particle
      const definition = JSON.parse(await fs.readFile(source, 'utf8'))
      definition.flags = perspective ? definition.flags | 4 : definition.flags & ~4
      for (const child of definition.children ?? []) child.name = `${folder}/${child.name}`
      await fs.writeFile(target, makerJson(definition))
    }
  }
}

const modified = (file: string) =>
  fs.stat(file).then(
    (stat) => stat.mtimeMs,
    () => null,
  )

/** A maker document decoded from disk, using the same schema as save requests. */
export async function readProject(id: string, dir: string): Promise<MakerProject> {
  Schema.decodeUnknownSync(MakerProjectId)(id)
  const document = Schema.decodeUnknownSync(MakerDocument)(
    JSON.parse(await fs.readFile(path.join(dir, MAKER_DOCUMENT_FILE), 'utf8')),
  )
  const thumbnail = path.join(dir, previewFile(document))
  const [saved, previewed] = await Promise.all([
    modified(path.join(dir, MAKER_DOCUMENT_FILE)),
    modified(thumbnail),
  ])
  return {
    id,
    path: dir,
    document,
    ...(previewed !== null && { thumbnail }),
    updatedAt: Math.max(saved ?? 0, previewed ?? 0),
    thumbnailStale: !document.preview && (previewed === null || previewed < (saved ?? 0)),
  }
}

/** Projects the maker wrote under a root: folders with its prefix that hold a readable document. */
export async function readProjects(root: string): Promise<MakerProject[]> {
  const entries = await fs.readdir(root, { withFileTypes: true }).catch(() => [])
  const projects: MakerProject[] = []
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith(MAKER_PROJECT_PREFIX)) continue
    const projectPath = path.join(root, entry.name)
    try {
      projects.push(await readProject(entry.name, projectPath))
    } catch {
      continue
    }
  }
  return projects.toSorted((a, b) => a.document.title.localeCompare(b.document.title))
}

// ── Preview render ─────────────────────────────────────────────────────────

export interface RenderOptions {
  projectDir: string
  assetsDir: string | null
  /** Size of the capture in pixels. */
  width: number
  height: number
  /** How long the scene plays before the capture; particles need a few seconds to show. */
  settleMs?: number
  timeoutMs?: number
  /**
   * The renderer takes `--headless`: it draws off screen, with no window on any desktop, and
   * exits once the capture is written. Without it the capture is drawn in a window.
   */
  headless?: boolean
}

// The renderer captures its fifth frame at the latest, whatever --screenshot-delay asks for
// beyond that, so the frame rate is what decides how much time passes before the capture
const CAPTURE_FRAME = 5

/** The largest size with the canvas's aspect ratio that fits the preview bounds. */
export function previewSize(width: number, height: number, longestSide = MAKER_PREVIEW_SIDE) {
  const scale = Math.min(1, longestSide / Math.max(width, height))
  return {
    width: Math.max(2, Math.round(width * scale)),
    height: Math.max(2, Math.round(height * scale)),
  }
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const HYPRLAND_PREVIEW_RULE = {
  on: 'hl.window_rule({ name = "lwe-maker-preview", enabled = true, match = { title = "^lovely$", class = "^(lovely)?$" }, workspace = "special:lwe-maker-preview silent", no_focus = true, no_initial_focus = true, render_unfocused = true, no_anim = true })',
  off: 'hl.window_rule({ name = "lwe-maker-preview", enabled = false })',
}
let previewsRendering = 0
let previewRuleChange: Promise<unknown> = Promise.resolve()

const setHyprlandPreviewRule = (state: keyof typeof HYPRLAND_PREVIEW_RULE) => {
  previewRuleChange = previewRuleChange
    .then(() => hostExecFileAsync('hyprctl', ['eval', HYPRLAND_PREVIEW_RULE[state]]))
    .catch(() => undefined)
  return previewRuleChange
}

/**
 * A renderer without `--headless` can only draw in a real window, so on Hyprland its preview
 * windows are sent to a hidden special workspace without focus while any preview renders. The
 * window shares its title with window-mode wallpapers, which is why the rule is only on for that
 * time. Other desktops still show the window briefly.
 */
async function keepPreviewsOffScreen(): Promise<() => Promise<void>> {
  if (!process.env.HYPRLAND_INSTANCE_SIGNATURE) return async () => undefined
  previewsRendering += 1
  if (previewsRendering === 1) await setHyprlandPreviewRule('on')
  else await previewRuleChange
  return async () => {
    previewsRendering -= 1
    if (previewsRendering === 0) await setHyprlandPreviewRule('off')
  }
}

/** The renderer arguments every preview shares: its size, frame rate, and nothing audible. */
export const previewArgs = (options: {
  assetsDir: string | null
  width: number
  height: number
  fps: number
  mouse?: boolean
}): string[] => [
  '--window',
  `0x0x${options.width}x${options.height}`,
  '--silent',
  '--no-fullscreen-pause',
  ...(options.mouse ? [] : ['--disable-mouse']),
  ...(options.assetsDir ? ['--assets-dir', options.assetsDir] : []),
  '--fps',
  String(options.fps),
]

/** Stops a renderer that is still running: SIGTERM, then SIGKILL if it ignores that. */
export async function stopRenderer(proc: ChildProcess, exited: Promise<unknown>) {
  if (proc.exitCode !== null || proc.signalCode !== null) return
  proc.kill('SIGTERM')
  const forced = setTimeout(() => proc.kill('SIGKILL'), 2000)
  await exited
  clearTimeout(forced)
}

/** Follows a renderer's exit, and keeps the end of its stderr for the error it ends with. */
export function watchRenderer(proc: ChildProcess) {
  let stderr = ''
  proc.stderr?.on('data', (chunk: Buffer) => {
    stderr = (stderr + chunk.toString()).slice(-4000)
  })
  const exited = new Promise<{ code: number | null; error: Error | null }>((resolve) => {
    proc.once('error', (error) => resolve({ code: null, error }))
    proc.once('exit', (code) => resolve({ code, error: null }))
  })
  const detail = (error: Error | null) =>
    error?.message ?? stderr.trim().split('\n').slice(-3).join('\n')
  return { exited, detail }
}

/**
 * Renders a project off the desktop and returns one frame as PNG bytes, never on a screen's
 * background. With `headless` the renderer draws it off screen and exits once the file is
 * written. Otherwise it draws in a window of its own and is stopped as soon as the capture is
 * on disk, as it keeps running after writing it.
 */
export async function renderProject({
  projectDir,
  assetsDir,
  width,
  height,
  settleMs = 250,
  timeoutMs = 20_000,
  headless = false,
}: RenderOptions): Promise<Buffer> {
  const fps = Math.min(60, Math.max(1, Math.round((CAPTURE_FRAME * 1000) / settleMs)))
  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'lwe-maker-'))
  const screenshot = path.join(scratch, 'frame.png')
  const args = [
    ...(headless ? ['--headless'] : []),
    ...previewArgs({ assetsDir, width, height, fps }),
    '--screenshot',
    screenshot,
    '--screenshot-delay',
    String(CAPTURE_FRAME),
    projectDir,
  ]

  const showPreviewsAgain = headless ? async () => undefined : await keepPreviewsOffScreen()
  const proc = hostSpawn('lovely', args, { stdio: ['ignore', 'ignore', 'pipe'] })
  const { exited, detail } = watchRenderer(proc)
  let done = false
  void exited.then(() => (done = true))
  const timeout = wait(timeoutMs).then(() => 'timeout' as const)

  try {
    if (headless) {
      const result = await Promise.race([exited, timeout])
      if (result === 'timeout') throw new Error('The renderer did not draw a frame in time')
      const png = await fs.readFile(screenshot).catch(() => null)
      if (result.code === 0 && png && png.length > 0) return png
      throw new Error(`The renderer stopped before it drew a frame. ${detail(result.error)}`.trim())
    }

    const deadline = Date.now() + timeoutMs
    let lastSize = -1
    while (Date.now() < deadline) {
      // The file appears before it is complete; two equal sizes in a row mean it is written
      const size = await fs.stat(screenshot).then(
        (stat) => stat.size,
        () => 0,
      )
      if (size > 0 && size === lastSize) return await fs.readFile(screenshot)
      lastSize = size
      if (done) {
        const { error } = await exited
        throw new Error(`The renderer stopped before it drew a frame. ${detail(error)}`.trim())
      }
      await wait(100)
    }
    throw new Error('The renderer did not draw a frame in time')
  } finally {
    await stopRenderer(proc, exited)
    await showPreviewsAgain()
    await fs.rm(scratch, { recursive: true, force: true })
  }
}

// ── Live edits ─────────────────────────────────────────────────────────────

/** The preview now in the editor. */
interface LivePreview {
  id: string
  /** What the renderer that plays it understands. */
  format?: 'linux' | 'paths'
  /** The folder it plays from, a copy of the project whose values can change (`bindDocument`). */
  dir?: string
  shape?: string
  /** What the project was opened from, if anything. */
  original?: MakerOriginal
  /** Plays without the scene's camera shake, so a mask can be painted where the picture is. */
  steady: boolean
  frame?: MakerPlayhead
  /** Where it is seen from, when not from the scene's own view. */
  view?: MakerCameraPose
  /** Whether its renderer draws 3D scenes (`bindDocument`). */
  inSpace: boolean
  /** Set once the renderer has drawn a frame and listens for SIGUSR1. */
  renderer?: ChildProcess
}

// The newest request for a preview takes this, so an older one still starting knows to give up
let livePreview: LivePreview | null = null

// Every folder made for a preview and not removed yet
const liveCopies = new Set<string>()
const removeLiveCopy = (dir: string) =>
  fs.rm(dir, { recursive: true, force: true }).then(
    () => void liveCopies.delete(dir),
    () => undefined,
  )
const removeLiveCopies = () => {
  for (const dir of liveCopies) rmSync(dir, { recursive: true, force: true })
}

const MAKER_EFFECT_FILES = new Set(MAKER_EFFECTS.map(({ id }) => `effects/${id}/effect.json`))
const BEND_VALUES = ['progress', 'width', 'length', 'feather'].map((name) => `pathdeform${name}`)

const LIVE_VALUES = 'values.json'
/** What the editor shows when nothing else is asked for: the scene's own view, or the whole canvas. */
const documentView = ({ space, scene }: MakerDocument): MakerCameraPose => {
  const value = (key: string, otherwise: number) => Number(scene?.values[key] ?? otherwise)
  return {
    ...(space ?? { eye: [0, 0, 0], center: [0, 0, -1], up: [0, 1, 0] }),
    fov: value('fov', MAKER_CAMERA_FOV),
    zoom: value('zoom', 1),
  }
}

type SceneObject = Record<string, unknown> & { lwemotion?: MakerMotion }

/** What of a model's motion is played: not where the editor's graph shows its states. */
const playedMotion = ({ lastId: _lastId, machines, ...motion }: MakerMotion) => ({
  ...motion,
  machines: machines.map(({ states, ...machine }) => ({
    ...machine,
    states: states.map(({ place: _place, ...state }) => state),
  })),
})

/**
 * A document's scene with the values that can change live moved to hidden user properties, which
 * the renderer reads again on SIGUSR1. `shape` is all the rest: an edit that changes it, so
 * anything not bound here, needs a fresh start.
 */
export function bindDocument(
  document: MakerDocument,
  frame: MakerPlayhead = 0,
  {
    view = documentView(document),
    inSpace = true,
    format = 'linux',
    original,
  }: {
    view?: MakerCameraPose
    /** Whether the renderer draws 3D scenes. One that doesn't reads fewer fields as a user property. */
    inSpace?: boolean
    /** What the renderer that plays it understands. */
    format?: 'linux' | 'paths'
    /** The files of the wallpaper it was opened from. */
    original?: MakerOriginal
  } = {},
) {
  const { files } = buildProject(document, frame, format, original)
  const [project, scene] = ['project.json', 'scene.json'].map((name) =>
    JSON.parse(String(files.find((file) => file.path === name)?.data)),
  )
  // An opened wallpaper's can lack either
  project.general ??= {}
  project.general.properties ??= {}
  const values: Record<string, string> = {}
  const properties: Record<string, unknown> = {}
  // An opened wallpaper can have things without an id, or with one twice
  const used = new Set<unknown>()
  let unnamed = 0
  const nameOf = (id: unknown) => {
    const name = typeof id === 'number' && !used.has(id) ? id : `x${unnamed++}`
    used.add(name)
    return name
  }
  const bind = (owner: Record<string, unknown>, id: number | string, keys: string[]) => {
    for (const key of keys) {
      let value = owner[key]
      if (typeof value === 'string') {
        // The renderer reads a colour written without decimals as channels up to 255
        const whole = key === 'color' && !value.includes('.')
        const parts = value
          .trim()
          .split(/\s+/)
          .map((part) => Number(part) / (whole ? 255 : 1))
        if (![2, 3, 4].includes(parts.length) || parts.some(Number.isNaN)) continue
        // The renderer takes a vector as a colour, which has three or four parts
        value = vector(...parts, ...(parts.length === 2 ? [0] : []))
      } else if (typeof value !== 'number') continue
      const name = `WPX_${id}_${key}`
      values[name] = String(value)
      properties[name] = { type: typeof value === 'number' ? 'slider' : 'color', value }
      owner[key] = { user: name, value: null }
    }
  }
  // An opened scene can hold entries that aren't layers, which draw nothing
  scene.objects = scene.objects.filter(isJson)
  // An opened 3D scene is seen through its own cameras, which this document knows nothing of
  if (!document.source?.fixedSize) lookFrom(scene, view, !document.space)
  const live = document.space !== undefined && inSpace
  bind(scene.general, 'scene', ['clearcolor', ...(live ? ['fov'] : [])])
  if (live) bind(scene.camera, 'view', ['eye', 'center', 'up'])
  // An animation held on one frame; the renderer reads -1, and no field, as playing on
  const held = new Map(
    document.layers.flatMap((layer) =>
      (makerRig(layer)?.animations ?? []).map(({ id, frame }) => [id, frame ?? -1] as const),
    ),
  )
  for (const object of scene.objects) {
    const own = nameOf(object.id)
    // Particles start at random, so nothing tells whether a live edit draws them right, an older
    // renderer keeps an emitter in place, and text draws its own fields anew. Of those only what
    // the timeline seeks changes live
    if (object.font || object.particle) {
      const layer = document.layers.find(({ id }) => id === object.id)
      const tracks = layer && 'tracks' in layer ? (layer.tracks ?? {}) : {}
      const seeked = [...new Set(Object.keys(tracks).map((field) => field.split('.')[0]))]
      if (layer && 'follow' in layer && layer.follow) {
        seeked.push('origin')
        if (layer.follow.align) seeked.push('angles')
      }
      bind(object, own, seeked)
      bind(object.instanceoverride ?? {}, own, seeked)
    } else {
      if (object.image) Object.assign(object, { ...LIVE_LAYER, ...object })
      else if (!object.sound) object.angles ??= LIVE_LAYER.angles
      // A layer hidden at startup has no live visibility updates. Keep it loaded
      // and gate its opacity in the preview copy only.
      if (typeof object.visible === 'number') {
        if (!object.visible) object.alpha = 0
        else if (typeof object.alpha === 'object') object.alpha = object.alpha.value
        delete object.visible
      }
      bind(object, own, [
        'origin',
        'parallaxDepth',
        'intensity',
        ...(inSpace ? ['radius', 'innercone', 'outercone', 'zoom'] : []),
        // A picture's has two sides, and is read once
        ...(object.sprite ? ['size'] : []),
        ...Object.keys(LIVE_LAYER),
      ])
    }
    bind(object, own, BEND_VALUES)
    for (const point of object.path?.points ?? [])
      bind(point, `${own}_${point.id}`, ['position', 'incoming', 'outgoing'])
    for (const layer of object.animationlayers ?? []) {
      layer.lweframe = held.get(layer.id)
      bind(layer, nameOf(layer.id), ['rate', 'blend', 'lweframe', 'target'])
      for (const parameter of layer.parameters ?? [])
        bind(parameter, `${nameOf(layer.id)}_${parameter.id}`, ['value'])
    }
    for (const effect of object.effects ?? []) {
      // SIGUSR1 updates uniforms in place, keeping Cursor Ripple's simulation alive.
      // What the values of one Create does not know are is anyone's guess, so they stay as written
      if (!MAKER_EFFECT_FILES.has(effect.file)) continue
      for (const { id, constantshadervalues = {} } of effect.passes ?? []) {
        bind(constantshadervalues, nameOf(id), Object.keys(constantshadervalues))
      }
    }
  }
  // The renderer reads a model and its material once, so new bones or light start it again
  const skeletons = document.layers.flatMap((layer) =>
    layer.kind === 'image' && layer.skeleton ? [layer.skeleton] : [],
  )
  // It reads particle files once too, and the points of the paths they use
  const systems = document.layers.flatMap((layer) =>
    layer.kind === 'particle' && layer.system
      ? [layer.system, document.layers.find(({ id }) => id === layer.links?.path)]
      : [],
  )
  // What follows a path here moves by its live position, so its points only matter to what bends
  // along it, and to what an opened wallpaper has follow it by itself
  const bent = new Set<unknown>([
    ...document.layers.map((layer) => ('bend' in layer ? layer.bend?.source : 0)),
    ...scene.objects.flatMap(({ pathsource, pathdeformsource }: SceneObject) => [
      pathsource,
      pathdeformsource,
    ]),
  ])
  const objects = scene.objects.map(({ path, pathquality, lwemotion, ...object }: SceneObject) => ({
    ...object,
    ...(bent.has(Number(object.id)) && { path, pathquality }),
    lwemotion: lwemotion && playedMotion(lwemotion),
  }))
  // What the settings hold matters to a scene, and not how they are listed
  const settings = parseProjectProperties(project)
    .filter(({ type }) => !PROPERTY_LAYOUT_TYPES.some((layout) => layout === type))
    .map(({ name, type, value, options }) => [name, type, value, options?.map((o) => o.value)])
  const materials = files.filter(({ path: name }) => /^(models|materials)\/.*\.json$/.test(name))
  const shape = makerJson([
    { ...scene, objects },
    settings,
    project.general.supportsaudioprocessing,
    materials,
    skeletons,
    systems,
    materialPatches(document.layers),
  ])
  Object.assign(project.general.properties, properties)
  return {
    shape,
    values: JSON.stringify({ default: values }),
    files: { 'project.json': makerJson(project), 'scene.json': makerJson(scene) },
  }
}

const withoutShake = (document: MakerDocument): MakerDocument => {
  const { camerashake: _shake, ...bindings } = document.scene?.bindings ?? {}
  const values = { ...document.scene?.values, camerashake: false }
  return { ...document, scene: { values, bindings } }
}

// All of a video or web project that its preview shows; a new title or cover leaves it playing
const mediaShape = ({ media, properties }: MakerDocument) => makerJson([media, properties])

/** Shows an edited document in the project's running preview; false when it needs a new one. */
export async function showInPreview(
  id: string,
  document: MakerDocument,
  frame?: MakerPlayhead,
  view?: MakerCameraPose | null,
): Promise<boolean> {
  if (livePreview?.id !== id) return false
  if (document.media) return mediaShape(document) === livePreview.shape
  if (frame !== undefined) livePreview.frame = frame
  if (view !== undefined) livePreview.view = view ?? undefined
  const { dir, renderer, shape, steady, original, inSpace, format } = livePreview
  if (!dir || !renderer) return false
  const next = bindDocument(steady ? withoutShake(document) : document, livePreview.frame, {
    view: livePreview.view,
    inSpace,
    format,
    original,
  })
  if (next.shape !== shape) return false
  const file = path.join(dir, LIVE_VALUES)
  try {
    // Moved into place whole, as the renderer may be reading the one before
    await fs.writeFile(`${file}.new`, next.values)
    await fs.rename(`${file}.new`, file)
    return renderer.kill('SIGUSR1')
  } catch {
    return false
  }
}

/** An empty folder beside the projects, deleted when the app quits. */
async function newLiveCopy(root: string) {
  const beside = path.dirname(root)
  for (const name of await fs.readdir(beside)) {
    const pid = /^\.wallpaperx-preview-(\d+)-/.exec(name)?.[1]
    if (pid && !existsSync(`/proc/${pid}`)) await removeLiveCopy(path.join(beside, name))
  }
  const copy = await fs.mkdtemp(path.join(beside, `.wallpaperx-preview-${process.pid}-`))
  if (!process.listeners('exit').includes(removeLiveCopies)) process.on('exit', removeLiveCopies)
  liveCopies.add(copy)
  return copy
}

/**
 * Draws a project from a copy, so it can be saved while the renderer is still busy. `exclusive`
 * runs what reads or writes the project itself; the frame becomes its preview image through
 * `keep`, unless the project changed since.
 */
export async function captureProject(
  root: string,
  id: string,
  options: Omit<RenderOptions, 'projectDir' | 'width' | 'height' | 'settleMs'> & {
    particleSettleMs: number
  },
  exclusive: <A>(run: () => Promise<A>) => Promise<A>,
  keep: (dir: string, frame: Buffer, file: string) => Promise<void>,
): Promise<Buffer> {
  const dir = path.join(root, id)
  const saved = () => modified(path.join(dir, MAKER_DOCUMENT_FILE))
  const { copy, document, at } = await exclusive(async () => {
    const { document } = await readProject(id, dir)
    const copy = await newLiveCopy(root)
    try {
      // A video can be large, and nothing writes to it here
      await hostExecFileAsync('cp', [document.media ? '-al' : '-a', `${dir}/.`, copy])
    } catch (error) {
      await removeLiveCopy(copy)
      throw error
    }
    return { copy, document, at: await saved() }
  })
  try {
    const { particleSettleMs, ...rest } = options
    const frame = await renderProject({
      ...rest,
      projectDir: copy,
      ...previewSize(document.width, document.height),
      // A video or page takes a moment to load, too
      ...((document.media || document.layers.some(({ kind }) => kind === 'particle')) && {
        settleMs: particleSettleMs,
      }),
    })
    await exclusive(async () => {
      if (!document.preview && (await saved()) === at) {
        await keep(dir, frame, previewFile(document))
      }
    })
    return frame
  } finally {
    await removeLiveCopy(copy)
  }
}

/**
 * Writes the folder a live preview plays from: the bound scene, and hard links to the project's
 * own files, as the renderer opens nothing outside the folder it plays. It goes beside the folder
 * of projects, as a change inside a project would make it look newly added to the library. Folders
 * left by an app that was killed go.
 */
async function writeLiveCopy(
  root: string,
  id: string,
  document: MakerDocument,
  {
    test,
    inSpace = true,
    format = 'linux',
  }: {
    /** Effect files being edited, for a test of the document as it is applied. */
    test?: readonly MakerEffectFile[]
    inSpace?: boolean
    format?: 'linux' | 'paths'
  } = {},
) {
  const copy = await newLiveCopy(root)
  try {
    const original = await readOriginal(path.join(root, id), document)
    const entries = await fs.readdir(path.join(root, id), { withFileTypes: true })
    const folders = entries.flatMap((entry) =>
      entry.isDirectory() ? path.join(root, id, entry.name) : [],
    )
    if (folders.length) await hostExecFileAsync('cp', [test ? '-a' : '-al', ...folders, copy])
    if (test) {
      // Test the same literal values as the applied wallpaper, without live bindings.
      for (const { path: name, data } of buildProject(document, undefined, format, original)
        .files) {
        // Draft layers can introduce per-layer model files for a shared texture. Copy those
        // generated files too, while keeping the test copy's original imported assets linked.
        if (name === MAKER_DOCUMENT_FILE) continue
        await fs.mkdir(path.dirname(path.join(copy, name)), { recursive: true })
        await fs.writeFile(path.join(copy, name), data)
      }
      for (const file of test) {
        await fs.mkdir(path.dirname(path.join(copy, file.path)), { recursive: true })
        await fs.writeFile(path.join(copy, file.path), file.text)
      }
      return { dir: copy, original }
    }
    const { shape, values, files } = bindDocument(document, 0, { inSpace, format, original })
    for (const [name, data] of Object.entries({ ...files, [LIVE_VALUES]: values })) {
      await fs.writeFile(path.join(copy, name), data)
    }
    return { dir: copy, shape, original }
  } catch (error) {
    await removeLiveCopy(copy)
    throw error
  }
}

/** Whether a process handles SIGUSR1, which ends one that does not, such as a wrapper script. */
async function handlesReload(pid: number | undefined) {
  const status = await fs.readFile(`/proc/${pid}/status`, 'utf8').catch(() => '')
  const caught = BigInt(`0x${/^SigCgt:\s*(\w+)/m.exec(status)?.[1] ?? '0'}`)
  return (caught & (1n << BigInt(os.constants.signals.SIGUSR1 - 1))) !== 0n
}

export interface StreamOptions {
  projectDir: string
  assetsDir: string | null
  /** Size of each frame in pixels. */
  width: number
  height: number
  fps: number
  /** The preview URL which owns the socket and can send pointer samples to it. */
  pointerSession?: string
  /** A private test copy with a console, independent of the live editor. */
  testSession?: string
  /** The preset browser owns a disposable scene, separate from the live project. */
  preset?: boolean
  /** The preview that takes edits while this stream plays its copy, deleted when it ends. */
  live?: LivePreview
}

const pointerStreams = new Map<string, Duplex>()
const Phrases = Schema.Record(Schema.String, Schema.String)

/**
 * Plays a project off screen and streams the frames it draws, for a live preview. The bytes
 * are the renderer's `--frame-stream`: per frame a 16-byte header (`LWEF`, then width, height
 * and frame number as little-endian uint32) and the RGBA pixels, top row first. The renderer
 * must take `--headless`.
 *
 * A frame equal to the last one sent is skipped, except three a second: a page that gets no
 * frames has nothing to paint, so it cannot tell that its window is hidden and stop reading.
 *
 * The stream holds about one frame. A reader that stops reading leaves the renderer waiting
 * without drawing, so a paused preview costs no frames; cancelling the stream stops it.
 */
export function streamProject({
  projectDir,
  assetsDir,
  width,
  height,
  fps,
  pointerSession,
  testSession,
  preset,
  live,
}: StreamOptions): ReadableStream<Uint8Array> {
  const args = [
    '--headless',
    ...previewArgs({ assetsDir, width, height, fps, mouse: Boolean(pointerSession) }),
    // Node hands the child a socket as its fourth descriptor; the renderer writes to it as is
    '--frame-stream',
    '/dev/fd/3',
    ...(live ? ['--properties-file', path.join(projectDir, LIVE_VALUES)] : []),
    projectDir,
  ]
  const proc = hostSpawn('lovely', args, {
    stdio: ['ignore', 'ignore', 'pipe', 'pipe'],
    // QuickJS persists localStorage under HOME, separately from scene.json.
    ...(testSession && { env: { ...process.env, HOME: projectDir, LWE_SCRIPT_CONSOLE: '1' } }),
  })
  const { exited, detail } = watchRenderer(proc)
  if (live || testSession || preset) void exited.then(() => removeLiveCopy(projectDir))
  if (testSession) {
    const output: ScriptConsole = { errors: {}, logs: [], properties: {}, shaders: [] }
    scriptConsoles.set(testSession, output)
    let partial = ''
    proc.stderr?.setEncoding('utf8').on('data', (chunk: string) => {
      const lines = (partial + chunk).split('\n')
      partial = lines.pop()!.slice(-20_000)
      for (const line of lines) collectScriptOutput(output, line)
    })
    // The console can still read why a renderer stopped on its own
    void exited.then(() => {
      setTimeout(() => scriptConsoles.delete(testSession), 30_000).unref()
    })
  }
  const frames = proc.stdio[3]
  if (!(frames instanceof Duplex)) {
    void stopRenderer(proc, exited)
    throw new Error('The renderer was started without a frame stream')
  }
  const frameBytes = MAKER_FRAME_HEADER_BYTES + width * height * 4
  const maxSkipped = fps / 3 - 1
  let finished = false
  if (pointerSession) pointerStreams.set(pointerSession, frames)
  const forgetPointer = () => {
    if (pointerSession && pointerStreams.get(pointerSession) === frames) {
      pointerStreams.delete(pointerSession)
    }
  }
  frames.on('error', () => void stopRenderer(proc, exited))
  if (live) {
    // The renderer sets up its signals before it draws
    frames.once('data', async () => {
      if (await handlesReload(proc.pid)) live.renderer = proc
    })
  }

  return new ReadableStream<Uint8Array>(
    {
      start(controller) {
        // The socket reads about 64 KiB at a time; handing on whole frames instead costs one
        // copy, and spares the page hundreds of small chunks a second
        let frame = Buffer.allocUnsafeSlow(frameBytes)
        let filled = 0
        let sentPixels: Buffer | null = null
        let skipped = 0
        frames.on('data', (chunk: Buffer) => {
          if (finished) return
          let offset = 0
          while (offset < chunk.length) {
            const taken = chunk.copy(frame, filled, offset)
            filled += taken
            offset += taken
            if (filled < frameBytes) continue
            filled = 0
            const pixels = frame.subarray(MAKER_FRAME_HEADER_BYTES)
            if (skipped < maxSkipped && sentPixels?.equals(pixels)) {
              skipped += 1
              continue
            }
            controller.enqueue(frame)
            sentPixels = pixels
            skipped = 0
            frame = Buffer.allocUnsafeSlow(frameBytes)
          }
          if ((controller.desiredSize ?? 0) <= 0) frames.pause()
        })
        void exited.then(({ code, error }) => {
          forgetPointer()
          if (finished) return
          finished = true
          if (code === 0) controller.close()
          else controller.error(new Error(`The renderer stopped. ${detail(error)}`.trim()))
        })
      },
      pull() {
        frames.resume()
      },
      async cancel() {
        finished = true
        forgetPointer()
        frames.destroy()
        await stopRenderer(proc, exited)
      },
    },
    { highWaterMark: frameBytes, size: (chunk) => chunk.byteLength },
  )
}

/**
 * Streams frames from `maker-preview://project/<id>` until the page stops fetching it.
 * Pointer samples go back to the same stream with POSTs to its session URL.
 */
export async function makerPreviewResponse(
  request: Request,
  snapshot: () => Promise<MakerSnapshot>,
): Promise<Response> {
  const headers = { 'access-control-allow-origin': '*' }
  const url = new URL(request.url)
  const testSession = url.searchParams.get('test')
  if (url.searchParams.has('console')) {
    const output = scriptConsoles.get(testSession ?? '') ?? {
      errors: {},
      logs: [],
      properties: {},
      shaders: [],
    }
    return Response.json(output, { headers })
  }
  if (url.searchParams.has('declarations')) {
    // Wallpaper Engine's own, read from its install: nothing in them allows shipping them
    const { install } = await snapshot()
    const file = '../ui/dist/monaco/autocomplete/lib.sceneScript.d.ts'
    const source = install && fs.readFile(path.join(install.assetsDir, file), 'utf8')
    return new Response((await source?.catch(() => null)) ?? '', { headers })
  }
  const model = url.searchParams.get('model')
  if (model !== null) {
    const { install } = await snapshot()
    const name = Object.hasOwn(MAKER_MODELS, model) && MAKER_MODELS[model as MakerModelName]
    const data =
      install &&
      name &&
      (await fs.readFile(path.join(install.assetsDir, 'datasets', name)).catch(() => null))
    return data
      ? new Response(data, { headers })
      : new Response('Wallpaper Engine has no such model', { status: 404, headers })
  }
  const language = url.searchParams.get('phrases')
  if (language !== null) {
    if (!WALLPAPER_LANGUAGES.some(({ value }) => value === language))
      return new Response('No such language', { status: 400, headers })
    // Wallpaper Engine's own words for settings, which it has in every language
    const { install } = await snapshot()
    const file = install && path.join(install.assetsDir, '../locale', `ui_${language}.json`)
    const words: unknown = file && JSON.parse(await fs.readFile(file, 'utf8').catch(() => 'null'))
    const phrases = Object.entries(Schema.is(Phrases)(words) ? words : {}).filter(
      ([token, phrase]) => token.startsWith('ui_editor_properties_') && !/[<{]/.test(phrase),
    )
    return Response.json(Object.fromEntries(phrases), { headers })
  }
  const test = request.method === 'POST' && url.searchParams.has('draft')
  if (!test && request.method === 'POST') {
    const frames = pointerStreams.get(request.url)
    if (!frames) return new Response(null, { status: 404, headers })
    const sample = Buffer.from(await request.arrayBuffer())
    if (sample.length !== MAKER_POINTER_SAMPLE_BYTES || sample[4] > 7) {
      return new Response(null, { status: 400, headers })
    }
    if (!frames.destroyed && !frames.writableNeedDrain) frames.write(sample)
    return new Response(null, { status: 204, headers })
  }
  const id = decodeURIComponent(url.pathname.replace(/^\//, ''))
  if (!Schema.is(MakerProjectId)(id))
    return new Response('Not a maker project', { status: 400, headers })
  // Before the project is read, so an edit saved since is not taken by the preview this replaces
  const preset = url.searchParams.get('preset')
  const live: LivePreview = { id, steady: url.searchParams.has('steady'), inSpace: false }
  if (!test && !preset) livePreview = live
  const { install, canStream, canEditLive, canDrawSpace, canUsePaths } = await snapshot()
  live.inSpace = canDrawSpace
  const format = canUsePaths ? 'paths' : 'linux'
  live.format = format
  if (!canStream) {
    return new Response('This Lovely cannot stream frames', { status: 501, headers })
  }
  const dir = path.join(install?.root ?? '', id)
  const project = install && (await readProject(id, dir).catch(() => null))
  if (!project) return new Response('No such project', { status: 404, headers })
  if (preset) {
    const asset = MAKER_PARTICLE_PRESETS.find((item) => item.id === preset)
    if (!asset) return new Response('No such preset', { status: 404, headers })
    const document = newDocument(asset.name, 1920, 1080, null)
    document.layers.push({
      kind: 'particle',
      id: nextMakerId(document),
      name: asset.name,
      preset,
      origin: [960, 540],
      visible: true,
    })
    const projectDir = await fs.mkdtemp(path.join(os.tmpdir(), 'wallpaperx-preset-'))
    if (!process.listeners('exit').includes(removeLiveCopies)) process.on('exit', removeLiveCopies)
    liveCopies.add(projectDir)
    try {
      await writeProject(projectDir, buildProject(document), install.assetsDir)
      request.signal.throwIfAborted()
      return new Response(
        streamProject({
          projectDir,
          assetsDir: install.assetsDir,
          width: 480,
          height: 270,
          fps: MAKER_PREVIEW_FPS / 2,
          pointerSession: request.url,
          preset: true,
        }),
        {
          headers: {
            ...headers,
            'content-type': 'application/octet-stream',
            'cache-control': 'no-store',
          },
        },
      )
    } catch {
      await removeLiveCopy(projectDir)
      return new Response('Could not preview this preset', { status: 500, headers })
    }
  }
  if (test) {
    const draft: unknown = await request.json().catch(() => null)
    if (!testSession || !Schema.is(MakerDraft)(draft))
      return new Response('Invalid test document', { status: 400, headers })
    const copy = await writeLiveCopy(install.root, id, draft.document, {
      test: draft.files ?? [],
      format,
    }).catch(() => null)
    if (!copy)
      return new Response('Could not prepare a temporary preview', { status: 500, headers })
    url.searchParams.delete('draft')
    return new Response(
      streamProject({
        projectDir: copy.dir,
        assetsDir: install.assetsDir,
        ...previewSize(draft.document.width, draft.document.height),
        fps: MAKER_PREVIEW_FPS,
        testSession,
        pointerSession: url.href,
      }),
      {
        headers: {
          ...headers,
          'content-type': 'application/octet-stream',
          'cache-control': 'no-store',
        },
      },
    )
  }
  const { width, height } = project.document
  const zoomed = url.searchParams.get('detail') === 'high'
  // Without a copy, as on a disk that is full or has no hard links, the project itself plays and
  // every edit restarts it
  if (project.document.media) live.shape = mediaShape(project.document)
  else if (canEditLive) {
    const document = live.steady ? withoutShake(project.document) : project.document
    const copy = writeLiveCopy(install.root, id, document, { inSpace: canDrawSpace, format })
    Object.assign(live, await copy.catch(() => undefined))
  }
  if (livePreview !== live) {
    if (live.dir) await removeLiveCopy(live.dir)
    return new Response('A newer preview replaced this one', { status: 409, headers })
  }
  const body = streamProject({
    projectDir: live.dir ?? dir,
    live: live.dir ? live : undefined,
    assetsDir: install.assetsDir,
    ...previewSize(width, height, zoomed ? MAKER_ZOOMED_PREVIEW_SIDE : MAKER_PREVIEW_SIDE),
    fps: zoomed ? MAKER_PREVIEW_FPS / 2 : MAKER_PREVIEW_FPS,
    pointerSession: url.searchParams.has('session') ? request.url : undefined,
  })
  return new Response(body, {
    headers: {
      ...headers,
      'content-type': 'application/octet-stream',
      'cache-control': 'no-store',
    },
  })
}

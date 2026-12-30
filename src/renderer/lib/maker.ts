import { followPose, offsetFollower, samplePath, usedPath } from '@wallpaperx/maker-path'
import { gifSheet, targa } from './maker-images'
import { newParticleSystem } from './maker-particles'
import { detachPath, pathAtStart, setBend } from './maker-paths'
import { curveKeys, sampleKeys } from '@wallpaperx/contracts/maker-animation'
import {
  MAKER_EFFECTS,
  MAKER_HDR_OPTIONS,
  MAKER_FONTS,
  MAKER_LAYER_IMAGES,
  MAKER_MEDIA_EXTENSIONS,
  MAKER_MODEL_EXTENSIONS,
  MAKER_PARTICLE_PRESETS,
  MAKER_SCENE_OPTIONS,
  MAKER_TEXT_PADDING,
  MAKER_SOUND_EXTENSIONS,
  findMakerEffect,
  isMakerComposition,
  isMakerGroup,
  isMakerLayerTurnable,
  makerBindingName,
  makerEffectValue,
  makerLayerEffects,
  type MakerSource,
  makerRig,
  nextMakerId,
  takesMakerEffects,
  type MakerAnimation,
  type MakerBinding,
  type MakerBone,
  type MakerDocument,
  type MakerEffectDefinition,
  type MakerEffectInstance,
  type MakerEffectProperty,
  type MakerLayer,
  type MakerLayerKind,
  type MakerPictureMaterial,
  type MakerImageInput,
  type MakerSceneSettings,
  type MakerUserProperty,
  type MakerValue,
} from '@wallpaperx/contracts/maker'
import { CUSTOM_PARTICLES, PARTICLE_PERSPECTIVE } from '@wallpaperx/contracts/maker-particles'
import { MAKER_SUN, type MakerMaterial } from '@wallpaperx/contracts/maker-material'
import { layerGroup, regroupInSpace } from './maker-space'
export { layerGroup }

// Edits to a maker document. Each returns a new document and leaves the one it was given
// alone, so the editor can hand the result to React and to the save in one go.

/** A picked file the way the maker service takes it: its name and base64 contents. */
export const readImage = (file: File): Promise<MakerImageInput> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.addEventListener('load', () => {
      // A data URL: everything after the comma is the base64 payload
      if (typeof reader.result !== 'string') {
        reject(new Error('The file could not be read'))
        return
      }
      resolve({ name: file.name, data: reader.result.split(',')[1] ?? '' })
    })
    reader.addEventListener('error', () => {
      reject(reader.error ?? new Error('The file could not be read'))
    })
    reader.readAsDataURL(file)
  })

/** Whether a picked or dropped file is a picture the maker takes: a PNG, JPEG, TGA or GIF. */
export const isMakerImage = (file: File): boolean =>
  MAKER_LAYER_IMAGES.some(
    (type) =>
      type === file.type || (type.startsWith('.') && file.name.toLowerCase().endsWith(type)),
  ) || /\.(?:png|jpe?g|gif)$/i.test(file.name)

/** A picture picked for a new project or layer: what the service takes, and how to show it. */
export interface PickedImage {
  image: MakerImageInput
  /** The picture as a data URL, to show before it is uploaded. */
  src: string
  /** A title from the file's name. */
  title: string
}

/** Reads a picked or dropped file; rejects with a message to show when it is not a picture. */
export async function pickImage(file: File, pointFilter = true): Promise<PickedImage> {
  if (!isMakerImage(file)) throw new Error('Pick a PNG, JPEG, TGA or GIF image')
  const title = titleFromFile(file.name)
  if (/\.tga$/i.test(file.name)) {
    const src = await targa(file)
    return { image: { name: file.name.slice(0, -4) + '.png', data: src.split(',')[1] }, src, title }
  }
  const image = await readImage(file)
  const src = `data:${file.type};base64,${image.data}`
  if (file.type === 'image/gif' || /\.gif$/i.test(file.name)) {
    const sheet = await gifSheet(file, pointFilter)
    return { image: { ...image, sheet }, src, title }
  }
  return { image, src, title }
}

/** Reads a picked file; rejects with a message to show when it is not a sound the maker takes. */
export async function pickSound(file: File): Promise<MakerImageInput> {
  const extension = file.name.slice(file.name.lastIndexOf('.')).toLowerCase()
  if (!MAKER_SOUND_EXTENSIONS.some((allowed) => allowed === extension)) {
    throw new Error('Pick an MP3, OGG, WAV or FLAC file')
  }
  if (file.size === 0) throw new Error('That sound file is empty')
  return readImage(file)
}

/** Where a picked file is on disk, for the service to read. */
export function pathOf(file: File, noun: string): string {
  const path = window.electronRpc?.filePath(file)
  if (!path) throw new Error(`${noun} can only be added in the app window`)
  return path
}

/** Where a picked model is on disk; the service finds the files it uses from there. */
export function pickModel(file: File): string {
  const name = file.name.toLowerCase()
  if (!MAKER_MODEL_EXTENSIONS.some((allowed) => name.endsWith(allowed))) {
    throw new Error('Pick a .mdl, OBJ or FBX file, a puppet’s .json or a scene.pkg')
  }
  return pathOf(file, 'Models')
}

/** Where a picked video or web page is on disk; the service copies it from there. */
export function pickMedia(file: File, kind: 'video' | 'web'): string {
  const name = file.name.toLowerCase()
  if (!MAKER_MEDIA_EXTENSIONS[kind].some((allowed) => name.endsWith(allowed))) {
    throw new Error(kind === 'video' ? 'Pick a video file' : 'Pick an HTML file')
  }
  const path = window.electronRpc?.filePath(file)
  if (!path) throw new Error('Videos and web pages can only be added in the app window')
  return path
}

/** A project title from a picked file's name: no extension, separators as spaces. */
export const titleFromFile = (fileName: string): string =>
  fileName
    .replace(/\.[^.]*$/, '')
    .replace(/[_-]+/g, ' ')
    .trim()

/** `items` in the order of `ids`, which a sortable list reports as strings. */
export const inOrder = <T extends { id: number }>(items: T[], ids: string[]): T[] =>
  ids.flatMap((id) => items.find((item) => String(item.id) === id) ?? [])

export const without = <V>(record: Record<string, V> | undefined, key: string): Record<string, V> =>
  Object.fromEntries(Object.entries(record ?? {}).filter(([entry]) => entry !== key))

type ScriptOwner = Pick<MakerSceneSettings, 'scriptBindings'>

/** Everything that can have scripts: the scene, the layers and their effects. */
const scriptOwners = ({ scene, layers }: MakerDocument): ScriptOwner[] => [
  ...(scene ? [scene] : []),
  ...layers.flatMap((layer) => [layer, ...makerLayerEffects(layer)]),
]

const boundNames = (scriptBindings: MakerSceneSettings['scriptBindings']) =>
  Object.values(scriptBindings ?? {}).flatMap(Object.values<string>)

/** The dropdown choice a binding is for. */
export const bindingCondition = (binding: MakerBinding): string | undefined =>
  typeof binding === 'object' && 'condition' in binding ? binding.condition : undefined

const documentBindings = (document: MakerDocument): MakerBinding[] => [
  ...Object.values(document.scene?.bindings ?? {}),
  ...document.layers.flatMap((layer) => [
    ...Object.values(layer.bindings ?? {}),
    ...makerLayerEffects(layer).flatMap((effect) => Object.values(effect.bindings ?? {})),
  ]),
]

// A user property lives only as long as something is bound to it, and so does a dropdown's choice,
// except those added on their own. One an opened wallpaper came with stays too, as what uses it may
// be something Create can't show
export const pruneProperties = (document: MakerDocument): MakerDocument => {
  // A web page reads its settings itself, so nothing here says which it uses
  if (document.media) return document
  const bindings = documentBindings(document)
  const scripted = new Set(
    scriptOwners(document).flatMap(({ scriptBindings }) => boundNames(scriptBindings)),
  )
  const bound = new Set([...bindings.map(makerBindingName), ...scripted])
  const kept = new Set(document.source?.properties)
  const chosen = (name: string, value: string) =>
    bindings.some(
      (binding) => makerBindingName(binding) === name && bindingCondition(binding) === value,
    )
  return {
    ...document,
    properties: document.properties.flatMap((property) => {
      if (property.standalone || kept.has(property.name)) return [property]
      if (!bound.has(property.name)) return []
      // A script's dropdown has the choices the script declares, whether or not anything shows for them
      if (property.type !== 'combo' || scripted.has(property.name)) return [property]
      const options = property.options?.filter(({ value }) => chosen(property.name, value)) ?? []
      const value = options.some((option) => option.value === property.value)
        ? property.value
        : (options[0]?.value ?? property.value)
      return [{ ...property, options, value }]
    }),
  }
}

/** The user properties that start as what follows them is set. Whether a layer shows sets none. */
export const boundProperties = (document: MakerDocument): ReadonlySet<string> => {
  const layers = document.layers.map((layer) => ({
    ...layer,
    bindings: without(layer.bindings, 'visible'),
  }))
  return new Set(documentBindings({ ...document, layers }).map(makerBindingName))
}

// A user property name no other uses: `base`, else `base_2`, `base_3` and so on
export const freeName = (document: MakerDocument, base: string): string => {
  // The wallpaper's own scheme color has a place among the settings too
  const taken = new Set([
    'schemecolor',
    ...document.properties.map(({ name }) => name),
    ...(document.source?.properties ?? []),
  ])
  let name = base
  for (let attempt = 2; taken.has(name); attempt++) name = `${base}_${attempt}`
  return name
}

export const changeLayer = (
  document: MakerDocument,
  id: number,
  change: (layer: MakerLayer) => MakerLayer,
): MakerDocument => ({
  ...document,
  layers: document.layers.map((layer) => (layer.id === id ? change(layer) : layer)),
})

/** A layer that only holds effects, for the layers in it or all those below it. */
export type EffectLayerKind = 'composition' | 'screen' | 'canvas'

/** What the Add menu makes: a kind of layer, or one for effects. */
export type NewLayerKind = MakerLayerKind | EffectLayerKind | 'video'

/** What a layer was added as: its kind, or a layer for effects for a picture without one. */
export const layerKind = (layer: MakerLayer): NewLayerKind =>
  layer.kind !== 'image'
    ? layer.kind
    : isMakerComposition(layer)
      ? (layer.covers ?? 'composition')
      : layer.video
        ? 'video'
        : 'image'

/** Changes a material for every model that has it, as they read one file. */
export const changeModelMaterial = (
  document: MakerDocument,
  file: string,
  edit: Partial<MakerMaterial>,
): MakerDocument => ({
  ...document,
  layers: document.layers.map((layer) => {
    const material = layer.kind === 'model' && layer.materials?.[file]
    if (!material) return layer
    return { ...layer, materials: { ...layer.materials, [file]: { ...material, ...edit } } }
  }),
})

export const addSpriteLayer = (document: MakerDocument): MakerDocument => ({
  ...document,
  layers: [
    ...document.layers,
    {
      kind: 'sprite',
      id: nextMakerId(document),
      name: 'Sprite',
      visible: true,
      origin: [document.width / 2, document.height / 2],
      texture: MAKER_SUN,
      size: 1,
      color: '1 1 1',
      alpha: 1,
      facing: 'screen',
      axis: [0, 1, 0],
      turn: 0,
      glow: true,
    },
  ],
})

type GroupableLayer = Exclude<MakerLayer, { kind: 'sound' | 'path' | 'particle' | 'kept' }>

/**
 * Whether a layer can go in groups. On a canvas pictures, solids, models and lights can; in a 3D
 * scene so can all but a sound, and particles, which the renderer draws apart from their group.
 */
export const canGroup = (document: MakerDocument, layer: MakerLayer): layer is GroupableLayer =>
  !layerCovers(layer) &&
  (document.space
    ? !['sound', 'path', 'particle', 'kept'].includes(layer.kind)
    : ['image', 'solid', 'model', 'light'].includes(layer.kind) && !isMakerGroup(layer))

/** Layers of a canvas that only a renderer drawing 3D scenes keeps in groups and moves by keys. */
export const needsSpace = ({ kind }: MakerLayer) => kind === 'model' || kind === 'light'

/** Whether a layer is in a group, or in one that is in it. */
const isWithin = (document: MakerDocument, layer: MakerLayer, group: number): boolean => {
  const parent = document.layers.find(({ id }) => id === layerGroup(layer))
  return parent !== undefined && (parent.id === group || isWithin(document, parent, group))
}

/** The groups a layer can go in: any but itself and those in it. */
export const groupsFor = (document: MakerDocument, layer: MakerLayer) =>
  document.layers.filter(
    (group) => isMakerGroup(group) && group.id !== layer.id && !isWithin(document, group, layer.id),
  )

/** The ids of the layers that move with one: those in it, and those in them. */
export function layersWithin(document: MakerDocument, id: number): Set<number> {
  const within = new Set([id])
  for (let size = 0; size < within.size;) {
    size = within.size
    for (const layer of document.layers) {
      const parent = layerGroup(layer)
      if (parent !== undefined && within.has(parent)) within.add(layer.id)
    }
  }
  within.delete(id)
  return within
}

// A group's layers stay right under it in the list, in their own order, so a group stacks as one.
// An opened wallpaper draws them wherever it lists them, which moving them would change
const keepGroupsTogether = (document: MakerDocument, layers: MakerLayer[]): MakerLayer[] => {
  if (document.source) return layers
  const grouped = (layer: MakerLayer) =>
    layers.some((group) => isMakerGroup(group) && group.id === layerGroup(layer))
  const withMembers = (layer: MakerLayer): MakerLayer[] =>
    isMakerGroup(layer)
      ? [...layers.filter((member) => layerGroup(member) === layer.id).flatMap(withMembers), layer]
      : [layer]
  return layers.flatMap((layer) => {
    if (grouped(layer)) return []
    return withMembers(layer)
  })
}

/**
 * Reorders the layers to `ids`, which lists them top first, the way the layer list shows them.
 * A group's layers move with it, and a layer dragged out of its group goes back in.
 */
export const reorderLayers = (document: MakerDocument, ids: string[]): MakerDocument => ({
  ...document,
  layers: keepGroupsTogether(document, inOrder(document.layers, ids.toReversed())),
})

/** Whether a layer can go in `parent`, which it can't when that is in it. */
export const canContain = (document: MakerDocument, parent: number | undefined, id: number) =>
  parent !== id && (parent === undefined || !layersWithin(document, id).has(parent))

/**
 * Puts a layer in a group, right under it in the list, or takes it out (`undefined`).
 * It keeps its place and turn on the canvas, whichever way the groups are turned.
 */
export function setLayerGroup(
  document: MakerDocument,
  id: number,
  parent: number | undefined,
): MakerDocument {
  const layer = document.layers.find((item) => item.id === id)
  if (
    !layer ||
    !canGroup(document, layer) ||
    !canContain(document, parent, id) ||
    layerLocked(document, layer) ||
    usedPath(document, layer)
  )
    return document
  const next = regroup(document, id, parent)
  return { ...next, layers: keepGroupsTogether(next, next.layers) }
}

/** Removes a layer; a removed group's layers stay where they are. */
export function removeLayer(document: MakerDocument, id: number): MakerDocument {
  // What follows a removed path stays where it was on it, and what bends along it lies flat again
  const free = document.layers.reduce((current, layer) => {
    if ('follow' in layer && layer.follow?.source === id) return detachPath(current, layer.id)
    return 'bend' in layer && layer.bend?.source === id ? setBend(current, layer.id) : current
  }, document)
  const freed = free.layers
    .filter((layer) => layerGroup(layer) === id)
    .reduce((current, layer) => regroup(current, layer.id, undefined), free)
  return pruneProperties({
    ...freed,
    layers: freed.layers
      .filter((layer) => layer.id !== id)
      .map((layer) =>
        'attach' in layer && layer.attach?.layer === id ? { ...layer, attach: undefined } : layer,
      ),
  })
}

/** The layer that takes a removed one's place: the one under it, or the one over it when it was lowest. */
export function layerReplacing(document: MakerDocument, id: number): MakerLayer | undefined {
  const index = document.layers.findIndex((layer) => layer.id === id)
  return document.layers[index - 1] ?? document.layers[index + 1]
}

/** Canvas pixels per point: Wallpaper Engine draws text at 300 DPI whatever the canvas size. */
export const PIXELS_PER_POINT = 300 / 72

/** A new caption's size: about a ninth of the canvas height, so it reads at preview scale. */
export const defaultTextSize = (document: MakerDocument): number =>
  Math.max(4, Math.round(document.height / 9 / PIXELS_PER_POINT))

export function keyed(owner: Pick<MakerEffectInstance, 'tracks' | 'bindings'>, field: string) {
  return (
    !owner.bindings?.[field] &&
    Object.entries(owner.tracks ?? {}).some(
      ([name, keys]) => name.startsWith(field + '.') && keys.length > 0,
    )
  )
}

/** What a component of a value is at the start of its animation. */
function startValue(
  owner: Pick<MakerEffectInstance, 'tracks' | 'animations'>,
  field: string,
  base: number,
) {
  const animation = owner.animations?.[field.split('.')[0]]
  const keys = curveKeys(owner.tracks?.[field] ?? [], animation?.timing)
  if (field === 'visible.0')
    return (keys.findLast((key) => key.frame <= 0) ?? keys[0])?.value ?? base
  return animation?.relative ? base + sampleKeys(keys, 0, 0) : sampleKeys(keys, 0, base)
}

/** A layer at the start of its animation, still in its group's space. */
export function firstPose(layer: MakerLayer, document?: MakerDocument): MakerLayer {
  const path = document && pathAtStart(document, layer)
  if (path && 'bend' in layer && layer.bend)
    layer = { ...layer, origin: samplePath(path, 0.5).origin }
  else if (path) layer = followPose(path, layer, 0)
  if (!('tracks' in layer) || !layer.tracks) return layer
  const first = (field: string, base: number) => startValue(layer, field, base)
  const origin: [number, number] = [
    first('origin.0', layer.origin[0]),
    first('origin.1', layer.origin[1]),
  ]
  if (!isMakerLayerTurnable(layer)) {
    if (layer.kind === 'light') return { ...layer, origin }
    if (layer.kind !== 'model') return layer
    const rotation = layer.rotation.map((base, axis) => first(`angles.${axis}`, base))
    const [pitch, yaw, roll] = rotation
    return { ...layer, origin, rotation: [pitch, yaw, roll], size: first('scale.0', layer.size) }
  }
  const visible = layer.visible && (!keyed(layer, 'visible') || Boolean(first('visible.0', 1)))
  const rotation = first('angles.2', layer.rotation ?? 0)
  const scale: [number, number] = [
    first('scale.0', layer.scale?.[0] ?? 1),
    first('scale.1', layer.scale?.[1] ?? 1),
  ]
  return {
    ...layer,
    origin,
    visible,
    scale,
    rotation,
    ...(layer.kind === 'text' && { pointSize: first('pointsize.0', layer.pointSize) }),
  }
}

/** Tracks use absolute canvas coordinates, including on members of a group. */
export function translateLayer<Layer extends MakerLayer>(
  layer: Layer,
  dx: number,
  dy: number,
): Layer {
  const origin: [number, number] = [layer.origin[0] + dx, layer.origin[1] + dy]
  if (!('tracks' in layer) || !layer.tracks || layer.animations?.origin?.relative)
    return { ...layer, origin }
  const tracks = { ...layer.tracks }
  ;[dx, dy].forEach((delta, axis) => {
    const field = 'origin.' + axis
    if (delta && tracks[field])
      tracks[field] = tracks[field].map((key) => ({ ...key, value: key.value + delta }))
  })
  return { ...layer, origin, tracks }
}

// One axis of a move: whole pixels on the canvas, but the exact centre and an unchanged value kept
const placeOnAxis = (value: number, current: number, size: number, free: boolean) => {
  if (value === current || value === size / 2) return value
  // Adding 0 turns the -0 a turned group can give into 0
  return Math.round(free ? value : Math.min(size, Math.max(0, value))) + 0
}

/**
 * Whether a layer's own place can lie past the canvas: in a group that moves, scales or turns it,
 * and in an opened wallpaper, which often starts particles and pictures outside it.
 */
export const canLeaveCanvas = (document: MakerDocument, layer: MakerLayer): boolean =>
  document.source !== undefined || layerBox(layer, document).parentAxes !== undefined

/**
 * Moves a layer's centre to a point on the canvas, in whole pixels from the top left. The exact
 * centre and an axis left as it was are kept, even off the pixel grid on an odd-sized canvas. A
 * move that changes nothing returns the same document, so it is not an edit. In a turned group a
 * layer's own place can lie past the canvas while it shows on it, so there it is not a limit.
 */
export function moveLayer(
  document: MakerDocument,
  id: number,
  origin: readonly [number, number],
): MakerDocument {
  const layer = document.layers.find((candidate) => candidate.id === id)
  if (!layer || layerLocked(document, layer)) return document
  if (usedPath(document, layer)) {
    const path = pathAtStart(document, layer)
    if (!path || ('bend' in layer && layer.bend)) return document
    return changeLayer(document, id, (item) => offsetFollower(path, item, [origin[0], origin[1]]))
  }
  const start = firstPose(layer, document).origin
  const free = canLeaveCanvas(document, layer)
  const dx = placeOnAxis(origin[0], start[0], document.width, free) - start[0]
  const dy = placeOnAxis(origin[1], start[1], document.height, free) - start[1]
  if (!dx && !dy) return document
  const within = layersWithin(document, id)
  return {
    ...document,
    layers: document.layers.map((current) => {
      const follows =
        current.id === id ||
        within.has(current.id) ||
        ('attach' in current && current.attach?.layer === id)
      return follows ? translateLayer(current, dx, dy) : current
    }),
  }
}

// Nothing while no player says what is playing
const songScript = `let song = ''

export function mediaPropertiesChanged(event) {
  song = [event.title, event.artist].filter(Boolean).join(' - ')
}

export function update() {
  return song
}`

const clockScript = `export function update() {
  const now = new Date()
  return [now.getHours(), now.getMinutes(), now.getSeconds()]
    .map(value => String(value).padStart(2, '0')).join(':')
}`

/** Captions that come with a script on their text, by what the asset browser calls them. */
const TEXT_PRESETS = new Map([
  ['clock', { name: 'Clock', text: '00:00:00', scripts: { text: clockScript } }],
  ['song', { name: 'Song', text: 'Title - Artist', scripts: { text: songScript } }],
])

export const addTextLayer = (document: MakerDocument, preset = ''): MakerDocument => ({
  ...document,
  layers: [
    ...document.layers,
    {
      kind: 'text',
      id: nextMakerId(document),
      visible: true,
      origin: [document.width / 2, document.height / 2],
      ...(TEXT_PRESETS.get(preset) ?? { name: 'Caption', text: 'Caption' }),
      font: MAKER_FONTS[0].value,
      pointSize: defaultTextSize(document),
      color: '1 1 1',
    },
  ],
})

export const addSolidLayer = (document: MakerDocument): MakerDocument => ({
  ...document,
  layers: [
    ...document.layers,
    {
      kind: 'solid',
      id: nextMakerId(document),
      name: 'Solid color',
      visible: true,
      origin: [document.width / 2, document.height / 2],
      size: [256, 256],
      color: '1 1 1',
    },
  ],
})

/** A new light in front of the canvas, up and to the left, so it shows the shape of what it lights. */
export const addLightLayer = (document: MakerDocument): MakerDocument => ({
  ...document,
  layers: [
    ...document.layers,
    {
      kind: 'light',
      id: nextMakerId(document),
      name: 'Light',
      visible: true,
      origin: [Math.round(document.width / 3), Math.round(document.height / 4)],
      shape: 'point',
      color: '1 1 1',
      intensity: 4,
      radius: Math.max(document.width, document.height),
      depth: Math.round(document.height / 2),
    },
  ],
})

const EFFECT_LAYER_NAMES = {
  composition: 'Composition',
  screen: 'Post-processing',
  canvas: 'Full composition',
} satisfies Record<EffectLayerKind, string>

/**
 * A new layer for effects at the top of the list: an empty composition layer on the canvas's
 * centre, or one that covers the screen or the whole canvas.
 */
export const addEffectLayer = (document: MakerDocument, kind: EffectLayerKind): MakerDocument => ({
  ...document,
  layers: [
    ...document.layers,
    {
      kind: 'image',
      id: nextMakerId(document),
      name: EFFECT_LAYER_NAMES[kind],
      visible: true,
      origin: [document.width / 2, document.height / 2],
      size: kind === 'composition' ? [512, 512] : [document.width, document.height],
      scale: [1, 1],
      effects: [],
      ...(kind !== 'composition' && { covers: kind }),
    },
  ],
})

/** A new empty group on the canvas's centre, at the top of the list. */
export const addGroupLayer = (document: MakerDocument): MakerDocument => ({
  ...document,
  layers: [
    ...document.layers,
    {
      kind: 'group',
      id: nextMakerId(document),
      name: 'Group',
      visible: true,
      origin: [document.width / 2, document.height / 2],
    },
  ],
})

export const addParticleLayer = (document: MakerDocument, presetId = 'snow-2'): MakerDocument => {
  if (presetId === CUSTOM_PARTICLES) {
    return {
      ...document,
      layers: [
        ...document.layers,
        {
          kind: 'particle',
          id: nextMakerId(document),
          name: 'Particle system',
          visible: true,
          origin: [document.width / 2, document.height / 2],
          preset: CUSTOM_PARTICLES,
          system: newParticleSystem(),
        },
      ],
    }
  }
  // Snow storm shows at once in the preview; many presets fade in slowly
  const preset =
    MAKER_PARTICLE_PRESETS.find((candidate) => candidate.id === presetId) ??
    MAKER_PARTICLE_PRESETS.find((candidate) => candidate.support === 'works') ??
    MAKER_PARTICLE_PRESETS[0]
  return {
    ...document,
    layers: [
      ...document.layers,
      {
        kind: 'particle',
        id: nextMakerId(document),
        name: preset.name,
        visible: true,
        origin: [document.width / 2, document.height / 2],
        preset: preset.id,
      },
    ],
  }
}

const changeEffects = (
  document: MakerDocument,
  layerId: number,
  change: (effects: MakerEffectInstance[]) => MakerEffectInstance[],
): MakerDocument =>
  changeLayer(document, layerId, (layer) =>
    takesMakerEffects(layer) ? { ...layer, effects: change(layer.effects ?? []) } : layer,
  )

export const changeEffect = (
  document: MakerDocument,
  layerId: number,
  effectId: number,
  change: (effect: MakerEffectInstance) => MakerEffectInstance,
): MakerDocument =>
  changeEffects(document, layerId, (effects) =>
    effects.map((effect) => (effect.id === effectId ? change(effect) : effect)),
  )

export const addEffect = (document: MakerDocument, layerId: number, effect: string) =>
  changeEffects(document, layerId, (effects) => [
    ...effects,
    { id: nextMakerId(document), effect, visible: true, values: {} },
  ])

export const removeEffect = (document: MakerDocument, layerId: number, effectId: number) =>
  pruneProperties(
    changeEffects(document, layerId, (effects) =>
      effects.filter((effect) => effect.id !== effectId),
    ),
  )

export const reorderEffects = (document: MakerDocument, layerId: number, ids: string[]) =>
  changeEffects(document, layerId, (effects) => inOrder(effects, ids))

/** Changes which animations a puppet or 3D model plays, and how. */
export const changeAnimations = (
  document: MakerDocument,
  layerId: number,
  change: (animations: MakerAnimation[]) => MakerAnimation[],
): MakerDocument =>
  changeLayer(document, layerId, (layer) => {
    if (layer.kind === 'image' && layer.puppet) {
      return {
        ...layer,
        puppet: { ...layer.puppet, animations: change(layer.puppet.animations) },
      }
    }
    if (layer.kind === 'model' && layer.rig) {
      return { ...layer, rig: { ...layer.rig, animations: change(layer.rig.animations) } }
    }
    return layer
  })

/** Plays another of a layer's animations: the first one not playing yet, else its first. */
export const addAnimation = (document: MakerDocument, layerId: number): MakerDocument => {
  const layer = document.layers.find(({ id }) => id === layerId)
  const rig = layer && makerRig(layer)
  const clip =
    rig?.clips.find(({ id }) => !rig.animations.some((playing) => playing.clip === id)) ??
    rig?.clips[0]
  if (!clip) return document
  return changeAnimations(document, layerId, (animations) => [
    ...animations,
    {
      id: nextMakerId(document),
      clip: clip.id,
      rate: 1,
      blend: 1,
      // Over another, it adds to its movement, or it would hide it
      additive: animations.length > 0,
    },
  ])
}

// ── Bones on a picture ─────────────────────────────────────────────────────

/** Whether bones can be placed on a layer: a picture, and not one that came as a puppet. */
export const canHaveBones = (layer: MakerLayer): layer is PictureLayer =>
  layer.kind === 'image' && layer.texture !== undefined && !layer.puppet

/** Where a point of a picture, in its own pixels, shows on the canvas. */
export function pictureToCanvas(
  document: MakerDocument,
  layer: PictureLayer,
  [x, y]: readonly [number, number],
): [number, number] {
  const box = layerBox(layer, document)
  return boxPoint(box, document, [
    (x / layer.size[0] - 0.5) * box.width,
    (y / layer.size[1] - 0.5) * box.height,
  ])
}

/** The point of a picture, in its own pixels and never outside it, at a point on the canvas. */
export function canvasToPicture(
  document: MakerDocument,
  layer: PictureLayer,
  [x, y]: readonly [number, number],
): [number, number] {
  const box = layerBox(layer, document)
  const [along, down] = pointOnBox(box, document, x, y)
  const within = (share: number, size: number) =>
    Math.round(Math.min(1, Math.max(0, share + 0.5)) * size)
  return [within(along / box.width, layer.size[0]), within(down / box.height, layer.size[1])]
}

/** Changes a picture's bones; one without any left is a plain picture again. */
export const changeBones = (
  document: MakerDocument,
  layerId: number,
  change: (bones: MakerBone[]) => MakerBone[],
): MakerDocument =>
  changeLayer(document, layerId, (layer) => {
    if (!canHaveBones(layer)) return layer
    const skeleton = layer.skeleton ?? { id: nextMakerId(document), seconds: 4, bones: [] }
    const bones = change(skeleton.bones)
    return { ...layer, skeleton: bones.length > 0 ? { ...skeleton, bones } : undefined }
  })

/** Places a bone from `joint` to `tip`, on the one that ends where it starts, if any. */
export function addBone(
  document: MakerDocument,
  layerId: number,
  joint: [number, number],
  tip: [number, number],
): MakerDocument {
  return changeBones(document, layerId, (bones) => {
    const length = Math.hypot(tip[0] - joint[0], tip[1] - joint[1])
    const parent = bones.find(
      (bone) => Math.hypot(bone.tip[0] - joint[0], bone.tip[1] - joint[1]) < length / 3,
    )
    const id = Math.max(0, ...bones.map((bone) => bone.id)) + 1
    return [
      ...bones,
      {
        id,
        name: `Bone ${id}`,
        ...(parent && { parent: parent.id }),
        joint: parent ? parent.tip : joint,
        tip,
        reach: Math.max(8, Math.round(length * 0.45)),
        swing: 10,
        times: 1,
        // Each follows the one it hangs on
        delay: parent ? (parent.delay + 0.9) % 1 : 0,
        physics: 'none',
      },
    ]
  })
}

/** Removes a bone; those on it hang on what it hung on. */
export const removeBone = (document: MakerDocument, layerId: number, id: number): MakerDocument =>
  changeBones(document, layerId, (bones) => {
    const removed = bones.find((bone) => bone.id === id)
    return bones.flatMap((bone) => {
      if (bone.id === id) return []
      return bone.parent === id ? [{ ...bone, parent: removed?.parent }] : [bone]
    })
  })

/** Moves a bone's end; the ends of others at the same point stay joined to it. */
export const moveBone = (
  document: MakerDocument,
  layerId: number,
  id: number,
  end: 'joint' | 'tip',
  to: [number, number],
): MakerDocument =>
  changeBones(document, layerId, (bones) => {
    const from = bones.find((bone) => bone.id === id)?.[end]
    if (!from) return bones
    const follow = (point: readonly [number, number]): [number, number] =>
      point[0] === from[0] && point[1] === from[1] ? to : [point[0], point[1]]
    return bones.map((bone) => ({ ...bone, joint: follow(bone.joint), tip: follow(bone.tip) }))
  })

// The string a user property stores for a value: project.json keeps bools as 1 and 0
export const propertyValue = (value: MakerValue) =>
  typeof value === 'boolean' ? (value ? '1' : '0') : String(value)

// Values and bindings live on an effect or on the scene; an owner reads and changes them
interface Owner<S extends MakerSceneSettings> {
  settings: S
  change: (document: MakerDocument, update: (settings: S) => S) => MakerDocument
  /** What a user property it exposes is named after, and how the wallpaper's settings list it. */
  name: string
  title: string
}

const effectOwner = (
  { effects }: MakerDocument,
  layerId: number,
  instance: MakerEffectInstance,
): Owner<MakerEffectInstance> => ({
  settings: instance,
  change: (document, update) => changeEffect(document, layerId, instance.id, update),
  name: instance.effect,
  title: effectName(instance, effects),
})

const sceneOwner = (document: MakerDocument, section: string): Owner<MakerSceneSettings> => ({
  settings: document.scene ?? { values: {} },
  change: (current, update) => ({
    ...current,
    scene: update(current.scene ?? { values: {} }),
  }),
  name: 'scene',
  title: section,
})

/**
 * Sets a value, keeping only changes from the default, and carries it over to the user
 * property bound to it so the two start out the same.
 */
function setValue<S extends MakerSceneSettings>(
  document: MakerDocument,
  owner: Owner<S>,
  property: MakerEffectProperty,
  value: MakerValue,
): MakerDocument {
  // From the values as they are by now: a depth map is set seconds after it was asked for
  const next = owner.change(document, (settings) => {
    const rest = without(settings.values, property.key)
    return {
      ...settings,
      values: value === property.default ? rest : { ...rest, [property.key]: value },
    }
  })
  // A slot's own picture is what shows until a user picks another, so theirs stays empty
  const bound = property.control !== 'texture' && owner.settings.bindings?.[property.key]
  return bound ? setUserValue(next, makerBindingName(bound), propertyValue(value)) : next
}

const setUserValue = (document: MakerDocument, name: string, value: string): MakerDocument =>
  changeUserProperty(document, name, (property) => ({ ...property, value }))

/**
 * Exposes a value as a user property of the wallpaper, or takes it back when it already is
 * one. The user property starts at the current value.
 */
function toggleOwnerBinding<S extends MakerSceneSettings>(
  document: MakerDocument,
  owner: Owner<S>,
  property: MakerEffectProperty,
): MakerDocument {
  if (owner.settings.bindings?.[property.key]) {
    return pruneProperties(
      owner.change(document, (settings) => ({
        ...settings,
        bindings: without(settings.bindings, property.key),
      })),
    )
  }

  const name = freeName(
    document,
    `${owner.name}_${property.key}`
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, '_')
      .replace(/^\d/, '_$&'),
  )

  const userProperty: MakerUserProperty = {
    name,
    text: `${owner.title}: ${property.label}`,
    value: propertyValue(makerEffectValue(owner.settings, property)),
    ...(property.control === 'slider'
      ? { type: 'slider', min: property.min, max: property.max, step: property.step }
      : { type: property.control === 'bool' ? 'bool' : 'color' }),
  }
  const next = owner.change(document, (settings) => ({
    ...settings,
    bindings: { ...settings.bindings, [property.key]: name },
  }))
  return { ...next, properties: [...next.properties, userProperty] }
}

/** Sets an effect property; see `setValue`. */
export const setEffectValue = (
  document: MakerDocument,
  layerId: number,
  instance: MakerEffectInstance,
  property: MakerEffectProperty,
  value: MakerValue,
): MakerDocument => setValue(document, effectOwner(document, layerId, instance), property, value)

/** Whether a picture's own material can be set: a model file brings its own, as does a flag. */
export const hasMaterial = (layer: MakerLayer): layer is PictureLayer =>
  layer.kind === 'image' && layer.texture !== undefined && !layer.puppet && !layer.flag

const changeMaterial = (
  document: MakerDocument,
  layerId: number,
  change: (material: MakerPictureMaterial) => MakerPictureMaterial,
): MakerDocument =>
  changeLayer(document, layerId, (layer) => {
    if (!hasMaterial(layer)) return layer
    const material = change(layer.material ?? { values: {} })
    const plain = Object.keys(material.values).length === 0 && !material.blending
    return { ...layer, material: plain ? undefined : material }
  })

/** Sets a value of a picture's own material, keeping only changes from the default. */
export const setMaterialValue = (
  document: MakerDocument,
  layerId: number,
  { key, default: initial }: MakerEffectProperty,
  value: MakerValue,
): MakerDocument =>
  changeMaterial(document, layerId, (material) => {
    const rest = without(material.values, key) ?? {}
    return { ...material, values: value === initial ? rest : { ...rest, [key]: value } }
  })

/** Sets how a picture goes over what is below it. */
export const setMaterialBlending = (
  document: MakerDocument,
  layerId: number,
  blending: MakerPictureMaterial['blending'],
): MakerDocument =>
  changeMaterial(document, layerId, (material) => ({
    ...material,
    blending: blending === 'translucent' ? undefined : blending,
  }))

/**
 * Whether a property can be handed to a user property: sliders and colours can, and HDR. Its options
 * need a renderer that follows them (`followsHdr`).
 */
export const isBindable = (property: MakerEffectProperty, followsHdr = false) =>
  property.target === 'value' &&
  (property.control === 'slider' || property.control === 'color' || property.key === 'hdr') &&
  (followsHdr || !MAKER_HDR_OPTIONS.includes(property.key))

/** Exposes an effect property as a user property, or takes it back; see `toggleOwnerBinding`. */
export const toggleBinding = (
  document: MakerDocument,
  layerId: number,
  instance: MakerEffectInstance,
  property: MakerEffectProperty,
): MakerDocument => toggleOwnerBinding(document, effectOwner(document, layerId, instance), property)

/** Sets a scene option; see `setValue`. */
export const setSceneValue = (
  document: MakerDocument,
  property: MakerEffectProperty,
  value: MakerValue,
): MakerDocument => setValue(document, sceneOwner(document, ''), property, value)

/** Exposes a scene option as a user property named for its section, or takes it back. */
export const toggleSceneBinding = (
  document: MakerDocument,
  section: string,
  property: MakerEffectProperty,
): MakerDocument => toggleOwnerBinding(document, sceneOwner(document, section), property)

/** Takes a user property out of the wallpaper's settings, unbinding whatever drove it. */
export function removeUserProperty(document: MakerDocument, name: string): MakerDocument {
  const unbindScripts = <T extends ScriptOwner>(owner: T): T =>
    boundNames(owner.scriptBindings).includes(name)
      ? {
          ...owner,
          scriptBindings: Object.fromEntries(
            Object.entries(owner.scriptBindings ?? {}).map(([key, bound]) => [
              key,
              Object.fromEntries(Object.entries(bound).filter(([, user]) => user !== name)),
            ]),
          ),
        }
      : owner
  const unbind = <T extends ScriptOwner & { bindings?: Record<string, MakerBinding> }>(
    layer: T,
  ): T => {
    const owner = unbindScripts(layer)
    return owner.bindings &&
      Object.values(owner.bindings).some((bound) => makerBindingName(bound) === name)
      ? {
          ...owner,
          bindings: Object.fromEntries(
            Object.entries(owner.bindings).filter(([, bound]) => makerBindingName(bound) !== name),
          ),
        }
      : owner
  }
  return pruneProperties({
    ...document,
    properties: document.properties.filter((property) => property.name !== name),
    ...(document.scene && { scene: unbind(document.scene) }),
    layers: document.layers.map((layer) => {
      const unbound = unbind(layer)
      return takesMakerEffects(unbound) && unbound.effects
        ? { ...unbound, effects: unbound.effects.map(unbind) }
        : unbound
    }),
  })
}

/** What a web project's setting of each type starts as. */
const NEW_SETTINGS = {
  bool: { value: '1' },
  slider: { value: '50', min: 0, max: 100, step: 1 },
  color: { value: '1 1 1' },
  combo: { value: 'option1', options: [{ label: 'Option 1', value: 'option1' }] },
  textinput: { value: '' },
} satisfies Partial<Record<MakerUserProperty['type'], Partial<MakerUserProperty>>>
/** The types a web project's setting can have here. */
export type WebSettingType = keyof typeof NEW_SETTINGS

/** Adds a setting to a web project, or changes the type of the one `name`, which resets its value. */
export function setPropertyType(
  document: MakerDocument,
  type: WebSettingType,
  name?: string,
): MakerDocument {
  const made = (base: Pick<MakerUserProperty, 'name' | 'text' | 'source'>) => ({
    ...base,
    ...NEW_SETTINGS[type],
    type,
  })
  if (name !== undefined) {
    return changeUserProperty(document, name, (property) =>
      property.type === type
        ? property
        : made({
            name,
            text: property.text,
            ...(property.source !== undefined && { source: property.source }),
          }),
    )
  }
  const property = made({ name: freeName(document, 'setting'), text: 'New setting' })
  return { ...document, properties: [...document.properties, property] }
}

/** The key a page reads a setting by, unless another has it or it can't be one. */
export function renameProperty(document: MakerDocument, name: string, next: string): MakerDocument {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(next) || next === 'schemecolor') return document
  if (document.properties.some((property) => property.name === next)) return document
  return changeUserProperty(document, name, (property) => {
    // One an opened wallpaper came with is found by the name it had there, and can go back to it
    const own = document.source?.properties ?? []
    const source = property.source ?? (own.includes(name) ? name : undefined)
    if (own.includes(next) && next !== source) return property
    const { source: _source, ...rest } = property
    return { ...rest, name: next, ...(source !== undefined && source !== next && { source }) }
  })
}

/** Changes a user property: how the wallpaper's settings name it, its value or its choices. */
export const changeUserProperty = (
  document: MakerDocument,
  name: string,
  change: (property: MakerUserProperty) => MakerUserProperty,
): MakerDocument => ({
  ...document,
  properties: document.properties.map((property) =>
    property.name === name ? change(property) : property,
  ),
})

/** Sets a caption's text, and the text box in the wallpaper's settings that drives it. */
export function setCaption(document: MakerDocument, layerId: number, text: string): MakerDocument {
  const next = changeLayer(document, layerId, (layer) =>
    layer.kind === 'text' ? { ...layer, text } : layer,
  )
  const bound = document.layers.find(({ id }) => id === layerId)?.bindings?.text
  return bound ? setUserValue(next, makerBindingName(bound), text) : next
}

/**
 * Lets a caption's text be typed in the wallpaper's settings, as a text box that starts at the
 * caption, or takes the text box back.
 */
export function toggleCaptionInput(document: MakerDocument, layerId: number): MakerDocument {
  const layer = document.layers.find(({ id }) => id === layerId)
  if (layer?.kind !== 'text') return document
  if (layer.bindings?.text) {
    return pruneProperties(
      changeLayer(document, layerId, (current) => ({
        ...current,
        bindings: without(current.bindings, 'text'),
      })),
    )
  }
  const name = freeName(document, 'caption')
  const next = changeLayer(document, layerId, (current) => ({
    ...current,
    bindings: { ...current.bindings, text: name },
  }))
  return {
    ...next,
    properties: [
      ...next.properties,
      { name, text: 'Caption', type: 'textinput', value: layer.text },
    ],
  }
}

/**
 * Shows a layer only while a dropdown in the wallpaper's settings has one of its choices
 * picked or a `checkbox` is on, or always when `when` is absent. Without a `condition` the layer gets a new choice of
 * its own, named after it, and without a `name` a new dropdown too. Choices no layer uses go.
 */
export function showLayerWhen(
  document: MakerDocument,
  layerId: number,
  when?: { name?: string; condition?: string } | { checkbox: string },
): MakerDocument {
  const layer = document.layers.find(({ id }) => id === layerId)
  if (!layer) return document
  let next = document
  let binding: MakerBinding | undefined
  if (when && 'checkbox' in when) binding = when.checkbox
  else if (when) {
    const name = when.name ?? freeName(document, 'choice')
    if (!when.name) {
      next = {
        ...next,
        properties: [
          ...next.properties,
          { name, text: 'Choice', type: 'combo', value: '1', options: [] },
        ],
      }
    }
    let condition = when.condition
    if (condition === undefined) {
      const options = next.properties.find((property) => property.name === name)?.options ?? []
      const added = String(Math.max(0, ...options.map(({ value }) => Number(value) || 0)) + 1)
      condition = added
      next = changeUserProperty(next, name, (property) => ({
        ...property,
        options: [...options, { label: layerLabel(layer), value: added }],
      }))
    }
    binding = { name, condition }
  }
  return pruneProperties(
    changeLayer(next, layerId, (current) => ({
      ...current,
      bindings: binding
        ? { ...current.bindings, visible: binding }
        : without(current.bindings, 'visible'),
    })),
  )
}

// ── What the editor offers ─────────────────────────────────────────────────

const UNCHANGED = 'No visible change until you adjust it'

// What to expect from effects that show nothing in the preview at first
const EFFECT_NOTES: Record<string, { text: string; untilChanged?: boolean; untilPicked?: string }> =
  {
    blend: {
      text: 'Paint or pick a blend texture to blend over the picture',
      untilPicked: 'texture_1',
    },
    blendgradient: {
      text: 'Paint or pick a blend texture to reveal over the picture',
      untilPicked: 'texture_1',
    },
    cursorripple: { text: 'Move the pointer over the preview to see it' },
    depthshimmer: {
      text: 'Make, paint or pick a depth map for the light to run along',
      untilPicked: 'texture_1',
    },
    fire: { text: 'Paint or pick a flow map to place the fire', untilPicked: 'texture_1' },
    opacity: { text: UNCHANGED, untilChanged: true },
    perspective: { text: UNCHANGED, untilChanged: true },
    shake: {
      text: 'Paint or pick a shake direction map to move part of the picture',
      untilPicked: 'texture_1',
    },
    skew: { text: UNCHANGED, untilChanged: true },
    transform: { text: UNCHANGED, untilChanged: true },
    waterflow: {
      text: 'Paint or pick a flow map to animate water movement',
      untilPicked: 'texture_1',
    },
    colorkey: { text: UNCHANGED, untilChanged: true },
    motionblur: { text: 'Only shows on a picture that moves' },
  }

const CORNERS = ['Top left', 'Top right', 'Bottom right', 'Bottom left']

/**
 * A property's name as the editor shows it: the catalog's p0 to p3 read as the corners of the
 * area they frame, or as a line's start and end when an effect has only two.
 */
export function makerPropertyLabel(
  definition: MakerEffectDefinition,
  property: MakerEffectProperty,
): string {
  const point = /^p([0-3])$/.exec(property.label)
  if (!point) return property.label
  const corners = definition.properties.some(({ label }) => label === 'p3')
  return (corners ? CORNERS : ['Start', 'End'])[Number(point[1])] ?? property.label
}

/**
 * What to expect from an effect that shows nothing in the preview: one that starts as a no-op,
 * until a setting is changed or a texture picked for it, or one the preview cannot show. It asks
 * to paint only where the layer can be painted (`canPaint`).
 */
export function effectNote(
  effect: string,
  canPaint: boolean,
  instance?: Pick<MakerEffectInstance, 'values'>,
): string | undefined {
  const note = EFFECT_NOTES[effect]
  const text = canPaint ? note?.text : note?.text.replace(/^(Make, paint|Paint) or pick/, 'Pick')
  if (!note || !instance) return text
  const settled = note.untilPicked
    ? Boolean(instance.values[note.untilPicked])
    : note.untilChanged && Object.keys(instance.values).length > 0
  return settled ? undefined : text
}

/**
 * Built-in effects the editor offers, by catalog group in catalog order. Effects the renderer
 * draws as a blank or failed frame are left out.
 */
export const MAKER_EFFECT_GROUPS: Array<{ group: string; effects: MakerEffectDefinition[] }> =
  Object.entries(
    Object.groupBy(
      MAKER_EFFECTS.filter((effect) => effect.support !== 'broken'),
      (effect) => effect.group,
    ),
  ).map(([group, effects = []]) => ({ group, effects }))

/** A catalog group's name as a heading: `colorize` → `Colorize`. */
export const groupLabel = (group: string): string => group.charAt(0).toUpperCase() + group.slice(1)

/** An effect's description as plain text, without the catalog's HTML tags. */
export const makerEffectSummary = (effect: MakerEffectDefinition): string =>
  effect.description
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim()

/**
 * The offered effects whose name, description or group holds every word of `query`, best match
 * first: a name equal to the query, then one starting with it, then one holding every word, then
 * the rest, each in catalog order.
 */
export function searchMakerEffects(
  query: string,
  own: MakerDocument['effects'] = [],
): MakerEffectDefinition[] {
  const typed = query.trim().toLowerCase()
  const words = typed.split(/\s+/).filter(Boolean)
  const rank = (effect: MakerEffectDefinition) => {
    const name = effect.name.toLowerCase()
    if (name === typed) return 0
    if (name.startsWith(typed)) return 1
    return words.every((word) => name.includes(word)) ? 2 : 3
  }
  const groups = [{ group: 'This project', effects: own }, ...MAKER_EFFECT_GROUPS]
  return groups
    .flatMap(({ group, effects }) =>
      effects.filter((effect) => {
        const text = `${effect.name} ${makerEffectSummary(effect)} ${group}`.toLowerCase()
        return words.every((word) => text.includes(word))
      }),
    )
    .toSorted((a, b) => rank(a) - rank(b))
}

/** Particle presets the editor offers, leaving out those the renderer cannot draw. */
export const MAKER_PARTICLE_OPTIONS = MAKER_PARTICLE_PRESETS.filter(
  (preset) => preset.support !== 'broken',
)

/** A caveat for a particle preset the preview may show slowly or barely, if it is one. */
export function particleNote(preset: string): string | undefined {
  return MAKER_PARTICLE_PRESETS.find(({ id }) => id === preset)?.support === 'neutral'
    ? 'May take a while to appear, or show little in this preview'
    : undefined
}

/** What the layer list calls a layer: its caption, its preset, or its picture's name. */
export function layerLabel(layer: MakerLayer): string {
  if (layer.kind === 'text' && layer.name === 'Caption') return layer.text.trim() || layer.name
  if (layer.kind === 'particle') {
    const preset = MAKER_PARTICLE_PRESETS.find((entry) => entry.id === layer.preset)
    if (preset?.name === layer.name) return preset.label
  }
  return layer.name
}

/**
 * A row under a layer in the layer list, whose settings the Effects pane shows: the layer's own
 * settings (a caption's text, a particle preset), or one of its effects by its id.
 * Where a layer sits is in its own pane, so it has no row.
 */
export type LayerPart = 'settings' | number

/** What an effect is called: the name its author gave it, or the one in the catalog. */
export const effectName = (
  { name, effect }: MakerEffectInstance,
  own?: MakerDocument['effects'],
): string => name ?? findMakerEffect(effect, own)?.name ?? effect

const SETTINGS_TITLES = {
  image: 'Look',
  model: '3D model',
  solid: 'Fill',
  text: 'Caption',
  particle: 'Particles',
  path: 'Path editing',
  sound: 'Sound',
  light: 'Light',
  camera: 'Camera',
  sprite: 'Sprite',
  group: 'Group',
  kept: 'Layer',
} as const

/**
 * A layer's rows, in the order the list shows them: its own settings, then its effects, first
 * applied first.
 */
export const layerParts = (layer: MakerLayer): LayerPart[] => [
  'settings',
  ...makerLayerEffects(layer).map((effect) => effect.id),
]

/** What a row under a layer is called: its effect's name, or the group of settings it holds. */
export function partTitle(
  layer: MakerLayer,
  part: LayerPart,
  own?: MakerDocument['effects'],
): string {
  if (typeof part === 'number') {
    const effect = makerLayerEffects(layer).find(({ id }) => id === part)
    return effect ? effectName(effect, own) : 'Effect'
  }
  return SETTINGS_TITLES[layer.kind]
}

/** The row picked after an effect is removed: the effect under it, else over it, else none. */
export function partReplacing(layer: MakerLayer, effectId: number): LayerPart | null {
  const effects = makerLayerEffects(layer)
  const index = effects.findIndex(({ id }) => id === effectId)
  if (index < 0) return null
  return (effects[index + 1] ?? effects[index - 1])?.id ?? null
}

/** Shows a hidden effect, or hides a shown one. */
export const toggleEffect = (document: MakerDocument, layerId: number, effectId: number) =>
  changeEffect(document, layerId, effectId, (effect) => ({ ...effect, visible: !effect.visible }))

/** A picture, or a composition layer. */
export type PictureLayer = Extract<MakerLayer, { kind: 'image' }>

/**
 * Whether the brush can paint an effect's textures over a layer: only a picture. The renderer
 * stretches them over a caption's text as its font measures it, which the editor only estimates,
 * and other text, or another font, moves the letters out from under what was painted.
 */
export const canPaint = (layer: MakerLayer): layer is PictureLayer => layer.kind === 'image'

// ── Where layers sit on the canvas ─────────────────────────────────────────

/** A rectangle on the canvas in pixels from the top left, the way the preview draws it. */
export interface CanvasBox {
  left: number
  top: number
  width: number
  height: number
  /** Degrees, as on the layer: about its X axis, then its Y axis, then clockwise. */
  tiltX?: number
  tiltY?: number
  rotation?: number
  /** Drawn through the scene's camera, so a tilted box's near side is larger. */
  perspective?: boolean
  inheritedPerspective?: boolean
  /** World-space axes and centre depth after applying the parent's transform. */
  parentAxes?: Axes
  /** How much the parent scales what is in it. */
  parentScale?: readonly [number, number]
  depth?: number
}

// A character of Roboto Mono, the default font, as shares of the font's size
const CHARACTER_WIDTH = 0.6
export const ROW_HEIGHT = 1.32
// A particle layer or group has no size of its own; it is picked within this share of the canvas
const PARTICLE_REACH = 0.04

/** Whether a particle preset draws its near side larger by itself. */
export const presetPerspective = (preset: string): boolean =>
  MAKER_PARTICLE_PRESETS.find(({ id }) => id === preset)?.perspective ?? false

// The corners of a box each edge joins, a corner being one bit per axis: high or low
const BOX_EDGES = [0, 1, 2].flatMap((axis) =>
  [0, 1, 2, 3, 4, 5, 6, 7].flatMap((corner) =>
    corner & (1 << axis) ? [] : [[corner, corner | (1 << axis)] as const],
  ),
)

/** The edges of the box around a 3D model on the canvas, turned the way the renderer turns it. */
export function modelEdges(layer: MakerLayer & { kind: 'model' }) {
  const half = layer.extent / 2
  const bounds = layer.bounds ?? [-half, -half, -half, half, half, half]
  const [pitch, yaw, roll] = layer.rotation.map((degrees) => (degrees * Math.PI) / 180)
  const turn = (a: number, b: number, angle: number) => [
    a * Math.cos(angle) - b * Math.sin(angle),
    a * Math.sin(angle) + b * Math.cos(angle),
  ]
  // `CModel::updateMatrices` with the canvas's Y down: around X, then Y, then Z
  const corners = Array.from({ length: 8 }, (_, corner): [number, number] => {
    let [x, y, z] = [0, 1, 2].map(
      (axis) => (bounds[corner & (1 << axis) ? axis + 3 : axis] * layer.size) / layer.extent,
    )
    ;[y, z] = turn(-y, z, -pitch)
    ;[z, x] = turn(z, x, yaw)
    ;[x, y] = turn(x, y, roll)
    return [layer.origin[0] + x, layer.origin[1] + y]
  })
  return BOX_EDGES.map(([from, to]) => [corners[from], corners[to]] as const)
}

// The area a layer covers before it or its group turns
function flatBox(layer: MakerLayer, document: MakerDocument): CanvasBox {
  if (layer.kind === 'text') return captionBox(layer)
  if (layer.kind === 'model') {
    const points = modelEdges(layer).flat()
    const [xs, ys] = [0, 1].map((axis) => points.map((point) => point[axis]))
    const [left, top] = [Math.min(...xs), Math.min(...ys)]
    return { left, top, width: Math.max(...xs) - left, height: Math.max(...ys) - top }
  }
  const reach = Math.min(document.width, document.height) * PARTICLE_REACH * 2
  const [width, height] =
    layer.kind === 'image' || layer.kind === 'solid'
      ? layer.size
      : layer.kind === 'sound'
        ? [0, 0]
        : [reach, reach]
  return { left: layer.origin[0] - width / 2, top: layer.origin[1] - height / 2, width, height }
}

/** How a group draws the layers in it at the start of its animation. */
interface GroupFrame {
  /** Where the group is, which its layers' own places are around. */
  rest: readonly [number, number]
  origin: Vector
  scale: [number, number]
  axes: Axes
  perspective: boolean
  /** It leaves the layers in it where they are, as they are. */
  still: boolean
}

/** The group a layer is in, with the groups that one is in. */
function groupFrame(document: MakerDocument, member: MakerLayer): GroupFrame | null {
  const group = document.layers.find(({ id }) => id === layerGroup(member))
  if (!group) return null
  const pose = firstPose(group, document)
  const own = axes(isMakerLayerTurnable(pose) ? pose : {})
  const [x, y] = pose.origin
  const scale = (isMakerLayerTurnable(pose) && pose.scale) || ([1, 1] as [number, number])
  const turned = isMakerLayerTurnable(pose) && (pose.rotation || pose.tiltX || pose.tiltY)
  const moved = x !== group.origin[0] || y !== group.origin[1]
  const frame: GroupFrame = {
    rest: group.origin,
    origin: [x, y, 0],
    scale,
    axes: own,
    perspective: group.kind === 'image' && group.perspective === true,
    still: !turned && !moved && scale[0] === 1 && scale[1] === 1,
  }
  const outer = groupFrame(document, group)
  if (!outer) return frame
  return {
    ...frame,
    origin: inGroup(outer, frame.origin),
    scale: [scale[0] * outer.scale[0], scale[1] * outer.scale[1]],
    axes: withinAxes(outer.axes, own),
    perspective: frame.perspective || outer.perspective,
    still: frame.still && outer.still,
  }
}

// Where a place in a group shows on the canvas
function inGroup({ rest, origin, scale, axes }: GroupFrame, [x, y, z]: Vector): Vector {
  const [dx, dy, dz] = rotate(axes, [(x - rest[0]) * scale[0], (y - rest[1]) * scale[1], z])
  return [origin[0] + dx, origin[1] + dy, origin[2] + dz]
}

/**
 * The area a layer covers on the canvas where the paused preview draws it, at the start of its
 * animation and with its group's: a picture's scaled size, a caption's estimated extent, or a
 * small square around a particle emitter or a group's centre.
 */
export function layerBox(layer: MakerLayer, document: MakerDocument): CanvasBox {
  const pose = firstPose(layer, document)
  const box = flatBox(pose, document)
  if (pose.kind === 'model' || pose.kind === 'light') {
    const group = groupFrame(document, layer)
    if (!group || group.still) return box
    const [x, y] = inGroup(group, [...pose.origin, 0])
    const [sx, sy] = pose.kind === 'model' ? group.scale : [1, 1]
    return {
      ...box,
      left: x + (box.left - pose.origin[0]) * sx,
      top: y + (box.top - pose.origin[1]) * sy,
      width: box.width * sx,
      height: box.height * sy,
      parentAxes: group.axes,
      parentScale: group.scale,
    }
  }
  if (!isMakerLayerTurnable(pose)) return box
  if (pose.scale) {
    const [sx, sy] = pose.scale
    box.left = pose.origin[0] + (box.left - pose.origin[0]) * sx
    box.top = pose.origin[1] + (box.top - pose.origin[1]) * sy
    box.width *= sx
    box.height *= sy
  }
  if (pose.tiltX) box.tiltX = pose.tiltX
  if (pose.tiltY) box.tiltY = pose.tiltY
  if (pose.rotation) box.rotation = pose.rotation
  const deep =
    pose.kind === 'particle' && pose.system
      ? // A system made here has its own switch, whatever its layer had set for the preset
        (Number(pose.system.values.flags ?? 0) & PARTICLE_PERSPECTIVE) !== 0
      : pose.kind !== 'group' &&
        (pose.perspective ?? (pose.kind === 'particle' && presetPerspective(pose.preset)))
  if (deep) box.perspective = true

  // A caption turns about its origin, which its alignment puts off its middle
  const [x, y] = pose.origin
  const [offsetX, offsetY, offsetZ] = rotate(axes(box), [
    box.left + box.width / 2 - x,
    box.top + box.height / 2 - y,
    0,
  ])
  let middle: Vector = [x + offsetX, y + offsetY, offsetZ]

  const group = groupFrame(document, layer)
  if (group?.perspective) {
    box.inheritedPerspective = true
    box.perspective = true
  }
  if (group && !group.still) {
    middle = inGroup(group, middle)
    box.parentAxes = group.axes
    box.parentScale = group.scale
    box.width *= group.scale[0]
    box.height *= group.scale[1]
  }
  box.left = middle[0] - box.width / 2
  box.top = middle[1] - box.height / 2
  if (middle[2]) box.depth = middle[2]
  return box
}

// Where the text is drawn around its origin, as the share of its size before the origin
const SHARE_BEFORE = { left: 0, top: 0, center: 0.5, right: 1, bottom: 1 } as const

function captionBox(layer: Extract<MakerLayer, { kind: 'text' }>): CanvasBox {
  const fontSize = layer.pointSize * PIXELS_PER_POINT
  const [letterSpacing, rowSpacing] = layer.spacing ?? [0, 0]
  // Letters pushed closer than this only overlap
  const letter = Math.max(1, fontSize * CHARACTER_WIDTH + letterSpacing)
  const rows = captionRows(layer.text, (layer.maxWidth ?? Infinity) / letter).slice(
    0,
    layer.maxRows,
  )
  const longest = Math.max(1, ...rows.map((row) => row.length))
  // Justified rows that wrapped fill the whole limit
  const wrapped = rows.length > layer.text.split('\n').length
  const width = layer.justify && layer.maxWidth && wrapped ? layer.maxWidth : longest * letter
  const height = Math.max(fontSize, rows.length * (fontSize * ROW_HEIGHT + rowSpacing))
  const padding = layer.background === undefined ? 0 : (layer.padding ?? MAKER_TEXT_PADDING)
  return {
    left: layer.origin[0] - width * SHARE_BEFORE[layer.horizontalAlign ?? 'center'] - padding,
    top: layer.origin[1] - height * SHARE_BEFORE[layer.verticalAlign ?? 'center'] - padding,
    width: width + padding * 2,
    height: height + padding * 2,
  }
}

// Wraps lines after the last word that fits, and splits a word longer than a whole row
function captionRows(text: string, characters: number): string[] {
  const lines = text.split('\n')
  if (characters === Infinity) return lines
  const most = Math.max(1, Math.floor(characters))
  const row = new RegExp(`\\S.{0,${most - 1}}(?=\\s|$)|\\S{1,${most}}`, 'g')
  return lines.flatMap((line) => line.match(row) ?? [''])
}

/** The scene's zoom: the renderer magnifies the canvas this much about its centre. */
export const sceneZoom = (document: MakerDocument): number =>
  Number(document.scene?.values.zoom ?? 1) || 1

const DEFAULT_PERSPECTIVE_FOV = MAKER_SCENE_OPTIONS.find(
  ({ key }) => key === 'perspectiveoverridefov',
)?.default

/**
 * How far the scene's camera is from the canvas, as a share of the preview's height. It looks at
 * the canvas's centre, and only layers drawn in perspective show its distance.
 */
export const cameraDistance = (document: MakerDocument): number => {
  const fov = Number(document.scene?.values.perspectiveoverridefov ?? DEFAULT_PERSPECTIVE_FOV)
  return 0.5 / Math.tan(toRadians(fov) / 2)
}

/**
 * A direction on the canvas along a box's own sides, for a box that is turned or tilted. In
 * degrees, counterclockwise from right.
 */
export function directionOnBox(box: CanvasBox, degrees: number): number {
  const angle = toRadians(degrees)
  const [x, y] = alongGroup(boxAxes(box), Math.cos(angle), -Math.sin(angle))
  return (Math.atan2(-y, x) * 180) / Math.PI
}

// How far the camera is from the canvas, in canvas pixels
const cameraToCanvas = (document: MakerDocument) =>
  (cameraDistance(document) * document.height) / sceneZoom(document)

/** Where a box on the canvas shows in the zoomed preview, in canvas pixels. */
export function zoomBox(box: CanvasBox, document: MakerDocument): CanvasBox {
  const zoom = sceneZoom(document)
  return {
    ...box,
    ...(box.depth && { depth: box.depth * zoom }),
    left: document.width / 2 + (box.left - document.width / 2) * zoom,
    top: document.height / 2 + (box.top - document.height / 2) * zoom,
    width: box.width * zoom,
    height: box.height * zoom,
  }
}

/** The canvas point under a point of the zoomed preview, both in canvas pixels. */
export function unzoomPoint(document: MakerDocument, x: number, y: number): [number, number] {
  const zoom = sceneZoom(document)
  return [
    document.width / 2 + (x - document.width / 2) / zoom,
    document.height / 2 + (y - document.height / 2) / zoom,
  ]
}

/** Whether a layer is a picture filling the whole canvas: the backdrop the others sit on. */
export function coversCanvas(layer: MakerLayer, document: MakerDocument): boolean {
  if (layer.kind !== 'image') return false
  const box = layerBox(layer, document)
  return (
    !box.parentAxes &&
    !box.rotation &&
    !box.tiltX &&
    !box.tiltY &&
    box.left <= 0 &&
    box.top <= 0 &&
    box.left + box.width >= document.width &&
    box.top + box.height >= document.height
  )
}

/**
 * Whether the preview draws a layer: shown, while a dropdown drives it its choice picked, and
 * its group drawn too.
 */
export function isLayerShown(document: MakerDocument, layer: MakerLayer): boolean {
  const group = document.layers.find(({ id }) => id === layerGroup(layer))
  if (group && !isLayerShown(document, group)) return false
  const binding = layer.bindings?.visible
  if (!layer.visible || !binding) return layer.visible
  const property = document.properties.find(({ name }) => name === makerBindingName(binding))
  return !property || property.value === (bindingCondition(binding) ?? '1')
}

/** Whether a layer covers the screen or the canvas, so it has no place of its own. */
export const layerCovers = (layer: MakerLayer): boolean =>
  layer.kind === 'image' && layer.covers !== undefined

/**
 * Whether a layer stays where it is. A lock also keeps a layer, or the members of a locked group,
 * out of canvas hit testing, as does covering everything.
 */
export function layerLocked(document: MakerDocument, layer: MakerLayer): boolean {
  if (layerCovers(layer)) return true
  const parent = layerGroup(layer)
  return Boolean(
    layer.locked ||
    (parent !== undefined && document.layers.find(({ id }) => id === parent)?.locked),
  )
}

/** Whether the paused preview draws a layer, which its animation or its group's can start hidden. */
export const isShownAtStart = (document: MakerDocument, layer: MakerLayer): boolean =>
  isLayerShown(
    { ...document, layers: document.layers.map((item) => firstPose(item)) },
    firstPose(layer, document),
  )

type Vector = [number, number, number]
const dot = (a: Vector, b: Vector) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

type Axes = [Vector, Vector, Vector]

function rotate([a, b, c]: Axes, [x, y, z]: Vector): Vector {
  return [
    a[0] * x + b[0] * y + c[0] * z,
    a[1] * x + b[1] * y + c[1] * z,
    a[2] * x + b[2] * y + c[2] * z,
  ]
}

function axes(box: Pick<CanvasBox, 'tiltX' | 'tiltY' | 'rotation'>): Axes {
  const [tiltX, tiltY, turn] = [box.tiltX, box.tiltY, box.rotation].map((degrees) =>
    toRadians(degrees ?? 0),
  )
  const [sinX, cosX] = [Math.sin(tiltX), Math.cos(tiltX)]
  const [sinY, cosY] = [Math.sin(tiltY), Math.cos(tiltY)]
  const [sin, cos] = [Math.sin(turn), Math.cos(turn)]
  // The box's sides and the direction it faces, with Z towards the viewer
  const across: Vector = [cos * cosY, sin * cosY, -sinY]
  const down: Vector = [cos * sinX * sinY - sin * cosX, sin * sinX * sinY + cos * cosX, sinX * cosY]
  const facing: Vector = [
    cos * cosX * sinY + sin * sinX,
    sin * cosX * sinY - cos * sinX,
    cosX * cosY,
  ]

  return [across, down, facing]
}

/** Columns of the rotation used by both CSS and canvas picking. */
export function boxAxes(box: CanvasBox): Axes {
  const local = axes(box)
  const parent = box.parentAxes
  return parent ? withinAxes(parent, local) : local
}

const withinAxes = (outer: Axes, [across, down, facing]: Axes): Axes => [
  rotate(outer, across),
  rotate(outer, down),
  rotate(outer, facing),
]

// How far along a turned group's sides goes that far across and down the canvas, seen flat. A
// group seen edge-on has no such distance, so it counts as not turned
function alongGroup([across, down]: Axes, dx: number, dy: number): [number, number] {
  const area = across[0] * down[1] - down[0] * across[1]
  if (Math.abs(area) < 1e-6) return [dx, dy]
  return [(dx * down[1] - dy * down[0]) / area, (dy * across[0] - dx * across[1]) / area]
}

// A distance along a group's sides, in its layers' own pixels. A group shrunk to nothing on an
// axis has nowhere to move them along it
const unscaled = ([x, y]: readonly [number, number], scale: readonly [number, number] = [1, 1]) =>
  [scale[0] ? x / scale[0] : 0, scale[1] ? y / scale[1] : 0] as const

/** A layer's place after a step across the canvas, which its group may turn and scale. */
export function stepLayer(layer: MakerLayer, document: MakerDocument, dx: number, dy: number) {
  const { parentAxes, parentScale } = layerBox(layer, document)
  const [x, y] = parentAxes ? unscaled(alongGroup(parentAxes, dx, dy), parentScale) : [dx, dy]
  const { origin } = firstPose(layer, document)
  return [origin[0] + x, origin[1] + y] as const
}

// The angles `axes` would build these from
function anglesOf([across, down, facing]: Axes) {
  const edgeOn = Math.abs(across[2]) > 1 - 1e-9
  const degrees = [
    edgeOn ? Math.atan2(-facing[1], down[1]) : Math.atan2(down[2], facing[2]),
    Math.asin(Math.max(-1, Math.min(1, -across[2]))),
    edgeOn ? 0 : Math.atan2(across[1], across[0]),
  ]
  const [tiltX, tiltY, rotation] = degrees.map(
    (radians) => Math.round((radians * 180_000) / Math.PI) / 1000 || undefined,
  )
  return { tiltX, tiltY, rotation }
}

/** The document with a layer moved to another group, or out of one, that still shows where and how it did. */
function regroup(document: MakerDocument, id: number, parent: number | undefined): MakerDocument {
  const layer = document.layers.find((item) => item.id === id)
  if (!layer) return document
  if (document.space) {
    const group = document.layers.find((item) => item.id === parent)
    return changeLayer(document, id, (item) =>
      canGroup(document, item) ? regroupInSpace(document, item, group) : { ...item, parent },
    )
  }
  const old = groupFrame(document, layer)
  const next = groupFrame(document, { ...layer, parent })
  const [from, to] = [old?.still ? null : old, next?.still ? null : next]
  const place = (edit: (item: MakerLayer) => MakerLayer): MakerDocument =>
    changeLayer(document, id, (item) => ({ ...edit(item), parent }))
  if (!from && !to) return place((item) => item)

  const { origin } = firstPose(layer, document)
  const [canvasX, canvasY] = from ? inGroup(from, [origin[0], origin[1], 0]) : origin
  const [x, y] = to
    ? unscaled(alongGroup(to.axes, canvasX - to.origin[0], canvasY - to.origin[1]), to.scale)
    : [canvasX, canvasY]
  const dx = Math.round((to?.rest[0] ?? 0) + x) - origin[0]
  const dy = Math.round((to?.rest[1] ?? 0) + y) - origin[1]
  // What is in it is placed around it, and goes along
  const within = layersWithin(document, id)
  const moved = {
    ...document,
    layers: document.layers.map((item) =>
      within.has(item.id) ? translateLayer(item, dx, dy) : item,
    ),
  }
  return changeLayer(moved, id, (item) => {
    const placed = { ...translateLayer(item, dx, dy), parent }
    if (!isMakerLayerTurnable(placed)) return placed
    const sides = to?.axes ?? axes({})
    const facing = ([a, b, c]: Axes, side: Vector): Vector => [
      dot(a, side),
      dot(b, side),
      dot(c, side),
    ]
    const box = boxAxes(layerBox(layer, document))
    const [sx, sy] = placed.scale ?? [1, 1]
    const ratio = [0, 1].map((axis) => (from?.scale[axis] ?? 1) / (to?.scale[axis] || 1))
    const scaled = ratio.some((share) => Math.abs(share - 1) > 1e-9)
    return {
      ...placed,
      ...anglesOf([facing(sides, box[0]), facing(sides, box[1]), facing(sides, box[2])]),
      ...(scaled && { scale: [sx * ratio[0], sy * ratio[1]] as [number, number] }),
    }
  })
}

/**
 * The spot on a turned box that shows at a canvas point, from the box's centre along its own
 * sides. Not finite when the box is edge-on there or that spot is behind the camera.
 */
export function pointOnBox(
  box: CanvasBox,
  document: MakerDocument,
  x: number,
  y: number,
): [number, number] {
  const [across, down, facing] = boxAxes(box)
  const fromCentre = [x - box.left - box.width / 2, y - box.top - box.height / 2] as const
  const distance = cameraToCanvas(document)
  const towardsViewer: Vector = box.perspective
    ? [document.width / 2 - x, document.height / 2 - y, distance]
    : [0, 0, 1]
  const denominator = dot(facing, towardsViewer)
  if (Math.abs(denominator) < 1e-9) return [Infinity, Infinity]
  const along = -dot(facing, [...fromCentre, -(box.depth ?? 0)]) / denominator
  if (box.perspective && along >= 1) return [Infinity, Infinity]
  const hit: Vector = [
    fromCentre[0] + towardsViewer[0] * along,
    fromCentre[1] + towardsViewer[1] * along,
    towardsViewer[2] * along - (box.depth ?? 0),
  ]
  return [dot(hit, across), dot(hit, down)]
}

/** Where a spot on a turned box, from its centre along its own sides, shows on the canvas. */
function boxPoint(
  box: CanvasBox,
  document: MakerDocument,
  [along, down]: [number, number],
): [number, number] {
  const [dx, dy, dz] = rotate(boxAxes(box), [along, down, 0])
  const x = box.left + box.width / 2 + dx
  const y = box.top + box.height / 2 + dy
  if (!box.perspective) return [x, y]
  const distance = cameraToCanvas(document)
  const larger = distance / (distance - (box.depth ?? 0) - dz)
  const [middleX, middleY] = [document.width / 2, document.height / 2]
  return [middleX + (x - middleX) * larger, middleY + (y - middleY) * larger]
}

/**
 * The grabbed spot travels parallel to the parent's plane. Intersect each pointer ray
 * with that plane at the spot's depth, then move by the difference in parent pixels.
 */
export function layerDrag(layer: MakerLayer, document: MakerDocument, start: [number, number]) {
  const box = layerBox(layer, document)
  const hit = pointOnBox(box, document, ...start)
  const [dx, dy, dz] = rotate(boxAxes(box), [...hit, 0])
  const plane: CanvasBox = {
    left: box.left + dx,
    top: box.top + dy,
    width: box.width,
    height: box.height,
    depth: (box.depth ?? 0) + dz,
    parentAxes: box.parentAxes,
    perspective: box.perspective,
  }
  const { origin } = firstPose(layer, document)
  return (x: number, y: number): [number, number] | null => {
    const [u, v] = pointOnBox(plane, document, x, y)
    if (!Number.isFinite(u) || !Number.isFinite(v)) return null
    const [moveX, moveY] = unscaled([u, v], box.parentScale)
    return [origin[0] + moveX, origin[1] + moveY]
  }
}

/**
 * The top layer the preview draws under a point on the canvas, in pixels from the top left. A
 * group is found only while picked, by its centre, ahead of the layers over it.
 */
export function layerAt(
  document: MakerDocument,
  x: number,
  y: number,
  picked?: MakerLayer | null,
): MakerLayer | null {
  const under = (layer: MakerLayer) => {
    if (layer.kind === 'path' && picked?.id !== layer.id) return false
    if (layer.kind === 'sound' || layerLocked(document, layer) || !isShownAtStart(document, layer))
      return false
    const box = layerBox(layer, document)
    const point = pointOnBox(box, document, x, y)
    return Math.abs(point[0]) <= box.width / 2 && Math.abs(point[1]) <= box.height / 2
  }
  if (picked?.kind === 'group' && under(picked)) return picked
  return document.layers.findLast((layer) => layer.kind !== 'group' && under(layer)) ?? null
}

// ── How effect values are shown ────────────────────────────────────────────

/**
 * Whether an effect property is an angle the catalog keeps in radians: a direction or angle
 * typed as a number, or on a slider that spans a half or full turn.
 */
export const isAngleProperty = (property: MakerEffectProperty): boolean =>
  /angle|direction/i.test(property.label) &&
  (property.control === 'number' || (property.control === 'slider' && property.max > 3))

export const toDegrees = (radians: number): number => Math.round((radians * 180) / Math.PI)

export const toRadians = (degrees: number): number => (degrees * Math.PI) / 180

/** A short "edited" time for a project card: `just now`, `5 min ago`, `yesterday`, `12 Mar`. */
export function editedAgo(time: number, now = Date.now()): string {
  const minutes = Math.round((now - time) / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} h ago`
  const days = Math.round(hours / 24)
  if (days === 1) return 'yesterday'
  if (days < 7) return `${days} days ago`
  return new Date(time).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
}

// ── Opened wallpapers ──────────────────────────────────────────────────────

/** Whose work a project is a copy of, such as `Copy of “Night” by Ada`. */
export const sourceLine = ({ title, author }: MakerSource): string =>
  `Copy of “${title}”${author ? ` by ${author}` : ''}`

/** What can't be edited in an opened wallpaper, by the layer or effect it is about. */
export function documentLimits(
  document: MakerDocument,
): { id: number; part?: number; title: string; limits: readonly string[] }[] {
  return document.layers.flatMap((layer) => [
    ...(layer.limits ? [{ id: layer.id, title: layerLabel(layer), limits: layer.limits }] : []),
    ...makerLayerEffects(layer).flatMap((effect) =>
      effect.limits
        ? [
            {
              id: layer.id,
              part: effect.id,
              title: `${layerLabel(layer)} / ${effectName(effect, document.effects)}`,
              limits: effect.limits,
            },
          ]
        : [],
    ),
  ])
}

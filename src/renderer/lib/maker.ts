import {
  MAKER_EFFECTS,
  MAKER_FONTS,
  MAKER_IMAGE_TYPES,
  MAKER_MODEL_EXTENSIONS,
  MAKER_PARTICLE_PRESETS,
  MAKER_SOUND_EXTENSIONS,
  findMakerEffect,
  isMakerGroup,
  makerBindingName,
  makerEffectValue,
  makerRig,
  nextMakerId,
  type MakerAnimation,
  type MakerBinding,
  type MakerBone,
  type MakerDocument,
  type MakerEffectDefinition,
  type MakerEffectInstance,
  type MakerEffectProperty,
  type MakerLayer,
  type MakerLayerKind,
  type MakerImageInput,
  type MakerSceneSettings,
  type MakerUserProperty,
  type MakerValue,
} from '@wallpaperx/contracts/maker'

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

/** Whether a picked or dropped file is a picture the maker takes: a PNG or a JPEG. */
export const isMakerImage = (file: File): boolean =>
  MAKER_IMAGE_TYPES.some((type) => type === file.type)

/** A picture picked for a new project or layer: what the service takes, and how to show it. */
export interface PickedImage {
  image: MakerImageInput
  /** The picture as a data URL, to show before it is uploaded. */
  src: string
  /** A title from the file's name. */
  title: string
}

/** Reads a picked or dropped file; rejects with a message to show when it is not a picture. */
export async function pickImage(file: File): Promise<PickedImage> {
  if (!isMakerImage(file)) throw new Error('Pick a PNG or JPEG image')
  const image = await readImage(file)
  return { image, src: `data:${file.type};base64,${image.data}`, title: titleFromFile(file.name) }
}

/** Reads a picked file; rejects with a message to show when it is not a sound the maker takes. */
export async function pickSound(file: File): Promise<MakerImageInput> {
  const extension = file.name.slice(file.name.lastIndexOf('.')).toLowerCase()
  if (!MAKER_SOUND_EXTENSIONS.some((allowed) => allowed === extension)) {
    throw new Error('Pick an MP3, OGG or WAV file')
  }
  if (file.size === 0) throw new Error('That sound file is empty')
  return readImage(file)
}

/** Where a picked model is on disk; the service finds the files it uses from there. */
export function pickModel(file: File): string {
  const name = file.name.toLowerCase()
  if (!MAKER_MODEL_EXTENSIONS.some((allowed) => name.endsWith(allowed))) {
    throw new Error('Pick a .mdl, OBJ or FBX file, a puppet’s .json or a scene.pkg')
  }
  const path = window.electronRpc?.filePath(file)
  if (!path) throw new Error('Models can only be added in the app window')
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

const without = <V>(record: Record<string, V> | undefined, key: string): Record<string, V> =>
  Object.fromEntries(Object.entries(record ?? {}).filter(([entry]) => entry !== key))

// A user property lives only as long as something is bound to it, and so does a dropdown's choice
const pruneProperties = (document: MakerDocument): MakerDocument => {
  const bindings = [
    ...Object.values(document.scene?.bindings ?? {}),
    ...document.layers.flatMap((layer) => [
      ...Object.values(layer.bindings ?? {}),
      ...(layer.kind === 'image'
        ? layer.effects.flatMap((effect) => Object.values(effect.bindings ?? {}))
        : []),
    ]),
  ]
  const bound = new Set(bindings.map(makerBindingName))
  const chosen = (name: string, value: string) =>
    bindings.some(
      (binding) =>
        typeof binding === 'object' && binding.name === name && binding.condition === value,
    )
  return {
    ...document,
    properties: document.properties.flatMap((property) => {
      if (!bound.has(property.name)) return []
      if (property.type !== 'combo') return [property]
      const options = property.options?.filter(({ value }) => chosen(property.name, value)) ?? []
      const value = options.some((option) => option.value === property.value)
        ? property.value
        : (options[0]?.value ?? property.value)
      return [{ ...property, options, value }]
    }),
  }
}

// A user property name no other uses: `base`, else `base_2`, `base_3` and so on
const freeName = (document: MakerDocument, base: string): string => {
  const taken = new Set(document.properties.map((userProperty) => userProperty.name))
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

/** What the Add menu makes: a kind of layer, or a composition layer. */
export type NewLayerKind = MakerLayerKind | 'composition'

/** What a layer was added as: its kind, or a composition layer for a picture without one. */
export const layerKind = (layer: MakerLayer): NewLayerKind =>
  layer.kind === 'image' && layer.texture === undefined ? 'composition' : layer.kind

/** The group a layer is in, if it is in one. */
export const layerGroup = (layer: MakerLayer): number | undefined =>
  layer.kind === 'image' || layer.kind === 'solid' ? layer.parent : undefined

// A group's layers stay right under it in the list, in their own order, so a group stacks as one
const keepGroupsTogether = (layers: MakerLayer[]): MakerLayer[] => {
  const grouped = (layer: MakerLayer) =>
    layers.some((group) => isMakerGroup(group) && group.id === layerGroup(layer))
  return layers.flatMap((layer) => {
    if (grouped(layer)) return []
    if (!isMakerGroup(layer)) return [layer]
    return [...layers.filter((member) => layerGroup(member) === layer.id), layer]
  })
}

/**
 * Reorders the layers to `ids`, which lists them top first, the way the layer list shows them.
 * A group's layers move with it, and a layer dragged out of its group goes back in.
 */
export const reorderLayers = (document: MakerDocument, ids: string[]): MakerDocument => ({
  ...document,
  layers: keepGroupsTogether(inOrder(document.layers, ids.toReversed())),
})

/** Puts a picture or solid in a group, right under it in the list, or takes it out (`undefined`). */
export const setLayerGroup = (
  document: MakerDocument,
  id: number,
  parent: number | undefined,
): MakerDocument => ({
  ...document,
  layers: keepGroupsTogether(
    document.layers.map((layer) =>
      layer.id === id && (layer.kind === 'image' || layer.kind === 'solid')
        ? { ...layer, parent }
        : layer,
    ),
  ),
})

/** Removes a layer; a removed group's layers stay where they are. */
export const removeLayer = (document: MakerDocument, id: number): MakerDocument =>
  pruneProperties({
    ...document,
    layers: document.layers.flatMap((layer) => {
      if (layer.id === id) return []
      return layerGroup(layer) === id ? [{ ...layer, parent: undefined }] : [layer]
    }),
  })

/** The layer that takes a removed one's place: the one under it, or the one over it when it was lowest. */
export function layerReplacing(document: MakerDocument, id: number): MakerLayer | undefined {
  const index = document.layers.findIndex((layer) => layer.id === id)
  return document.layers[index - 1] ?? document.layers[index + 1]
}

/** A new caption's size: about a twelfth of the canvas height, so it reads at preview scale. */
export const defaultTextSize = (document: MakerDocument): number =>
  Math.max(16, Math.round(document.height / 12))

// One axis of a move: whole pixels on the canvas, but the exact centre and an unchanged value kept
const placeOnAxis = (value: number, current: number, size: number) =>
  value === current || value === size / 2 ? value : Math.round(Math.min(size, Math.max(0, value)))

/**
 * Moves a layer's centre to a point on the canvas, in whole pixels from the top left. The exact
 * centre and an axis left as it was are kept, even off the pixel grid on an odd-sized canvas. A
 * move that changes nothing returns the same document, so it is not an edit.
 */
export function moveLayer(
  document: MakerDocument,
  id: number,
  origin: readonly [number, number],
): MakerDocument {
  const layer = document.layers.find((candidate) => candidate.id === id)
  if (!layer) return document
  const x = placeOnAxis(origin[0], layer.origin[0], document.width)
  const y = placeOnAxis(origin[1], layer.origin[1], document.height)
  if (x === layer.origin[0] && y === layer.origin[1]) return document
  // A group's layers move by as much as it does
  const [dx, dy] = [x - layer.origin[0], y - layer.origin[1]]
  return {
    ...document,
    layers: document.layers.map((current) => {
      if (current.id === id) return { ...current, origin: [x, y] }
      if (!isMakerGroup(layer) || layerGroup(current) !== id) return current
      return { ...current, origin: [current.origin[0] + dx, current.origin[1] + dy] }
    }),
  }
}

export const addTextLayer = (document: MakerDocument): MakerDocument => ({
  ...document,
  layers: [
    ...document.layers,
    {
      kind: 'text',
      id: nextMakerId(document),
      name: 'Caption',
      visible: true,
      origin: [document.width / 2, document.height / 2],
      text: 'Caption',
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

/** A new empty composition layer on the canvas's centre, at the top of the list. */
export const addCompositionLayer = (document: MakerDocument): MakerDocument => ({
  ...document,
  layers: [
    ...document.layers,
    {
      kind: 'image',
      id: nextMakerId(document),
      name: 'Composition',
      visible: true,
      origin: [document.width / 2, document.height / 2],
      size: [512, 512],
      scale: [1, 1],
      effects: [],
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

export const addParticleLayer = (document: MakerDocument): MakerDocument => {
  // Snow storm shows at once in the preview; many presets fade in slowly
  const preset =
    MAKER_PARTICLE_PRESETS.find((candidate) => candidate.id === 'snow-2') ??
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
    layer.kind === 'image' ? { ...layer, effects: change(layer.effects) } : layer,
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

type Picture = MakerLayer & { kind: 'image' }

/** Whether bones can be placed on a layer: a picture, and not one that came as a puppet. */
export const canHaveBones = (layer: MakerLayer): layer is Picture =>
  layer.kind === 'image' && layer.texture !== undefined && !layer.puppet

const turned = ([x, y]: readonly [number, number], degrees: number): [number, number] => {
  const angle = toRadians(degrees)
  return [x * Math.cos(angle) - y * Math.sin(angle), x * Math.sin(angle) + y * Math.cos(angle)]
}

/** Where a point of a picture, in its own pixels, is on the canvas. */
export function pictureToCanvas(
  { origin, size, scale, rotation = 0 }: Picture,
  [x, y]: readonly [number, number],
): [number, number] {
  const [dx, dy] = turned([(x - size[0] / 2) * scale[0], (y - size[1] / 2) * scale[1]], rotation)
  return [origin[0] + dx, origin[1] + dy]
}

/** The point of a picture, in its own pixels and never outside it, at a point on the canvas. */
export function canvasToPicture(
  { origin, size, scale, rotation = 0 }: Picture,
  [x, y]: readonly [number, number],
): [number, number] {
  const local = turned([x - origin[0], y - origin[1]], -rotation)
  const [px, py] = [0, 1].map((axis) =>
    Math.round(Math.min(size[axis], Math.max(0, local[axis] / scale[axis] + size[axis] / 2))),
  )
  return [px, py]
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
const propertyValue = (value: MakerValue) =>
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
  layerId: number,
  instance: MakerEffectInstance,
): Owner<MakerEffectInstance> => ({
  settings: instance,
  change: (document, update) => changeEffect(document, layerId, instance.id, update),
  name: instance.effect,
  title: findMakerEffect(instance.effect)?.name ?? instance.effect,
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
  const rest = without(owner.settings.values, property.key)
  const next = owner.change(document, (settings) => ({
    ...settings,
    values: value === property.default ? rest : { ...rest, [property.key]: value },
  }))
  const bound = owner.settings.bindings?.[property.key]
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
    `${owner.name}_${property.key}`.toLowerCase().replace(/[^a-z0-9_]+/g, '_'),
  )

  const userProperty: MakerUserProperty = {
    name,
    text: `${owner.title}: ${property.label}`,
    value: propertyValue(makerEffectValue(owner.settings, property)),
    ...(property.control === 'slider'
      ? { type: 'slider', min: property.min, max: property.max, step: property.step }
      : { type: 'color' }),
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
): MakerDocument => setValue(document, effectOwner(layerId, instance), property, value)

// Scene options the renderer reads only as plain numbers, so a user property cannot drive them
const UNBINDABLE = new Set([
  'bloomhdriterations',
  'bloomhdrscatter',
  'bloomhdrthreshold',
  'bloomhdrfeather',
])

/** Whether a property can be handed to a user property: sliders and colours can, with exceptions. */
export const isBindable = (property: MakerEffectProperty) =>
  property.target === 'value' &&
  (property.control === 'slider' || property.control === 'color') &&
  !UNBINDABLE.has(property.key)

/** Exposes an effect property as a user property, or takes it back; see `toggleOwnerBinding`. */
export const toggleBinding = (
  document: MakerDocument,
  layerId: number,
  instance: MakerEffectInstance,
  property: MakerEffectProperty,
): MakerDocument => toggleOwnerBinding(document, effectOwner(layerId, instance), property)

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
  const unbind = <T extends { bindings?: Record<string, MakerBinding> }>(owner: T): T =>
    owner.bindings &&
    Object.values(owner.bindings).some((bound) => makerBindingName(bound) === name)
      ? {
          ...owner,
          bindings: Object.fromEntries(
            Object.entries(owner.bindings).filter(([, bound]) => makerBindingName(bound) !== name),
          ),
        }
      : owner
  return pruneProperties({
    ...document,
    ...(document.scene && { scene: unbind(document.scene) }),
    layers: document.layers.map((layer) => {
      const unbound = unbind(layer)
      return unbound.kind === 'image'
        ? { ...unbound, effects: unbound.effects.map(unbind) }
        : unbound
    }),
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
 * picked, or always when `when` is absent. Without a `condition` the layer gets a new choice of
 * its own, named after it, and without a `name` a new dropdown too. Choices no layer uses go.
 */
export function showLayerWhen(
  document: MakerDocument,
  layerId: number,
  when?: { name?: string; condition?: string },
): MakerDocument {
  const layer = document.layers.find(({ id }) => id === layerId)
  if (!layer) return document
  let next = document
  let binding: MakerBinding | undefined
  if (when) {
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

// Effects whose texture input still needs an encoding this importer does not write:
// Refraction's DecompressNormal expects an RG88 normal map and reads .wy on RGBA8, shifting sideways
const NEEDS_INPUT = new Set(['refraction'])

// Blend Gradient fills solid white until a blend texture is picked, so the default sweep marks it broken
const OFFERED_DESPITE_DEFAULT = new Set(['blendgradient'])

const UNCHANGED = 'No visible change until you adjust it'

// What to expect from effects that show nothing in the preview at first
const EFFECT_NOTES: Record<string, { text: string; untilChanged?: boolean; untilPicked?: string }> =
  {
    blend: { text: 'Pick a blend texture to blend over the picture', untilPicked: 'texture_1' },
    blendgradient: {
      text: 'Pick a blend texture to reveal over the picture',
      untilPicked: 'texture_1',
    },
    fire: { text: 'Pick a flow map to place the fire', untilPicked: 'texture_1' },
    opacity: { text: UNCHANGED, untilChanged: true },
    perspective: { text: UNCHANGED, untilChanged: true },
    shake: {
      text: 'Pick a shake direction map to move part of the picture',
      untilPicked: 'texture_1',
    },
    skew: { text: UNCHANGED, untilChanged: true },
    transform: { text: UNCHANGED, untilChanged: true },
    waterflow: { text: 'Pick a flow map to animate water movement', untilPicked: 'texture_1' },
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
 * until a setting is changed or a texture picked for it, or one the preview cannot show.
 */
export function effectNote(
  effect: string,
  instance?: Pick<MakerEffectInstance, 'values'>,
): string | undefined {
  const note = EFFECT_NOTES[effect]
  if (!note || !instance) return note?.text
  const settled = note.untilPicked
    ? Boolean(instance.values[note.untilPicked])
    : note.untilChanged && Object.keys(instance.values).length > 0
  return settled ? undefined : note.text
}

/**
 * Built-in effects the editor offers, by catalog group in catalog order. Effects the installed
 * renderer draws as a blank or failed frame are left out, and so are those that need an input
 * the editor cannot supply.
 */
export const MAKER_EFFECT_GROUPS: Array<{ group: string; effects: MakerEffectDefinition[] }> =
  Object.entries(
    Object.groupBy(
      MAKER_EFFECTS.filter(
        (effect) =>
          (effect.support !== 'broken' || OFFERED_DESPITE_DEFAULT.has(effect.id)) &&
          !NEEDS_INPUT.has(effect.id),
      ),
      (effect) => effect.group,
    ),
  ).map(([group, effects = []]) => ({ group, effects }))

/** A catalog group's name as a heading: `colorize` → `Colorize`. */
export const groupLabel = (group: string): string => group.charAt(0).toUpperCase() + group.slice(1)

// Sentences about painting a mask, which the editor has no tool for
const MASK_SENTENCE =
  /[^.]*\b(optional mask|draw a mask|masked areas|paint in the editor)\b[^.]*\.\s*/gi

/**
 * An effect's description as plain text, without the catalog's HTML tags or its sentences about
 * painting a mask.
 */
export const makerEffectSummary = (effect: MakerEffectDefinition): string =>
  effect.description
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .replace(MASK_SENTENCE, '')
    .trim()

/**
 * The offered effects whose name, description or group holds every word of `query`, best match
 * first: a name equal to the query, then one starting with it, then one holding every word, then
 * the rest, each in catalog order.
 */
export function searchMakerEffects(query: string): MakerEffectDefinition[] {
  const typed = query.trim().toLowerCase()
  const words = typed.split(/\s+/).filter(Boolean)
  const rank = (effect: MakerEffectDefinition) => {
    const name = effect.name.toLowerCase()
    if (name === typed) return 0
    if (name.startsWith(typed)) return 1
    return words.every((word) => name.includes(word)) ? 2 : 3
  }
  return MAKER_EFFECT_GROUPS.flatMap(({ group, effects }) =>
    effects.filter((effect) => {
      const text = `${effect.name} ${makerEffectSummary(effect)} ${group}`.toLowerCase()
      return words.every((word) => text.includes(word))
    }),
  ).toSorted((a, b) => rank(a) - rank(b))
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
  if (layer.kind === 'text') return layer.text.trim() || layer.name
  if (layer.kind === 'particle') {
    return MAKER_PARTICLE_PRESETS.find((preset) => preset.id === layer.preset)?.label ?? layer.name
  }
  return layer.name
}

/**
 * A row under a layer in the layer list, whose settings the Effects pane shows: the layer's own
 * settings (a caption's text, a particle preset), or one of a picture's effects by its id.
 * Where a layer sits is in its own pane, so it has no row.
 */
export type LayerPart = 'settings' | number

const SETTINGS_TITLES = {
  image: 'Look',
  model: '3D model',
  solid: 'Fill',
  text: 'Caption',
  particle: 'Particles',
  sound: 'Sound',
  light: 'Light',
  group: 'Group',
} as const

/**
 * A layer's rows, in the order the list shows them: a picture's effects, first applied first,
 * or a caption's or particle layer's own settings.
 */
export const layerParts = (layer: MakerLayer): LayerPart[] =>
  layer.kind === 'image' ? ['settings', ...layer.effects.map((effect) => effect.id)] : ['settings']

/** What a row under a layer is called: its effect's name, or the group of settings it holds. */
export function partTitle(layer: MakerLayer, part: LayerPart): string {
  if (typeof part === 'number') {
    const effect = layer.kind === 'image' ? layer.effects.find(({ id }) => id === part) : undefined
    return findMakerEffect(effect?.effect ?? '')?.name ?? effect?.effect ?? 'Effect'
  }
  return SETTINGS_TITLES[layer.kind]
}

/** The row picked after an effect is removed: the effect under it, else over it, else none. */
export function partReplacing(layer: MakerLayer, effectId: number): LayerPart | null {
  if (layer.kind !== 'image') return null
  const index = layer.effects.findIndex(({ id }) => id === effectId)
  return (layer.effects[index + 1] ?? layer.effects[index - 1])?.id ?? null
}

/** Shows a hidden effect, or hides a shown one. */
export const toggleEffect = (document: MakerDocument, layerId: number, effectId: number) =>
  changeEffect(document, layerId, effectId, (effect) => ({ ...effect, visible: !effect.visible }))

// ── Where layers sit on the canvas ─────────────────────────────────────────

/** A rectangle on the canvas in pixels from the top left, the way the preview draws it. */
export interface CanvasBox {
  left: number
  top: number
  width: number
  height: number
  rotation?: number
}

// The renderer draws a caption about this wide and tall per point of size and character
const TEXT_WIDTH_PER_POINT = 0.6
const TEXT_HEIGHT_PER_POINT = 1.3
// A particle layer or group has no size of its own; it is picked within this share of the canvas
const PARTICLE_REACH = 0.04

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

/**
 * The area a layer covers on the canvas: a picture's scaled size, a caption's estimated extent,
 * or a small square around a particle emitter or a group's centre.
 */
export function layerBox(layer: MakerLayer, document: MakerDocument): CanvasBox {
  if (layer.kind === 'model') {
    const points = modelEdges(layer).flat()
    const [xs, ys] = [0, 1].map((axis) => points.map((point) => point[axis]))
    const [left, top] = [Math.min(...xs), Math.min(...ys)]
    return { left, top, width: Math.max(...xs) - left, height: Math.max(...ys) - top }
  }
  const [x, y] = layer.origin
  const [width, height] =
    layer.kind === 'image'
      ? [layer.size[0] * layer.scale[0], layer.size[1] * layer.scale[1]]
      : layer.kind === 'solid'
        ? layer.size
        : layer.kind === 'sound'
          ? [0, 0]
          : layer.kind === 'text'
            ? textExtent(layer.text, layer.pointSize)
            : [
                Math.min(document.width, document.height) * PARTICLE_REACH * 2,
                Math.min(document.width, document.height) * PARTICLE_REACH * 2,
              ]
  return {
    left: x - width / 2,
    top: y - height / 2,
    width,
    height,
    ...(layer.kind === 'image' && layer.rotation && { rotation: layer.rotation }),
  }
}

const textExtent = (text: string, pointSize: number): [number, number] => {
  const lines = text.split('\n')
  const longest = Math.max(1, ...lines.map((line) => line.length))
  return [
    longest * pointSize * TEXT_WIDTH_PER_POINT,
    lines.length * pointSize * TEXT_HEIGHT_PER_POINT,
  ]
}

/** The scene's zoom: the renderer magnifies the canvas this much about its centre. */
export const sceneZoom = (document: MakerDocument): number =>
  Number(document.scene?.values.zoom ?? 1) || 1

/** Where a box on the canvas shows in the zoomed preview, in canvas pixels. */
export function zoomBox(box: CanvasBox, document: MakerDocument): CanvasBox {
  const zoom = sceneZoom(document)
  return {
    ...box,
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
    !box.rotation &&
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
  if (!layer.visible || typeof binding !== 'object') return layer.visible
  const property = document.properties.find(({ name }) => name === binding.name)
  return !property || property.value === binding.condition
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
    if (!isLayerShown(document, layer) || layer.kind === 'sound') return false
    const box = layerBox(layer, document)
    const dx = x - box.left - box.width / 2
    const dy = y - box.top - box.height / 2
    const angle = toRadians(box.rotation ?? 0)
    const cos = Math.cos(angle)
    const sin = Math.sin(angle)
    return (
      Math.abs(dx * cos + dy * sin) <= box.width / 2 &&
      Math.abs(dy * cos - dx * sin) <= box.height / 2
    )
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

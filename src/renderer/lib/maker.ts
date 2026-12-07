import {
  MAKER_EFFECTS,
  MAKER_FONTS,
  MAKER_IMAGE_TYPES,
  MAKER_PARTICLE_PRESETS,
  findMakerEffect,
  makerEffectValue,
  nextMakerId,
  type MakerDocument,
  type MakerEffectDefinition,
  type MakerEffectInstance,
  type MakerEffectProperty,
  type MakerLayer,
  type MakerImageInput,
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

// A user property lives only as long as something is bound to it
const pruneProperties = (document: MakerDocument): MakerDocument => {
  const bound = new Set(
    document.layers.flatMap((layer) => [
      ...Object.values(layer.bindings ?? {}),
      ...(layer.kind === 'image'
        ? layer.effects.flatMap((effect) => Object.values(effect.bindings ?? {}))
        : []),
    ]),
  )
  return {
    ...document,
    properties: document.properties.filter((property) => bound.has(property.name)),
  }
}

export const changeLayer = (
  document: MakerDocument,
  id: number,
  change: (layer: MakerLayer) => MakerLayer,
): MakerDocument => ({
  ...document,
  layers: document.layers.map((layer) => (layer.id === id ? change(layer) : layer)),
})

/** Reorders the layers to `ids`, which lists them top first, the way the layer list shows them. */
export const reorderLayers = (document: MakerDocument, ids: string[]): MakerDocument => ({
  ...document,
  layers: inOrder(document.layers, ids.toReversed()),
})

export const removeLayer = (document: MakerDocument, id: number): MakerDocument =>
  pruneProperties({ ...document, layers: document.layers.filter((layer) => layer.id !== id) })

export const addTextLayer = (document: MakerDocument): MakerDocument => ({
  ...document,
  layers: [
    ...document.layers,
    {
      kind: 'text',
      id: nextMakerId(document),
      name: 'Text',
      visible: true,
      origin: [document.width / 2, document.height / 2],
      text: 'Text',
      font: MAKER_FONTS[0].value,
      pointSize: 32,
      color: '1 1 1',
    },
  ],
})

export const addParticleLayer = (document: MakerDocument): MakerDocument => {
  const preset =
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

// The string a user property stores for a value: project.json keeps bools as 1 and 0
const propertyValue = (value: MakerValue) =>
  typeof value === 'boolean' ? (value ? '1' : '0') : String(value)

/**
 * Sets an effect property, keeping only changes from the catalog default, and carries the
 * value over to the user property bound to it so the two start out the same.
 */
export function setEffectValue(
  document: MakerDocument,
  layerId: number,
  instance: MakerEffectInstance,
  property: MakerEffectProperty,
  value: MakerValue,
): MakerDocument {
  const rest = without(instance.values, property.key)
  const next = changeEffect(document, layerId, instance.id, (effect) => ({
    ...effect,
    values: value === property.default ? rest : { ...rest, [property.key]: value },
  }))
  const bound = instance.bindings?.[property.key]
  if (!bound) return next
  return {
    ...next,
    properties: next.properties.map((userProperty) =>
      userProperty.name === bound ? { ...userProperty, value: propertyValue(value) } : userProperty,
    ),
  }
}

/** Whether an effect property can be handed to a user property: sliders and colours can. */
export const isBindable = (property: MakerEffectProperty) =>
  property.target === 'value' && (property.control === 'slider' || property.control === 'color')

/**
 * Exposes an effect property as a user property of the wallpaper, or takes it back when it
 * already is one. The user property starts at the effect's current value.
 */
export function toggleBinding(
  document: MakerDocument,
  layerId: number,
  instance: MakerEffectInstance,
  property: MakerEffectProperty,
): MakerDocument {
  if (instance.bindings?.[property.key]) {
    return pruneProperties(
      changeEffect(document, layerId, instance.id, (effect) => ({
        ...effect,
        bindings: without(effect.bindings, property.key),
      })),
    )
  }

  const taken = new Set(document.properties.map((userProperty) => userProperty.name))
  const base = `${instance.effect}_${property.key}`.toLowerCase().replace(/[^a-z0-9_]+/g, '_')
  let name = base
  for (let attempt = 2; taken.has(name); attempt++) name = `${base}_${attempt}`

  const userProperty: MakerUserProperty = {
    name,
    text: `${findMakerEffect(instance.effect)?.name ?? instance.effect}: ${property.label}`,
    value: propertyValue(makerEffectValue(instance, property)),
    ...(property.control === 'slider'
      ? { type: 'slider', min: property.min, max: property.max, step: property.step }
      : { type: 'color' }),
  }
  const next = changeEffect(document, layerId, instance.id, (effect) => ({
    ...effect,
    bindings: { ...effect.bindings, [property.key]: name },
  }))
  return { ...next, properties: [...next.properties, userProperty] }
}

// ── What the editor offers ─────────────────────────────────────────────────

/**
 * Built-in effects the editor offers, by catalog group in catalog order. Effects the installed
 * renderer draws as a blank or failed frame are left out.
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

/** An effect's description as plain text; a few catalog descriptions carry HTML tags. */
export const makerEffectSummary = (effect: MakerEffectDefinition): string =>
  effect.description
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim()

/** The offered effects whose name, description or group holds every word of `query`. */
export function searchMakerEffects(query: string): typeof MAKER_EFFECT_GROUPS {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return MAKER_EFFECT_GROUPS
  return MAKER_EFFECT_GROUPS.flatMap(({ group, effects }) => {
    const matches = effects.filter((effect) => {
      const text = `${effect.name} ${makerEffectSummary(effect)} ${group}`.toLowerCase()
      return words.every((word) => text.includes(word))
    })
    return matches.length > 0 ? [{ group, effects: matches }] : []
  })
}

/** Particle presets the editor offers, leaving out those the renderer cannot draw. */
export const MAKER_PARTICLE_OPTIONS = MAKER_PARTICLE_PRESETS.filter(
  (preset) => preset.support !== 'broken',
)

/** What the layer list calls a layer: its caption, its preset, or its picture's name. */
export function layerLabel(layer: MakerLayer): string {
  if (layer.kind === 'text') return layer.text.trim() || layer.name
  if (layer.kind === 'particle') {
    return MAKER_PARTICLE_PRESETS.find((preset) => preset.id === layer.preset)?.label ?? layer.name
  }
  return layer.name
}

import {
  MAKER_ANCHORS,
  MAKER_BLEND_MODES,
  MAKER_DOCUMENT_VERSION,
  MAKER_HANDLE_MODES,
  MAKER_LIGHT_SHAPES,
  MAKER_PARTICLE_PRESETS,
  MAKER_PARTICLE_VALUES,
  MAKER_SCENE_OPTIONS,
  MakerBinding,
  MakerLayer,
  MakerDocument,
  MakerUserProperty,
  findMakerEffect,
  makerBindingName,
  makerLayerEffects,
  type MakerEffectInstance,
  type MakerEffectProperty,
  type MakerMedia,
  type MakerRig,
  type MakerSceneSettings,
  type MakerValue,
} from '@wallpaperx/contracts/maker'
import {
  DEFAULT_TIMING,
  type MakerAnimation,
  type MakerKey,
  type MakerTiming,
} from '@wallpaperx/contracts/maker-animation'
import { Schema } from 'effect'
import { isJson, isWrapper, settingWords, type Json } from './maker-source'
import { vector } from './maker-scripts'
import { readMdl } from './mdl'
import { readTexSize } from './tex'
import {
  PROPERTY_CONTROL_TYPES,
  PROPERTY_LAYOUT_TYPES,
  WALLPAPER_LANGUAGES,
} from '@wallpaperx/contracts/wallpaper'
import { parseProjectProperties } from './wallpaper-properties'

// Reads a scene made elsewhere into a document. Whatever a field here can't hold stays in the
// wallpaper's own files (utils/maker-source.ts) and gets a sentence in `limits`.

/** Parses JSON as Wallpaper Engine does, which allows a byte order mark, comments and trailing commas. */
export function parseLoose(text: string): unknown {
  const plain = text.replace(/^\uFEFF/, '')
  try {
    return JSON.parse(plain)
  } catch {
    // Strings are matched first, so nothing inside one is taken for a comment or a comma
    const strict = plain
      .replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[^]*?\*\//g, (_, string) => string ?? '')
      .replace(/("(?:\\.|[^"\\])*")|,(?=\s*[\]}])/g, (_, string) => string ?? '')
    return JSON.parse(strict)
  }
}

type Pair = [number, number]
type Owner = Pick<
  MakerEffectInstance,
  'scripts' | 'scriptProperties' | 'bindings' | 'tracks' | 'animations'
>
type Mutable<T> = { -readonly [K in keyof T]: T[K] }

export interface OpenedScene {
  scene: Json
  project: Json
  /** Set when it plays a video or web page, and has no scene. */
  media?: MakerMedia
  /** One of the wallpaper's files, by its path from the project folder; null when it isn't there. */
  read(this: void, name: string): Promise<Buffer | null>
}

const plain = (value: unknown) => (isWrapper(value) ? value.value : value)
const text = (value: unknown, fallback = '') => {
  const own = plain(value)
  return typeof own === 'string' ? own : typeof own === 'number' ? String(own) : fallback
}
const number = (value: unknown, fallback: number) => {
  const own = plain(value)
  const parsed = typeof own === 'string' && own.trim() ? Number(own) : own
  return typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : fallback
}
const flag = (value: unknown, fallback: boolean) => {
  const own = plain(value)
  return typeof own === 'boolean' ? own : typeof own === 'number' ? own !== 0 : fallback
}
const parts = (value: unknown, fallback: readonly number[]): number[] => {
  const own = plain(value)
  if (typeof own === 'number') return fallback.map(() => own)
  if (typeof own !== 'string') return [...fallback]
  const read = own.trim().split(/\s+/).map(Number)
  return fallback.map((other, index) => (Number.isFinite(read[index]) ? read[index] : other))
}
const pair = (value: unknown, fallback: Pair): Pair => {
  const [x, y] = parts(value, fallback)
  return [x, y]
}
const share = (value: number) => Math.min(1, Math.max(0, value))
/** A colour in unit channels; older scenes count them to 255. */
const color = (value: unknown, fallback = '1 1 1') => {
  const channels = parts(value, parts(fallback, [1, 1, 1]))
  const scale = channels.some((channel) => channel > 1) ? 255 : 1
  return vector(...channels.map((channel) => share(channel / scale)))
}
const degrees = (radians: number) => (radians * 180) / Math.PI + 0
const oneOf = <T extends string>(values: readonly T[], value: unknown): T | undefined =>
  values.find((item) => item === plain(value))

const FIELD_NAMES: Record<string, string> = {
  visible: 'Visibility',
  origin: 'Position',
  scale: 'Scale',
  angles: 'Rotation',
  alpha: 'Opacity',
  color: 'Color',
  colorn: 'Color',
  brightness: 'Brightness',
  parallaxDepth: 'Parallax depth',
  pointsize: 'Text size',
  maxwidth: 'Text width',
  text: 'Text',
  volume: 'Volume',
  zoom: 'Zoom',
  ...Object.fromEntries(MAKER_PARTICLE_VALUES.map(({ field, label }) => [field, label])),
}

/** What a wallpaper's user properties let its layers follow, and how to number what it holds. */
interface Reader {
  read: OpenedScene['read']
  properties: ReadonlyMap<string, MakerUserProperty>
  height: number
  /** The ids of layers that are, by some way, inside themselves. */
  loops: ReadonlySet<unknown>
  /** An id for something without a usable one: `wanted` when it is still free. */
  id(wanted: unknown): number
}

const Timing = (options: Json): MakerTiming | null => {
  const { fps, length, mode, wraploop } = options
  const whole = (value: unknown, max: number): value is number =>
    Number.isInteger(value) && Number(value) >= 1 && Number(value) <= max
  if (!whole(fps, 120) || !whole(length, 36000)) return null
  if (mode !== 'loop' && mode !== 'mirror' && mode !== 'single') return null
  return { fps, length, mode, ...(typeof wraploop === 'boolean' && { wraploop }) }
}

/** The keys of one channel, or null when Create would not play them the same. */
function readKeys(channel: unknown, convert: (value: number) => number): MakerKey[] | null {
  if (!Array.isArray(channel)) return null
  const keys: MakerKey[] = []
  for (const key of channel) {
    if (!isJson(key) || !Number.isInteger(key.frame) || typeof key.value !== 'number') return null
    const frame = Number(key.frame)
    if (frame < 0 || frame > 36000 || frame <= (keys.at(-1)?.frame ?? -1)) return null
    const reach = (side: unknown) => {
      if (!isJson(side) || side.enabled !== true || Math.abs(Number(side.y)) > 1e-6) return null
      return Math.abs(Number(side.x)) / 2
    }
    const [incoming, outgoing] = [reach(key.back), reach(key.front)]
    if (incoming === null || outgoing === null) return null
    const linear = incoming === 0 && outgoing === 0
    if (!linear && ![incoming, outgoing].every((side) => side >= 0 && side <= 0.95)) return null
    keys.push({
      frame,
      value: convert(key.value) + 0,
      ...(linear ? { linear } : { incoming, outgoing }),
    })
  }
  return keys
}

/**
 * Takes what drives a field onto its owner: the user property, script or keyframes in its
 * wrapper. What the owner has no place for is said in `limits`.
 */
function readDrivers(
  { properties }: Reader,
  owner: Mutable<Owner>,
  limits: string[],
  key: string,
  value: unknown,
  takes: { binding?: boolean; tracks?: (value: number, axis: number, relative: boolean) => number },
  label = FIELD_NAMES[key] ?? key,
) {
  if (!isWrapper(value)) return
  if (value.user !== undefined && value.user !== null) {
    const user = isJson(value.user)
      ? { name: text(value.user.name), condition: text(value.user.condition) }
      : text(value.user)
    const name = typeof user === 'string' ? user : user.name
    if (takes.binding && properties.has(name)) {
      const binding: MakerBinding = user
      owner.bindings = { ...owner.bindings, [key]: binding }
    } else {
      limits.push(
        `${label} follows the wallpaper’s setting “${name}”. That link can’t be changed here.`,
      )
    }
  }
  if (typeof value.script === 'string' && value.script.trim()) {
    owner.scripts = { ...owner.scripts, [key]: value.script }
    if (isJson(value.scriptproperties)) {
      const values = Object.entries(value.scriptproperties).flatMap(([name, own]) => {
        const read = plain(own)
        return typeof read === 'number' || typeof read === 'boolean' || typeof read === 'string'
          ? [[name, read] as const]
          : []
      })
      owner.scriptProperties = { ...owner.scriptProperties, [key]: Object.fromEntries(values) }
    }
  }
  const { animation } = value
  if (!isJson(animation)) return
  const options = isJson(animation.options) ? animation.options : {}
  const timing = Timing(options)
  const relative = animation.relative === true
  const { tracks } = takes
  const channels = Object.keys(animation).filter((name) => /^c\d$/.test(name))
  const keys = channels.map((name) =>
    tracks
      ? readKeys(animation[name], (own) => tracks(own, Number(name.slice(1)), relative))
      : null,
  )
  const events = Array.isArray(options.events)
    ? options.events.flatMap((event) =>
        isJson(event) &&
        typeof event.name === 'string' &&
        event.name &&
        Number.isInteger(event.frame)
          ? [{ name: event.name, frame: Number(event.frame) }]
          : [],
      )
    : []
  if (!timing || keys.length === 0 || keys.includes(null)) {
    limits.push(`${label} is animated in a way that can’t be edited here. It plays as made.`)
    return
  }
  const settings: MakerAnimation = {
    timing,
    ...(relative && { relative }),
    ...(isJson(options.parent) &&
      typeof options.parent.key === 'string' && { parent: options.parent.key }),
    ...(events.length > 0 && { events }),
  }
  owner.animations = { ...owner.animations, [key]: settings }
  owner.tracks = {
    ...owner.tracks,
    ...Object.fromEntries(channels.map((name, at) => [`${key}.${name.slice(1)}`, keys[at] ?? []])),
  }
}

/** How far a picture's middle is from its place at scale 1, when an edge of it is there. */
function middleOffset({ alignment }: Json, [width, height]: Pair): Pair {
  const edge = text(alignment)
  return [
    edge.includes('left') ? width / 2 : edge.includes('right') ? -width / 2 : 0,
    edge.includes('top') ? height / 2 : edge.includes('bottom') ? -height / 2 : 0,
  ]
}

const same = (value: number) => value

/**
 * Whether something shows when the wallpaper starts. The setting it follows decides that, whatever
 * the scene says. A layer that follows a dropdown counts as shown, as the editor asks its choice.
 */
function startsShown({ properties }: Reader, visible: unknown, layer = false) {
  if (!isWrapper(visible)) return flag(visible, true)
  const { user } = visible
  const property = properties.get(text(isJson(user) ? user.name : user))
  if (!property) return flag(visible, true)
  if (isJson(user)) return layer || property.value === text(user.condition)
  return property.type === 'bool' ? property.value === '1' : flag(visible, true)
}

/** A shader value as the effect's control holds it; undefined when it holds something else. */
function readValue(property: MakerEffectProperty, value: unknown): MakerValue | undefined {
  const own = plain(value)
  if (property.control === 'texture') return typeof own === 'string' ? own : undefined
  if (property.control === 'bool') return typeof own === 'object' ? undefined : flag(own, false)
  if (property.control === 'color' || property.control === 'vector') {
    return typeof own === 'string' ? own : undefined
  }
  const read = number(own, NaN)
  return Number.isNaN(read) ? undefined : read
}

const titled = (file: string) =>
  file
    .replace(/\/effect\.json$/i, '')
    .split('/')
    .at(-1)!
    .replace(/_+/g, ' ')
    .trim()

async function readEffect(reader: Reader, object: Json): Promise<MakerEffectInstance> {
  const file = text(object.file)
  const id = reader.id(object.id)
  const limits: string[] = []
  const definition = findMakerEffect(/^effects\/([a-z0-9_-]+)\/effect\.json$/.exec(file)?.[1] ?? '')
  const username = text(object.username)
  const effect: Mutable<MakerEffectInstance> = {
    id,
    source: id,
    effect: definition?.id ?? 'custom',
    visible: startsShown(reader, object.visible),
    values: {},
  }
  readDrivers(reader, effect, limits, 'visible', object.visible, { binding: true })
  const passes = Array.isArray(object.passes) ? object.passes.filter(isJson) : []
  if (!definition) {
    const own = (await reader.read(file))?.toString('utf8')
    let title = ''
    try {
      const parsed = own && parseLoose(own)
      title = isJson(parsed) ? text(parsed.name) : ''
    } catch {
      // Its folder names it well enough
    }
    effect.file = file
    effect.name =
      username || (title.startsWith('ui_') ? '' : title) || titled(file) || 'Custom effect'
    limits.push('Create doesn’t know this effect. It plays with the settings it came with.')
  } else {
    if (username) effect.name = username
    const values: Record<string, MakerValue> = {}
    for (const property of definition.properties) {
      const pass = passes[property.passes[0]]
      if (!pass) continue
      const block =
        property.target === 'combo'
          ? pass.combos
          : property.control === 'texture'
            ? pass.textures
            : pass.constantshadervalues
      const raw =
        property.control === 'texture'
          ? Array.isArray(block)
            ? block[property.slot]
            : undefined
          : isJson(block)
            ? block[property.key]
            : undefined
      if (raw === undefined || raw === null) continue
      const value = readValue(property, raw)
      if (value === undefined) {
        limits.push(`${property.label} has a value that can’t be edited here.`)
        continue
      }
      values[property.key] = value
      if (property.target !== 'value') continue
      const takes = { binding: true, tracks: same }
      readDrivers(reader, effect, limits, property.key, raw, takes, property.label)
    }
    effect.values = values
    let sources = passes.flatMap(({ usertextures }) =>
      Array.isArray(usertextures) ? usertextures.filter(Boolean) : [],
    ).length
    for (const property of definition.properties) {
      if (property.control !== 'texture') continue
      const { key, slot, passes: at } = property
      const from = passes[at[0]]?.usertextures
      const binding: unknown = Array.isArray(from) ? from[slot] : undefined
      if (!Schema.is(MakerBinding)(binding)) continue
      const name = makerBindingName(binding)
      if (!reader.properties.has(name) && !name.startsWith('$media')) continue
      effect.bindings = { ...effect.bindings, [key]: binding }
      sources -= at.length
    }
    if (sources > 0) {
      limits.push('One of its pictures follows a setting, which can’t be changed here.')
    }
  }
  return { ...effect, ...(limits.length > 0 && { limits }) }
}

interface Picture {
  size?: Pair
  puppet?: string
  clips?: MakerRig['clips']
}

/** The picture a model file draws: its size, and the puppet that bends it. */
async function readModel(reader: Reader, file: string): Promise<Picture> {
  const json = async (name: string) => {
    const data = name && (await reader.read(name))
    if (!data) return null
    try {
      const value = parseLoose(data.toString('utf8'))
      return isJson(value) ? value : null
    } catch {
      return null
    }
  }
  const model = await json(file)
  if (!model) return {}
  const puppet = text(model.puppet)
  const mdl = puppet ? await reader.read(puppet) : null
  let clips: MakerRig['clips'] | undefined
  try {
    clips = mdl ? readMdl(mdl).clips : undefined
  } catch {
    // A version the reader does not know still plays
  }
  if (typeof model.width === 'number' && typeof model.height === 'number') {
    return { size: [model.width, model.height], puppet, clips }
  }
  const material = await json(text(model.material))
  const pass = Array.isArray(material?.passes) ? material.passes.find(isJson) : undefined
  const texture = Array.isArray(pass?.textures) ? pass.textures[0] : undefined
  const data = typeof texture === 'string' ? await reader.read(`materials/${texture}.tex`) : null
  try {
    const size = data && readTexSize(data)
    return { ...(size && { size: [size.width, size.height] }), puppet, clips }
  } catch {
    return { puppet, clips }
  }
}

function readAnimations(reader: Reader, object: Json, limits: string[]) {
  const layers = Array.isArray(object.animationlayers) ? object.animationlayers.filter(isJson) : []
  if (layers.some((layer) => isWrapper(layer.visible) || layer.visible === false)) {
    limits.push('Which of its animations play is set by the wallpaper and can’t be changed here.')
  }
  return layers.map((layer) => ({
    id: reader.id(layer.id),
    clip: Math.trunc(number(layer.animation, 0)),
    rate: number(layer.rate, 1),
    blend: share(number(layer.blend, 1)),
    additive: flag(layer.additive, false),
    ...(flag(layer.blendin, false) && { blendIn: true }),
    ...(flag(layer.blendout, false) && { blendOut: true }),
    ...(layer.blendtime !== undefined && { blendTime: Math.max(0, number(layer.blendtime, 0.5)) }),
  }))
}

const KNOWN_KINDS = [
  'shape',
  'camera',
  'model',
  'path',
  'light',
  'text',
  'sound',
  'particle',
  'image',
]

/** The layer of a scene object. One it can't make a layer of its kind becomes a `kept` one. */
async function readLayer(
  reader: Reader,
  id: number,
  object: Json,
  origins: ReadonlyMap<unknown, readonly [number, number]>,
): Promise<MakerLayer> {
  const limits: string[] = []
  // Not when it leads back to the layer itself, which the scene then keeps
  const parent =
    origins.has(object.parent) && !reader.loops.has(object.id) ? Number(object.parent) : undefined
  const [x, y] = parent === undefined ? [0, reader.height] : (origins.get(parent) ?? [0, 0])
  const local = parts(object.origin, [0, 0, 0])
  const origin: Pair = [x + local[0], y - local[1]]
  const [pitch, yaw, roll] = parts(object.angles, [0, 0, 0])
  const scale = pair(object.scale, [1, 1])
  const depth = object.parallaxDepth === undefined ? undefined : pair(object.parallaxDepth, [1, 1])
  const base = {
    id,
    source: id,
    name: text(object.name) || 'Layer',
    visible: startsShown(reader, object.visible, true),
    ...(object.locktransforms === true && { locked: true }),
    ...(parent !== undefined && { parent }),
    origin,
  }
  const owner: Mutable<Owner> = {}
  const angles = {
    ...((scale[0] !== 1 || scale[1] !== 1) && { scale }),
    ...(roll && { rotation: degrees(-roll) }),
    ...(pitch && { tiltX: degrees(-pitch) }),
    ...(yaw && { tiltY: degrees(yaw) }),
  }
  const drawn = {
    ...angles,
    ...(object.perspective === true && { perspective: true }),
    ...(depth && { parallaxDepth: depth }),
  }
  const place: Record<string, (value: number, axis: number, relative: boolean) => number> = {
    origin: (value: number, axis: number, relative: boolean) =>
      axis === 0 ? value + (relative ? 0 : x) : axis === 1 ? (relative ? 0 : y) - value : value,
    angles: (value: number, axis: number) => degrees(axis === 1 ? value : -value),
    scale: same,
    parallaxDepth: same,
  }
  /** Reads what drives the layer's fields: `bound` ones by a user property, `keyed` ones by keys. */
  const drive = (bound: string[], keyed: string[], from: Json = object) => {
    for (const [key, value] of Object.entries(from)) {
      if (key === 'text' && !isJson(value)) continue
      readDrivers(reader, owner, limits, key, value, {
        binding: bound.includes(key),
        ...(keyed.includes(key) && {
          tracks: place[key] ?? same,
        }),
      })
    }
  }
  const effects = async () => {
    const read: MakerEffectInstance[] = []
    for (const effect of Array.isArray(object.effects) ? object.effects.filter(isJson) : []) {
      read.push(await readEffect(reader, effect))
    }
    return read
  }
  const finish = (layer: object): MakerLayer | null => {
    const made = { ...layer, ...owner, ...(limits.length > 0 && { limits }) }
    return Schema.is(MakerLayer)(made) ? made : null
  }
  const keep = (what: string): MakerLayer => {
    const kept: Mutable<Owner> = {}
    readDrivers(reader, kept, [], 'visible', object.visible, { binding: true })
    return {
      ...base,
      ...kept,
      kind: 'kept',
      limits: [`${what} It can be moved, hidden or removed.`],
    }
  }

  const moves = ['origin', 'scale', 'angles']
  const kind = KNOWN_KINDS.find((key) => object[key] !== undefined && object[key] !== null)
  if (object.pathfollow === true) {
    limits.push('It follows a path, which can’t be changed here.')
  }
  if (object.attachment !== undefined)
    limits.push('It is attached to a bone, which can’t be changed here.')

  let made: MakerLayer | null = null
  if (kind === undefined) {
    drive(['visible'], moves)
    made = finish({ ...base, ...angles, kind: 'group' })
  } else if (kind === 'image') {
    const image = text(object.image)
    const composition = image === 'models/util/composelayer.json'
    const look = ['effects', 'brightness', 'colorBlendMode'].some((key) => {
      const value = object[key]
      return Array.isArray(value)
        ? value.length > 0
        : value !== undefined && value !== 0 && value !== 1
    })
    const solid = image === 'models/util/solidlayer.json' && !look
    const model: Picture = composition || solid ? {} : await readModel(reader, image)
    const [across, down] = origins.get('canvas') ?? [1920, 1080]
    const size = pair(object.size, model.size ?? [across, down])
    const offset = middleOffset(object, size)
    const alpha = number(object.alpha, 1)
    const keyed = [...moves, 'visible', 'parallaxDepth', 'alpha', 'color']
    drive(['visible', 'alpha'], solid ? keyed : [...keyed, 'brightness'])
    const look2d = {
      ...base,
      ...drawn,
      // Create places a picture by its middle
      origin: [origin[0] + offset[0] * scale[0], origin[1] + offset[1] * scale[1]],
      ...(alpha !== 1 && { alpha: share(alpha) }),
      size,
    }
    if (solid) made = finish({ ...look2d, kind: 'solid', color: color(object.color) })
    else {
      const blend = number(object.colorBlendMode, 0)
      const brightness = number(object.brightness, 1)
      const animations = readAnimations(reader, object, limits)
      const { puppet, clips } = model
      if (puppet && !clips) limits.push('Its puppet’s animations can’t be read, and play as made.')
      made = finish({
        ...look2d,
        kind: 'image',
        ...(!composition && { model: image }),
        scale,
        ...(brightness !== 1 && { brightness: Math.max(0, brightness) }),
        ...(object.color !== undefined && { color: color(object.color) }),
        ...(Number.isInteger(blend) &&
          blend > 0 &&
          blend < MAKER_BLEND_MODES.length && { colorBlendMode: blend }),
        ...(puppet && clips && { puppet: { model: puppet, clips, animations } }),
        effects: await effects(),
      })
    }
  } else if (kind === 'text') {
    drive(['visible', 'alpha', 'color', 'text'], [...moves, 'alpha', 'pointsize', 'color'])
    const alpha = number(object.alpha, 1)
    const spacing = pair(object.spacing, [0, 0])
    const [padding] = parts(object.padding, [32])
    made = finish({
      ...base,
      ...drawn,
      kind: 'text',
      ...(alpha !== 1 && { alpha: share(alpha) }),
      text: text(object.text),
      font: text(object.font),
      pointSize: number(object.pointsize, 32),
      color: color(object.color),
      horizontalAlign: oneOf(['left', 'center', 'right'], object.horizontalalign),
      verticalAlign: oneOf(['top', 'center', 'bottom'], object.verticalalign),
      anchor: oneOf(
        MAKER_ANCHORS.map(({ value }) => value),
        object.anchor,
      ),
      ...(flag(object.limitwidth, false) && { maxWidth: number(object.maxwidth, 500) }),
      ...(flag(object.limitrows, false) && { maxRows: number(object.maxrows, 1) }),
      ...(flag(object.blockalign, false) && { justify: true }),
      ...((spacing[0] || spacing[1]) && { spacing }),
      ...(flag(object.limituseellipsis, false) && { useEllipsis: true }),
      ...(flag(object.opaquebackground, false) && {
        background: color(object.backgroundcolor, '0 0 0'),
      }),
      padding: Math.max(0, padding),
      ...(flag(object.msdf, false) && { smooth: true }),
      ...(flag(object.outline, false) && {
        outline: {
          color: color(object.outlinecolor, '0 0 0'),
          thickness: number(object.outlinethickness, 4),
        },
      }),
      ...(flag(object.blur, false) && { blur: number(object.blursize, 6) }),
      ...(flag(object.dropshadow, false) && {
        shadow: {
          color: color(object.dropshadowcolor, '0 0 0'),
          opacity: share(number(object.dropshadowopacity, 1)),
          size: number(object.dropshadowsize, 6),
          offset: pair(object.dropshadowoffset, [4, 4]),
        },
      }),
      effects: await effects(),
    })
  } else if (kind === 'particle') {
    const file = text(object.particle)
    const override = isJson(object.instanceoverride) ? object.instanceoverride : {}
    drive(['visible'], [...moves, 'parallaxDepth'])
    drive([], [...MAKER_PARTICLE_VALUES.map(({ field }) => field as string), 'colorn'], override)
    const overrides: Record<string, number | string> = {}
    for (const { field } of MAKER_PARTICLE_VALUES) {
      if (override[field] === undefined) continue
      const value = Math.max(0, number(override[field], 1))
      overrides[field] = field === 'alpha' ? share(value) : value
    }
    if (override.colorn !== undefined) overrides.color = color(override.colorn)
    made = finish({
      ...base,
      ...drawn,
      kind: 'particle',
      preset: MAKER_PARTICLE_PRESETS.find((preset) => preset.particle === file)?.id ?? 'custom',
      file,
      ...(Object.keys(overrides).length > 0 && { overrides }),
    })
  } else if (kind === 'sound') {
    drive(['visible'], [])
    const sounds = Array.isArray(object.sound) ? object.sound.map((item) => text(item)) : []
    const [sound = '', ...more] = sounds
    const mode = text(object.playbackmode)
    made = finish({
      ...base,
      kind: 'sound',
      sound,
      ...(more.length > 0 && { more }),
      loop: mode !== 'single',
      ...(mode === 'random' && { pause: [number(object.mintime, 0), number(object.maxtime, 0)] }),
      ...(flag(object.startsilent, false) && { startSilent: true }),
      ...(flag(object.spatialization, false) && {
        spatial: {
          attenuation: Math.max(0, number(object.attenuation, 1)),
          near: Math.max(0.01, number(object.mindistance, 1)),
        },
      }),
      volume: share(number(object.volume, 1)),
    })
  } else if (kind === 'light') {
    drive(['visible'], [])
    const shape = MAKER_LIGHT_SHAPES.find(
      (item) => `l${item}` === object.light || item === object.light,
    )
    made = finish({
      ...base,
      kind: 'light',
      shape,
      color: color(object.color),
      intensity: Math.max(0, number(object.intensity, 1)),
      radius: number(object.radius, 1),
      depth: local[2],
      ...(shape !== 'point' && { direction: degrees(-roll) }),
      ...(shape !== 'point' && shape !== 'tube' && { tilt: degrees(yaw) }),
      ...(shape === 'spot' && {
        cone: [number(object.innercone, 45), number(object.outercone, 60)],
      }),
      ...(shape === 'tube' && { length: parts(object.controlpoint, [400, 0, 0])[0] }),
    })
  } else if (kind === 'path' && isJson(object.path)) {
    drive(['visible'], [])
    const points = Array.isArray(object.path.points) ? object.path.points.filter(isJson) : []
    // Measured from the path, with Y up
    const place = (value: unknown): Pair => {
      const [across, up] = parts(value, [0, 0])
      return [across, 0 - up]
    }
    made = finish({
      ...base,
      ...angles,
      kind: 'path',
      closed: flag(object.path.closed, false),
      quality: number(object.pathquality, 1),
      points: points.map((point) => ({
        id: point.id,
        position: place(point.position),
        mode: MAKER_HANDLE_MODES[number(point.mode, 0)],
        ...(point.incoming !== undefined && { incoming: place(point.incoming) }),
        ...(point.outgoing !== undefined && { outgoing: place(point.outgoing) }),
      })),
    })
  } else if (kind === 'model') {
    const file = text(object.model)
    const mdl = await reader.read(file)
    drive(['visible'], [])
    try {
      const { bounds, clips } = readMdl(mdl ?? Buffer.alloc(0))
      const extent = Math.max(...[0, 1, 2].map((axis) => bounds[axis + 3] - bounds[axis]))
      const animations = readAnimations(reader, object, limits)
      made = finish({
        ...base,
        kind: 'model',
        model: file,
        extent,
        bounds,
        ...(clips.length > 0 && { rig: { clips, animations } }),
        size: scale[0] * extent,
        rotation: [degrees(pitch), degrees(yaw), degrees(-roll)],
      })
    } catch {
      // Kept, below
    }
  }
  if (made) return made
  const what: Record<string, string> = {
    shape: 'Create can’t edit shape layers.',
    camera: 'Create can’t edit camera layers.',
    model: 'Create can’t edit this 3D model.',
    path: 'Create can’t edit this path.',
  }
  return keep(what[kind ?? ''] ?? 'Create can’t edit this layer.')
}

function readScene(reader: Reader, general: Json, limits: string[]): MakerSceneSettings {
  const owner: Mutable<Owner> = {}
  const values: Record<string, MakerValue> = {}
  for (const option of MAKER_SCENE_OPTIONS) {
    const raw = general[option.key]
    if (raw === undefined || raw === null) continue
    const value = option.control === 'color' ? color(raw) : readValue(option, raw)
    if (value === undefined) continue
    const initial = option.control === 'color' ? color(option.default) : option.default
    if (value !== initial) values[option.key] = value
    readDrivers(reader, owner, limits, option.key, raw, { binding: true }, option.label)
  }
  const { scripts, scriptProperties, bindings } = owner
  return { values, ...(scripts && { scripts, scriptProperties }), ...(bindings && { bindings }) }
}

/** Every id a scene uses, for its layers, effects, shader passes and animations. */
function usedIds(value: unknown, ids: number[] = []): number[] {
  if (Array.isArray(value)) for (const item of value) usedIds(item, ids)
  else if (isJson(value)) {
    if (Number.isInteger(value.id)) ids.push(Number(value.id))
    for (const item of Object.values(value)) if (typeof item === 'object') usedIds(item, ids)
  }
  return ids
}

// What a web project's settings can't pick here; a scene's can
const PROPERTY_KINDS: Record<string, string> = {
  scenetexture: 'a picture',
  usershortcut: 'a shortcut',
  file: 'a file',
  directory: 'a folder',
}

/** The document of a wallpaper made elsewhere, with a layer for every object of its scene, in order. */
export async function readOpened({
  scene,
  project,
  media,
  read,
}: OpenedScene): Promise<MakerDocument> {
  const objects = Array.isArray(scene.objects)
    ? scene.objects.map((item) => (isJson(item) ? item : {}))
    : []
  const general = isJson(scene.general) ? scene.general : {}
  const limits: string[] = []

  const manifest = isJson(project.general) ? project.general : {}
  const known = isJson(manifest.properties) ? manifest.properties : {}
  // What a setting's words are in other languages, by the token it has in place of them
  const localization = isJson(manifest.localization) ? manifest.localization : {}
  const translated = (token: unknown) => {
    const translations = Object.fromEntries(
      WALLPAPER_LANGUAGES.flatMap(({ value: language }) => {
        const words = localization[language]
        const own = isJson(words) && typeof token === 'string' ? words[token] : undefined
        return language !== 'en-us' && typeof own === 'string' && own ? [[language, own]] : []
      }),
    )
    return Object.keys(translations).length > 0 ? { translations } : {}
  }
  const properties = parseProjectProperties(project).flatMap(
    ({ min, max, step, options: choices, ...property }) => {
      const entry = isJson(known[property.name]) ? known[property.name] : {}
      const options = choices?.map((choice) => ({
        ...choice,
        ...translated(settingWords(entry, choice.value)),
      }))
      const made = {
        ...property,
        ...translated(settingWords(entry)),
        ...(min !== undefined && { min }),
        ...(max !== undefined && { max }),
        ...(step !== undefined && { step }),
        ...(options && { options }),
      }
      const kept =
        property.name === 'schemecolor' ||
        (media &&
          (PROPERTY_KINDS[property.type] !== undefined ||
            PROPERTY_LAYOUT_TYPES.some((layout) => layout === property.type)))
      return !kept && Schema.is(MakerUserProperty)(made) ? [made] : []
    },
  )
  const names = new Map(properties.map((property) => [property.name, property]))
  for (const [name, entry] of Object.entries(known)) {
    const type = isJson(entry) ? text(entry.type) : ''
    if (names.has(name) || name === 'schemecolor') continue
    const label = text(isJson(entry) ? entry.text : '', name) || name
    if (media && PROPERTY_KINDS[type]) {
      limits.push(`The setting “${label}” picks ${PROPERTY_KINDS[type]} and can’t be edited here.`)
    } else if (PROPERTY_CONTROL_TYPES.some((known) => known === type)) {
      limits.push(`The setting “${label}” can’t be edited here.`)
    }
  }

  const projection = isJson(general.orthogonalprojection) ? general.orthogonalprojection : {}
  const side = (value: unknown, fallback: number) =>
    typeof value === 'number' && value >= 1 ? Math.round(value) : fallback
  const width = side(projection.width, 1920)
  const height = side(projection.height, 1080)
  const fixedSize = !media && !isJson(general.orthogonalprojection)
  if (projection.auto === true) {
    limits.push('It has no size of its own and fits the screen, until you set a resolution here.')
  }
  if (fixedSize) {
    limits.push('This is a 3D scene. Its layers are placed as if on a flat canvas here.')
  }

  const used = usedIds([objects, scene.globalanimations])
  let lastId = Math.max(0, ...used)
  const taken = new Set<number>()
  // A layer's own id is what scripts and other layers know it by, so an effect never takes one
  const layerIds = new Set(objects.map(({ id }) => id))
  const claim = (wanted: unknown, isLayer = false) => {
    const free =
      typeof wanted === 'number' &&
      Number.isInteger(wanted) &&
      wanted > 0 &&
      !taken.has(wanted) &&
      (isLayer || !layerIds.has(wanted))
    const id = free ? wanted : ++lastId
    taken.add(id)
    return id
  }

  // Where every object is on the canvas, whatever order a parent comes in
  const byId = new Map(objects.toReversed().map((object) => [object.id, object]))
  const origins = new Map<unknown, readonly [number, number]>([['canvas', [width, height]]])
  const locate = (object: Json, seen: ReadonlySet<unknown>): readonly [number, number] => {
    const parent = typeof object.parent === 'number' ? byId.get(object.parent) : undefined
    const [x, y] =
      parent && !seen.has(object.parent)
        ? locate(parent, new Set([...seen, object.parent]))
        : [0, height]
    const [dx, dy] = parts(object.origin, [0, 0])
    // What is in a picture placed by its edge is measured from there, while Create scales it
    // around the picture's middle
    const [sx, sy] = pair(object.scale, [1, 1])
    const [offsetX, offsetY] = middleOffset(object, pair(object.size, [0, 0]))
    return [x + dx + offsetX * (sx - 1), y - dy + offsetY * (sy - 1)]
  }
  for (const [id, object] of byId) {
    if (typeof id === 'number' && id > 0) origins.set(id, locate(object, new Set([id])))
  }

  const loops = new Set(
    objects.flatMap(({ id }) => {
      const seen = new Set<unknown>()
      let at = byId.get(id)?.parent
      while (at !== id && byId.has(at) && !seen.has(at)) {
        seen.add(at)
        at = byId.get(at)?.parent
      }
      return at === id && id !== undefined ? [id] : []
    }),
  )
  const inside: Reader = { read, properties: names, height, loops, id: (wanted) => claim(wanted) }
  const layers: MakerLayer[] = []
  for (const object of objects) {
    layers.push(await readLayer(inside, claim(object.id, true), object, origins))
  }

  const settings = readScene(inside, general, limits)
  const timings = layers.flatMap((layer) =>
    'animations' in layer ? Object.values(layer.animations ?? {}).map(({ timing }) => timing) : [],
  )
  const workshopId = text(project.workshopid)
  const preview = text(project.preview)
  const schemeColor = isJson(known.schemecolor) ? text(known.schemecolor.value) : ''
  const document = {
    version: MAKER_DOCUMENT_VERSION,
    title: text(project.title).trim() || 'Untitled',
    ...(media && { media }),
    source: {
      title: text(project.title).trim() || 'Untitled',
      ...(text(project.author) && { author: text(project.author) }),
      ...(/^\d+$/.test(workshopId) && { workshopId }),
      // Each effect counts its shader passes after itself
      lastId: lastId + effectPasses(layers),
      properties: Object.keys(known),
      ...(fixedSize && { fixedSize }),
      limits,
    },
    ...(schemeColor && { schemeColor }),
    ...(/^[^./\\][^/\\]*\.(jpe?g|png|gif)$/i.test(preview) && { preview }),
    ...(timings.length > 0 && { timing: timings[0] ?? DEFAULT_TIMING }),
    width,
    height,
    layers,
    properties,
    ...((Object.keys(settings.values).length > 0 || settings.scripts || settings.bindings) && {
      scene: settings,
    }),
  }
  return Schema.decodeUnknownSync(MakerDocument)(document)
}

const effectPasses = (layers: MakerLayer[]) =>
  Math.max(
    0,
    ...layers.flatMap((layer) =>
      makerLayerEffects(layer).map(({ effect }) => findMakerEffect(effect)?.passes.length ?? 0),
    ),
  )

import {
  MAKER_LIGHT_DEFAULTS,
  MAKER_PARTICLE_VALUES,
  findMakerEffect,
  isMakerPropertyActive,
  makerEffectValue,
  isMakerLayerTurnable,
  makerLayerEffects,
  type MakerLayer,
  type MakerDocument,
  type MakerValue,
  type MakerEffectInstance,
} from '@wallpaperx/contracts/maker'
import {
  DEFAULT_TIMING,
  type MakerAnimation,
  type MakerAnimationEvent,
  type MakerKey,
  type MakerTiming,
} from '@wallpaperx/contracts/maker-animation'
import {
  MAKER_CAMERA_CHANNELS,
  MAKER_DEFAULT_PLACE,
  type MakerCameraPath,
} from '@wallpaperx/contracts/maker-space'
import { movableParticlePoints } from '@wallpaperx/maker-particles'
import { changeEffect, changeLayer, layerCovers } from './maker'
import { cameraRest, changeCameraPath } from './maker-space'
import { pathHandles, pathProperty } from '@wallpaperx/maker-path'

export type Owner = Pick<MakerEffectInstance, 'tracks' | 'animations'>

// A 2D layer's place on the canvas, which a 3D scene has none of
const onItself = ({ effect, property }: Channel) =>
  effect !== undefined ||
  !['origin', 'angles', 'scale', 'parallaxDepth', 'pathprogress', 'pathdeformprogress'].includes(
    property,
  )

export interface Channel {
  owner: Owner
  property: string
  propertyLabel: string
  label: string
  id: string
  effect?: number
  /** The camera path it is a channel of. */
  path?: number
  field: string
  base: number
  keys: readonly MakerKey[]
  min?: number
  max?: number
  step?: number
  bound: boolean
}

/** A camera path's keys the way a layer has them: every channel follows the clock of the first. */
function pathOwner({ id, tracks, timing, events }: MakerCameraPath) {
  const [first, ...rest] = MAKER_CAMERA_CHANNELS
  const animations: Record<string, MakerAnimation> = { [first]: { timing, events } }
  for (const channel of rest) animations[channel] = { timing, parent: first }
  return { pathId: id, tracks, animations }
}

interface Shown {
  /** In a 3D scene a layer goes by its place there. */
  space?: boolean
  /** The path of a camera layer to key, rather than the layer. */
  path?: number
  /** The project's own effects. */
  own?: MakerDocument['effects']
  /** Whether the renderer moves a particle system's control points. */
  canDrawParticles?: boolean
}

export function channels(
  layer: MakerLayer | null,
  canAnimateLayers = false,
  { space = false, path, own, canDrawParticles = false }: Shown = {},
): Channel[] {
  const result: Channel[] = []
  if (!layer || layer.kind === 'sound' || layer.kind === 'kept') return result
  function add(
    owner:
      | (Owner & Pick<MakerLayer, 'bindings'>)
      | MakerEffectInstance
      | ReturnType<typeof pathOwner>,
    property: string,
    label: string,
    value: MakerValue | readonly number[],
    range: Pick<Channel, 'min' | 'max' | 'step'> = {},
    offset = 0,
    color = property === 'color',
  ) {
    const parts =
      typeof value === 'string'
        ? value.trim().split(/\s+/).map(Number)
        : typeof value === 'object'
          ? value
          : [Number(value)]
    const effect = 'effect' in owner ? owner.id : undefined
    parts.forEach((base, index) => {
      const field = property + '.' + (offset + index)
      const axes = color ? 'RGBA' : 'XYZW'
      result.push({
        owner,
        property,
        propertyLabel: label,
        field,
        id: (effect ?? 'layer') + '.' + field,
        label: parts.length === 1 ? label : label + ' ' + axes[index],
        base,
        keys: owner.tracks?.[field] ?? [],
        effect,
        path: 'pathId' in owner ? owner.pathId : undefined,
        bound: 'bindings' in owner && Boolean(owner.bindings?.[property]),
        ...range,
      })
    })
  }
  const unit = { min: 0, max: 1, step: 0.01 }
  if (layer.kind === 'path') {
    layer.points.forEach((point, index) => {
      const name = `Point ${index + 1}`
      add(layer, pathProperty(point.id, 'position'), name, point.position, { step: 1 })
      if (point.mode !== 'Mirror' && point.mode !== 'Independent') return
      const { incoming, outgoing } = pathHandles(layer, index)
      add(layer, pathProperty(point.id, 'incoming'), `${name} in`, incoming, { step: 1 })
      add(layer, pathProperty(point.id, 'outgoing'), `${name} out`, outgoing, { step: 1 })
    })
    return result
  }
  const fov = { min: 1, max: 179, step: 0.1 }
  const shot = layer.kind === 'camera' && layer.paths.find(({ id }) => id === path)
  if (shot) {
    const owner = pathOwner(shot)
    const rest = cameraRest(layer, space)
    add(owner, 'eye', 'Eye', rest.eye, { step: 0.01 })
    if (space) {
      add(owner, 'center', 'Center', rest.center, { step: 0.01 })
      add(owner, 'up', 'Up', rest.up, { step: 0.01 })
      add(owner, 'fov', 'Field of view', rest.fov, fov)
    } else add(owner, 'zoom', 'Zoom', rest.zoom, { min: 0.01, step: 0.01 })
    return result
  }
  if (space) {
    const { origin, rotation, scale } = layer.place ?? MAKER_DEFAULT_PLACE
    add(layer, 'origin', 'Position', origin, { step: 0.01 })
    add(layer, 'angles', 'Rotation (°)', rotation, { step: 1 })
    if (layer.kind !== 'light' && layer.kind !== 'camera')
      add(layer, 'scale', 'Scale', scale, { min: 0.001, step: 0.01 })
  }
  if (!isMakerLayerTurnable(layer)) {
    if (layer.kind === 'camera') {
      if (space) add(layer, 'fov', 'Field of view', layer.fov, fov)
      else {
        add(layer, 'origin', 'Position', layer.origin, { step: 1 })
        add(layer, 'zoom', 'Zoom', layer.zoom, { min: 0.01, step: 0.01 })
      }
      return result
    }
    if (!space && layer.kind !== 'sprite') {
      add(layer, 'origin', 'Position', [...layer.origin, layer.depth ?? 0], { step: 1 })
      if (layer.kind === 'model') {
        add(layer, 'angles', 'Rotation (°)', layer.rotation, { step: 1 })
        add(layer, 'scale', 'Size', layer.size, { min: 1, step: 1 })
      } else if (layer.shape !== 'point') {
        const { direction, tilt } = { ...MAKER_LIGHT_DEFAULTS, ...layer }
        if (layer.shape !== 'tube') add(layer, 'angles', 'Tilt (°)', tilt, { step: 1 }, 1)
        add(layer, 'angles', 'Direction (°)', direction, { step: 1 }, 2)
      }
    }
    if (layer.kind === 'sprite') {
      add(layer, 'size', 'Width', layer.size, { min: 0.001, step: 0.05 })
      add(layer, 'color', 'Tint', layer.color, unit)
      add(layer, 'alpha', 'Opacity', layer.alpha, unit)
      return result
    }
    if (layer.kind === 'light') {
      add(layer, 'color', 'Color', layer.color, unit)
      add(layer, 'intensity', 'Strength', layer.intensity, { min: 0, step: 0.1 })
      if (layer.shape !== 'directional')
        add(layer, 'radius', 'Reach', layer.radius, { min: 0.01, step: space ? 0.1 : 1 })
      if (layer.shape === 'spot') {
        const cone = layer.cone ?? MAKER_LIGHT_DEFAULTS.cone
        add(layer, 'innercone', 'Inner cone (°)', cone[0], { min: 0, max: 89, step: 1 })
        add(layer, 'outercone', 'Outer cone (°)', cone[1], { min: 1, max: 89, step: 1 })
      }
    }
    return result
  }
  if (space) {
    const shown = channels(layer, canAnimateLayers, { own, canDrawParticles })
    return [...result, ...shown.filter(onItself)]
  }
  // A layer that covers everything has no place to animate
  const placed = !layerCovers(layer)
  if (!placed) {
    // Its look and its effects follow
  } else if ('bend' in layer && layer.bend)
    add(layer, 'pathdeformprogress', 'Path progress', layer.bend.progress, unit)
  else if (layer.follow) add(layer, 'pathprogress', 'Path progress', layer.follow.progress, unit)
  else if (layer.kind !== 'particle' || canAnimateLayers)
    add(layer, 'origin', 'Position', layer.origin, { step: 1 })
  if (layer.kind === 'text') {
    add(layer, 'pointsize', 'Size', layer.pointSize, { min: 1, step: 1 })
    if (canAnimateLayers) add(layer, 'color', 'Color', layer.color, unit)
  }
  if (canAnimateLayers && (layer.kind === 'text' || layer.kind === 'solid')) {
    add(layer, 'scale', 'Scale', layer.scale ?? [1, 1], { min: 0.01, step: 0.01 })
    add(layer, 'angles', 'Rotation (°)', layer.rotation ?? 0, { step: 1 }, 2)
    add(layer, 'alpha', 'Opacity', layer.alpha ?? 1, unit)
  }
  if (layer.kind === 'group' || layer.kind === 'particle') {
    add(layer, 'scale', 'Scale', layer.scale ?? [1, 1], { min: 0.01, step: 0.01 })
    add(layer, 'angles', 'Rotation (°)', layer.rotation ?? 0, { step: 1 }, 2)
    if (layer.kind === 'group') return result
    add(layer, 'parallaxDepth', 'Parallax', layer.parallaxDepth ?? [1, 1])
    for (const { field, label } of MAKER_PARTICLE_VALUES) {
      // Lovely plays particles no faster than their own rate
      const range = field === 'alpha' || field === 'rate' ? unit : { min: 0, step: 0.01 }
      add(layer, field, label, layer.overrides?.[field] ?? 1, range)
    }
    add(layer, 'colorn', 'Color', layer.overrides?.color ?? '1 1 1', unit, 0, true)
    for (const { id, key, offset } of canDrawParticles ? movableParticlePoints(layer.system) : [])
      add(layer, key, `Control point ${id}`, offset, { step: 1 })
    return result
  }
  if (layer.kind === 'image') {
    if (placed) {
      add(layer, 'scale', 'Scale', layer.scale)
      add(layer, 'angles', 'Rotation (°)', layer.rotation ?? 0, { step: 1 }, 2)
    }
    add(layer, 'alpha', 'Opacity', layer.alpha ?? 1, unit)
    if (canAnimateLayers)
      add(layer, 'brightness', 'Brightness', layer.brightness ?? 1, { min: 0, step: 0.01 })
  }
  if (layer.kind !== 'text') {
    add(layer, 'color', 'Tint', layer.color ?? '1 1 1', unit)
    add(layer, 'visible', 'Visible', layer.visible, { ...unit, step: 1 })
    if (placed) add(layer, 'parallaxDepth', 'Parallax', layer.parallaxDepth ?? [1, 1])
  }
  makerLayerEffects(layer).forEach((effect, index) => {
    const definition = findMakerEffect(effect.effect, own)
    if (!definition) return
    for (const property of definition.properties) {
      if (property.target !== 'value' || !isMakerPropertyActive(effect, definition, property))
        continue
      const label = index + 1 + ' · ' + definition.name + ' / ' + property.label
      const range =
        property.control === 'slider'
          ? { min: property.min, max: property.max, step: property.step }
          : property.control === 'color'
            ? unit
            : {}
      add(
        effect,
        property.key,
        label,
        makerEffectValue(effect, property),
        range,
        0,
        property.control === 'color',
      )
    }
  })
  return result
}

export function changeOwner(
  document: MakerDocument,
  layerId: number,
  channel: Channel,
  update: (owner: Owner) => Owner,
) {
  if (channel.path !== undefined)
    return changeCameraPath(document, layerId, channel.path, (path) => {
      const { tracks = {}, animations = {} } = update(pathOwner(path))
      const events = Object.values(animations).find((animation) => animation.events)?.events
      return { ...path, tracks, timing: animations[channel.property].timing, events }
    })
  return channel.effect === undefined
    ? changeLayer(document, layerId, (layer) =>
        layer.kind === 'sound' || layer.kind === 'kept' ? layer : { ...layer, ...update(layer) },
      )
    : changeEffect(document, layerId, channel.effect, (effect) => ({
        ...effect,
        ...update(effect),
      }))
}

export function animationFor(
  document: MakerDocument,
  channel: Channel,
  smooth: boolean,
): MakerAnimation {
  const { owner, property } = channel
  const existing = owner.animations?.[property]
  if (existing) return existing
  // Projects made before property clocks may have keys even without document.timing.
  const legacy = Object.keys(owner.tracks ?? {}).some((field) => field.startsWith(property + '.'))
  return {
    relative:
      !legacy && channel.effect === undefined && ['origin', 'angles', 'scale'].includes(property),
    timing: legacy
      ? (document.timing ?? DEFAULT_TIMING)
      : { ...DEFAULT_TIMING, wraploop: smooth || undefined },
  }
}

/** Only animated siblings can lead a group, and a parent cannot itself be a child. */
export function linkTargets(options: Channel[], channel: Channel) {
  if (
    channel.path !== undefined ||
    Object.values(channel.owner.animations ?? {}).some((a) => a.parent === channel.property)
  )
    return []
  const targets = new Map<string, Channel>()
  for (const other of options) {
    if (
      other.effect !== channel.effect ||
      other.property === channel.property ||
      other.bound ||
      !other.keys.length ||
      other.owner.animations?.[other.property]?.parent
    )
      continue
    targets.set(other.property, other)
  }
  return [...targets.values()]
}

export function groupOf(owner: Owner, property: string) {
  return owner.animations?.[property]?.parent ?? property
}

const inFrameOrder = (events: readonly MakerAnimationEvent[]) =>
  events.length ? events.toSorted((a, b) => a.frame - b.frame) : undefined

/** The events of a property's animation, which its parent holds when it is linked. */
export const eventsOf = ({ owner, property }: Channel): readonly MakerAnimationEvent[] =>
  owner.animations?.[groupOf(owner, property)]?.events ?? []

export function setEvents(
  document: MakerDocument,
  layerId: number,
  channel: Channel,
  events: readonly MakerAnimationEvent[],
) {
  const root = groupOf(channel.owner, channel.property)
  const settings =
    channel.owner.animations?.[root] ??
    animationFor(document, { ...channel, property: root }, false)
  return changeOwner(document, layerId, channel, (owner) => ({
    tracks: owner.tracks,
    animations: { ...owner.animations, [root]: { ...settings, events: inFrameOrder(events) } },
  }))
}

export function configureAnimation(
  document: MakerDocument,
  layerId: number,
  channel: Channel,
  settings: MakerAnimation,
) {
  const { property } = channel
  // The renderer only limits what is offered, so every axis takes part here
  const layer = document.layers.find((candidate) => candidate.id === layerId) ?? null
  const shown = {
    space: document.space !== undefined,
    path: channel.path,
    own: document.effects,
    canDrawParticles: true,
  }
  const axes = channels(layer, true, shown).filter((axis) => axis.effect === channel.effect)
  const parent = settings.parent
  const linking = parent && parent !== channel.owner.animations?.[property]?.parent
  if (linking) {
    const target = linkTargets(axes, channel).find((c) => c.property === parent)
    if (!target) return document
    const { timing } = animationFor(document, target, false)
    // An existing path must fit before it can join a shorter clock.
    if (!fitsClock(channel, timing)) return document
    // The parent runs the events of everything linked to it
    settings = { ...settings, timing, events: undefined }
  }
  return changeOwner(document, layerId, channel, (owner) => {
    const tracks = { ...owner.tracks }
    const animations = { ...owner.animations, [property]: settings }
    const root = parent ?? property
    const relative = !!owner.animations?.[property]?.relative
    for (const axis of axes) {
      if (axis.property !== property || !!settings.relative === relative) continue
      const keys = tracks[axis.field]
      if (keys)
        tracks[axis.field] = keys.map((key) => ({
          ...key,
          value: key.value + (relative ? axis.base : -axis.base),
        }))
    }
    // Copy the clock to every member, including inactive effect parameters.
    animations[root] = { ...animations[root], timing: settings.timing }
    if (linking)
      animations[root] = {
        ...animations[root],
        events: inFrameOrder([
          ...(animations[root].events ?? []),
          ...(owner.animations?.[property]?.events ?? []),
        ]),
      }
    for (const [key, animation] of Object.entries(animations)) {
      if (animation.parent === root) animations[key] = { ...animation, timing: settings.timing }
    }
    for (const [field, keys] of Object.entries(tracks)) {
      if (!settings.timing.wraploop || groupOf({ animations }, field.split('.')[0]) !== root)
        continue
      const kept = keys.filter((key) => key.frame < settings.timing.length)
      if (kept.length) tracks[field] = kept
      else delete tracks[field]
    }
    return { tracks, animations }
  })
}

export function editKeys(
  document: MakerDocument,
  layerId: number,
  channel: Channel,
  frame: number,
  key?: MakerKey,
  settings = animationFor(document, channel, false),
) {
  return changeOwner(document, layerId, channel, (owner) => {
    const tracks = { ...owner.tracks }
    const keys = (tracks[channel.field] ?? []).filter(
      (item) => item.frame !== frame && item.frame !== key?.frame,
    )
    if (key && !keys.length && !tracks[channel.field]?.length && key.frame > 0)
      keys.push({ frame: 0, value: settings.relative ? 0 : channel.base })
    if (key) keys.push(key)
    if (keys.length) tracks[channel.field] = keys.toSorted((a, b) => a.frame - b.frame)
    else delete tracks[channel.field]
    const animations = { ...owner.animations, [channel.property]: settings }
    if (!Object.keys(tracks).some((field) => field.startsWith(channel.property + '.'))) {
      const children = Object.keys(animations).filter(
        (name) => animations[name].parent === channel.property,
      )
      for (const name of children) animations[name] = { ...animations[name], parent: undefined }
      // An animation without keys is not saved, so one that still plays takes over the events
      const heir = children.find((name) =>
        Object.keys(tracks).some((field) => field.startsWith(name + '.')),
      )
      if (heir) {
        animations[heir] = { ...animations[heir], events: settings.events }
        animations[channel.property] = { ...settings, events: undefined }
      }
    }
    return { tracks: Object.keys(tracks).length ? tracks : undefined, animations }
  })
}

/** Keys with one of them at another frame, in order. */
export function moveKey(keys: readonly MakerKey[], move: { from: number; to: number } | null) {
  if (!move) return keys
  return keys
    .map((key) => (key.frame === move.from ? { ...key, frame: move.to } : key))
    .toSorted((a, b) => a.frame - b.frame)
}

/** Whether a property's own keys, not those of its linked group, end inside a clock. */
export const fitsClock = ({ owner, property }: Channel, { length, wraploop }: MakerTiming) =>
  Object.entries(owner.tracks ?? {}).every(
    ([field, keys]) =>
      field.split('.')[0] !== property || (keys.at(-1)?.frame ?? 0) <= length - Number(!!wraploop),
  )

export function lastKey(channel: Channel) {
  let last = 0
  for (const [field, keys] of Object.entries(channel.owner.tracks ?? {}))
    if (groupOf(channel.owner, field.split('.')[0]) === groupOf(channel.owner, channel.property))
      last = Math.max(last, keys.at(-1)?.frame ?? 0)
  return last
}

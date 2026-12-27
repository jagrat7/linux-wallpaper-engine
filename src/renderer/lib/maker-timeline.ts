import {
  findMakerEffect,
  isMakerPropertyActive,
  makerEffectValue,
  type MakerLayer,
  type MakerDocument,
  type MakerValue,
  type MakerEffectInstance,
} from '@wallpaperx/contracts/maker'
import {
  DEFAULT_TIMING,
  type MakerAnimation,
  type MakerKey,
} from '@wallpaperx/contracts/maker-animation'
import { changeEffect, changeLayer } from './maker'

type Owner = Pick<MakerEffectInstance, 'tracks' | 'animations'>

interface Channel {
  owner: Owner
  property: string
  label: string
  id: string
  effect?: number
  field: string
  base: number
  keys: readonly MakerKey[]
  min?: number
  max?: number
  step?: number
  bound: boolean
}

export function channels(layer: MakerLayer | null) {
  const result: Channel[] = []
  if (layer?.kind !== 'image' && layer?.kind !== 'solid') return result
  function add(
    owner: Extract<MakerLayer, { kind: 'image' | 'solid' }> | MakerEffectInstance,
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
        field,
        id: (effect ?? 'layer') + '.' + field,
        label: parts.length === 1 ? label : label + ' ' + axes[index],
        base,
        keys: owner.tracks?.[field] ?? [],
        effect,
        bound: Boolean(owner.bindings?.[property]),
        ...range,
      })
    })
  }
  const unit = { min: 0, max: 1, step: 0.01 }
  add(layer, 'origin', 'Position', layer.origin, { step: 1 })
  if (layer.kind === 'image') {
    add(layer, 'scale', 'Scale', layer.scale)
    add(layer, 'angles', 'Rotation (°)', layer.rotation ?? 0, { step: 1 }, 2)
    add(layer, 'alpha', 'Opacity', layer.alpha ?? 1, unit)
  }
  add(layer, 'color', 'Tint', layer.color ?? '1 1 1', unit)
  add(layer, 'visible', 'Visible', layer.visible, { ...unit, step: 1 })
  add(layer, 'parallaxDepth', 'Parallax', layer.parallaxDepth ?? [1, 1])
  if (layer.kind === 'image')
    layer.effects.forEach((effect, index) => {
      const definition = findMakerEffect(effect.effect)
      if (!definition || effect.effect === 'cursorripple') return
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

function changeOwner(
  document: MakerDocument,
  layerId: number,
  channel: Channel,
  update: (owner: Owner) => Owner,
) {
  return channel.effect === undefined
    ? changeLayer(document, layerId, (layer) =>
        layer.kind === 'image' || layer.kind === 'solid' ? { ...layer, ...update(layer) } : layer,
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

export function configureAnimation(
  document: MakerDocument,
  layerId: number,
  channel: Channel,
  settings: MakerAnimation,
) {
  const { property } = channel
  const axes = channels(document.layers.find((layer) => layer.id === layerId) ?? null).filter(
    (axis) => axis.effect === channel.effect && axis.property === property,
  )
  return changeOwner(document, layerId, channel, (owner) => {
    const tracks = { ...owner.tracks }
    const relative = !!owner.animations?.[property]?.relative
    for (const axis of axes) {
      let keys = tracks[axis.field]
      if (!keys) continue
      if (settings.timing.wraploop) keys = keys.filter((key) => key.frame < settings.timing.length)
      if (!!settings.relative !== relative)
        keys = keys.map((key) => ({
          ...key,
          value: key.value + (relative ? axis.base : -axis.base),
        }))
      if (keys.length) tracks[axis.field] = keys
      else delete tracks[axis.field]
    }
    return { tracks, animations: { ...owner.animations, [property]: settings } }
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
    return {
      tracks: Object.keys(tracks).length ? tracks : undefined,
      animations: { ...owner.animations, [channel.property]: settings },
    }
  })
}

/** Keys with one of them at another frame, in order. */
export function moveKey(keys: readonly MakerKey[], move: { from: number; to: number } | null) {
  if (!move) return keys
  return keys
    .map((key) => (key.frame === move.from ? { ...key, frame: move.to } : key))
    .toSorted((a, b) => a.frame - b.frame)
}

export function lastKey(channel: Channel) {
  let last = 0
  for (const [field, keys] of Object.entries(channel.owner.tracks ?? {}))
    if (field.startsWith(channel.property + '.')) last = Math.max(last, keys.at(-1)?.frame ?? 0)
  return last
}

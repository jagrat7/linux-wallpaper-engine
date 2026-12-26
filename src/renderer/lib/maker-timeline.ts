import {
  findMakerEffect,
  isMakerPropertyActive,
  makerEffectValue,
  type MakerLayer,
  type MakerDocument,
  type MakerValue,
  type MakerEffectInstance,
} from '@wallpaperx/contracts/maker'
import { type MakerKey, type MakerTiming } from '@wallpaperx/contracts/maker-animation'
import { changeEffect, changeLayer } from './maker'

interface Channel {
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

export function editKeys(
  document: MakerDocument,
  layerId: number,
  channel: Channel,
  frame: number,
  key?: MakerKey,
) {
  const update = <T extends { tracks?: MakerEffectInstance['tracks'] }>(owner: T) => {
    const tracks = { ...owner.tracks }
    const keys = (tracks[channel.field] ?? []).filter(
      (item) => item.frame !== frame && item.frame !== key?.frame,
    )
    if (key && !keys.length && !tracks[channel.field]?.length && key.frame > 0)
      keys.push({ frame: 0, value: channel.base })
    if (key) keys.push(key)
    if (keys.length) tracks[channel.field] = keys.toSorted((a, b) => a.frame - b.frame)
    else delete tracks[channel.field]
    return { ...owner, tracks: Object.keys(tracks).length ? tracks : undefined }
  }
  return channel.effect === undefined
    ? changeLayer(document, layerId, (layer) =>
        layer.kind === 'image' || layer.kind === 'solid' ? update(layer) : layer,
      )
    : changeEffect(document, layerId, channel.effect, update)
}

export function playbackFrame(elapsed: number, { length, mode }: MakerTiming) {
  if (mode === 'single') return Math.min(length, elapsed)
  if (mode === 'loop') return elapsed % length
  return length - Math.abs((elapsed % (2 * length)) - length)
}

export function lastKey(document: MakerDocument) {
  let last = 0
  for (const layer of document.layers) {
    if (layer.kind !== 'image' && layer.kind !== 'solid') continue
    for (const owner of [layer, ...(layer.kind === 'image' ? layer.effects : [])]) {
      for (const keys of Object.values(owner.tracks ?? {}))
        last = Math.max(last, keys.at(-1)?.frame ?? 0)
    }
  }
  return last
}

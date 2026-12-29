import {
  findMakerEffect,
  isMakerGroup,
  isMakerLayerTurnable,
  makerBindingName,
  makerLayerEffects,
  nextMakerId,
  takesMakerEffects,
  type MakerDocument,
  type MakerEffectInstance,
  type MakerLayer,
} from '@wallpaperx/contracts/maker'
import {
  changeLayer,
  firstPose,
  keyed,
  layerBox,
  layerGroup,
  layersWithin,
  layerLabel,
  layerLocked,
  moveLayer,
  reorderLayers,
  stepLayer,
} from './maker'

export type CanvasTool = 'select' | 'move' | 'rotate' | 'scale'

function allocateIds(document: MakerDocument) {
  let free = nextMakerId(document)
  return (count = 1) => {
    const first = free
    free += count
    return first
  }
}

/** Effects own a consecutive run of pass ids immediately after the instance id. */
function copyEffects(
  effects: MakerEffectInstance[],
  own: MakerDocument['effects'],
  reserve: (count?: number) => number,
) {
  return effects.map((effect) => ({
    ...structuredClone(effect),
    id: reserve(1 + (findMakerEffect(effect.effect, own)?.passes.length ?? 0)),
  }))
}

/** Duplicate the selected layer and the members of its group in a single undo step. */
export function duplicateLayer(document: MakerDocument, id: number) {
  const index = document.layers.findIndex((layer) => layer.id === id)
  const source = document.layers[index]
  if (!source) return document
  const reserve = allocateIds(document)
  const copy = (original: MakerLayer): MakerLayer => {
    const layer = { ...structuredClone(original), id: reserve() }
    if (takesMakerEffects(layer)) {
      const effects = copyEffects(makerLayerEffects(layer), document.effects, reserve)
      if (layer.kind === 'text') return { ...layer, effects }
      return {
        ...layer,
        effects,
        ...(layer.skeleton && { skeleton: { ...layer.skeleton, id: reserve() } }),
        ...(layer.puppet && {
          puppet: {
            ...layer.puppet,
            animations: layer.puppet.animations.map((clip) => ({ ...clip, id: reserve() })),
          },
        }),
      }
    }
    if (layer.kind === 'model' && layer.rig) {
      return {
        ...layer,
        rig: {
          ...layer.rig,
          animations: layer.rig.animations.map((clip) => ({ ...clip, id: reserve() })),
        },
      }
    }
    return layer
  }
  const duplicate = { ...copy(source), name: layerLabel(source) + ' copy' }
  if (!isMakerGroup(source)) {
    return { ...document, layers: document.layers.toSpliced(index + 1, 0, duplicate) }
  }
  const within = layersWithin(document, id)
  const members = document.layers.filter((layer) => within.has(layer.id))
  const copies = members.map(copy)
  // Each goes in the copy of what the original is in
  const ids = new Map([
    [id, duplicate.id],
    ...members.map((member, at) => [member.id, copies[at].id] as const),
  ])
  return {
    ...document,
    layers: document.layers.toSpliced(
      index + 1,
      0,
      ...copies.map((member) => ({ ...member, parent: ids.get(member.parent ?? 0) })),
      duplicate,
    ),
  }
}

/** Append independent instances. A deleted user property must not leave a phantom binding. */
export function pasteEffects(document: MakerDocument, id: number, effects: MakerEffectInstance[]) {
  const copies = copyEffects(effects, document.effects, allocateIds(document))
  const known = new Set(document.properties.map(({ name }) => name))
  const cleaned = copies.map((effect) =>
    !effect.bindings
      ? effect
      : {
          ...effect,
          bindings: Object.fromEntries(
            Object.entries(effect.bindings).filter(
              ([, binding]) =>
                known.has(makerBindingName(binding)) ||
                (typeof binding === 'object' && 'type' in binding && binding.type === 'system'),
            ),
          ),
        },
  )
  return changeLayer(document, id, (layer) =>
    takesMakerEffects(layer)
      ? { ...layer, effects: [...makerLayerEffects(layer), ...cleaned] }
      : layer,
  )
}

/** A layer's index is relative to its siblings, in the top-first order the panel shows. */
export function layerSiblings(document: MakerDocument, layer: MakerLayer) {
  return document.layers.filter((item) => layerGroup(item) === layerGroup(layer)).reverse()
}

export function moveInStack(document: MakerDocument, layer: MakerLayer, index: number) {
  const siblings = layerSiblings(document, layer)
  const from = siblings.findIndex(({ id }) => id === layer.id)
  if (from < 0 || from === index || !siblings[index]) return document
  siblings.splice(index, 0, ...siblings.splice(from, 1))
  let next = 0
  return reorderLayers(
    document,
    document.layers
      .toReversed()
      .map((item) =>
        String(layerGroup(item) === layerGroup(layer) ? siblings[next++].id : item.id),
      ),
  )
}

export function canTransform(document: MakerDocument, layer: MakerLayer, tool: CanvasTool) {
  if (layer.kind === 'sound' || layerLocked(document, layer)) return false
  if (
    'follow' in layer &&
    layer.follow &&
    (tool === 'move' || (tool === 'rotate' && layer.follow.align))
  )
    return false
  if (tool === 'select' || tool === 'move' || layer.kind === 'model') return true
  if (layer.kind === 'kept') return false
  if (layer.kind === 'path') return true
  if (layer.kind === 'light') return tool === 'rotate' && layer.shape !== 'point'
  return !keyed(layer, tool === 'scale' ? 'scale' : 'angles')
}

/** Center the visible layer, taking the parent's orientation and scale into account. */
export function centerLayer(document: MakerDocument, layer: MakerLayer) {
  const box = layerBox(layer, document)
  const dx = (document.width - box.width) / 2 - box.left
  const dy = (document.height - box.height) / 2 - box.top
  return moveLayer(document, layer.id, stepLayer(layer, document, dx, dy))
}

/** Angles in the canvas run clockwise. A model's roll is its Z angle. */
export function layerRotation(layer: MakerLayer) {
  if (layer.kind === 'model') return layer.rotation[2]
  if (layer.kind === 'light') return layer.direction ?? 0
  return isMakerLayerTurnable(layer) || layer.kind === 'path' ? (layer.rotation ?? 0) : 0
}

export function rotateLayer(document: MakerDocument, layer: MakerLayer, degrees: number) {
  if (!canTransform(document, layer, 'rotate')) return document
  return changeLayer(document, layer.id, (item) => {
    if (item.kind === 'model')
      return { ...item, rotation: [item.rotation[0], item.rotation[1], degrees] }
    if (item.kind === 'light') return { ...item, direction: degrees }
    return { ...item, rotation: degrees }
  })
}

/** The pointer starts at the original transform. Avoid accumulating round-off over a drag. */
export function scaleLayer(document: MakerDocument, layer: MakerLayer, x: number, y: number) {
  if (!canTransform(document, layer, 'scale')) return document
  return changeLayer(document, layer.id, (item) => {
    if (item.kind === 'model' && layer.kind === 'model')
      return { ...item, size: Math.max(1, layer.size * x) }
    if (
      (!isMakerLayerTurnable(layer) && layer.kind !== 'path') ||
      (!isMakerLayerTurnable(item) && item.kind !== 'path')
    )
      return item
    const [sx, sy] = layer.scale ?? [1, 1]
    return { ...item, scale: [Math.max(0.01, sx * x), Math.max(0.01, sy * y)] }
  })
}

/** Copy the starting pose, preserving animation tracks and the target layer's own content. */
export function pasteTransform(document: MakerDocument, layer: MakerLayer, source: MakerLayer) {
  if (!canTransform(document, layer, 'move')) return document
  const pose = firstPose(source, document)
  const moved = moveLayer(document, layer.id, pose.origin)
  const turned = rotateLayer(moved, layer, layerRotation(pose))
  return changeLayer(turned, layer.id, (item) => {
    if (item.kind === 'model' && pose.kind === 'model')
      return { ...item, rotation: pose.rotation, size: pose.size }
    if (item.kind === 'path' && 'scale' in pose) return { ...item, scale: pose.scale ?? [1, 1] }
    if (!isMakerLayerTurnable(item)) return item
    if (pose.kind === 'path')
      return keyed(item, 'scale') ? item : { ...item, scale: pose.scale ?? [1, 1] }
    if (!isMakerLayerTurnable(pose)) return item
    return {
      ...item,
      ...(!keyed(item, 'angles') && { tiltX: pose.tiltX, tiltY: pose.tiltY }),
      ...(!keyed(item, 'scale') && { scale: pose.scale ?? [1, 1] }),
    }
  })
}

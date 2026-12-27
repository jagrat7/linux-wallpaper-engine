import {
  isMakerLayerTurnable,
  nextMakerId,
  type MakerDocument,
  type MakerLayer,
  type MakerPath,
  type MakerPathPoint,
  type MakerTurnableLayer,
} from '@wallpaperx/contracts/maker'
import type { MakerTiming } from '@wallpaperx/contracts/maker-animation'
import { followedPath, followPose, pathHandles } from '@wallpaperx/maker-path'

export function addPath(document: MakerDocument): MakerDocument {
  const path: MakerPath = {
    kind: 'path',
    id: nextMakerId(document),
    name: 'Path',
    visible: true,
    origin: [document.width / 2, document.height / 2],
    closed: false,
    quality: 1,
    points: [
      { id: 1, mode: 'Auto', position: [0, 0] },
      { id: 2, mode: 'Auto', position: [Math.min(200, document.width / 3), 0] },
    ],
  }
  return { ...document, layers: [...document.layers, path] }
}

export function appendPoint(path: MakerPath, position: MakerPathPoint['position']): MakerPath {
  if (path.points.length >= 512) return path
  const id = Math.max(...path.points.map((point) => point.id)) + 1
  return { ...path, points: [...path.points, { id, position, mode: 'Auto' }] }
}

export function removePoint(path: MakerPath, index: number): MakerPath {
  if (path.points.length <= 2 || !path.points[index]) return path
  return { ...path, points: path.points.toSpliced(index, 1) }
}

export function reversePath(path: MakerPath): MakerPath {
  const points = path.points.toReversed().map((point) => ({
    ...point,
    incoming: point.outgoing,
    outgoing: point.incoming,
  }))
  // A closed curve should still start at the same point after reversing.
  if (path.closed) points.unshift(points.pop()!)
  return { ...path, points }
}

/** Dragging an automatic handle makes it manual. Mirrored handles stay equal and opposite. */
export function movePathHandle(
  path: MakerPath,
  index: number,
  side: 'incoming' | 'outgoing',
  offset: MakerPathPoint['position'],
): MakerPath {
  const point = path.points[index]
  const other = side === 'incoming' ? 'outgoing' : 'incoming'
  const next: MakerPathPoint =
    point.mode === 'Independent'
      ? { ...point, ...pathHandles(path, index), [side]: offset }
      : { ...point, mode: 'Mirror', [side]: offset, [other]: [-offset[0], -offset[1]] }
  return { ...path, points: path.points.toSpliced(index, 1, next) }
}

export function canFollow(layer: MakerLayer) {
  return (
    isMakerLayerTurnable(layer) &&
    !('parent' in layer && layer.parent !== undefined) &&
    !layer.scripts?.origin?.trim() &&
    !layer.bindings?.origin &&
    !Object.entries(layer.tracks ?? {}).some(
      ([field, keys]) => field.startsWith('origin.') && keys.length,
    )
  )
}

export function setFollower(
  document: MakerDocument,
  layer: MakerLayer,
  source?: number,
): MakerLayer {
  if (!isMakerLayerTurnable(layer) || layer.locked) return layer
  if (source === undefined) return detachPath(document, layer)
  if (
    !canFollow(layer) ||
    !document.layers.some((item) => item.kind === 'path' && item.id === source)
  )
    return layer
  return {
    ...layer,
    follow: { source, progress: layer.follow?.progress ?? 0, align: layer.follow?.align ?? false },
  }
}

/** Detaching leaves the layer at its first visible pose and removes only path-owned keys. */
export function detachPath(document: MakerDocument, layer: MakerLayer): MakerLayer {
  if (!isMakerLayerTurnable(layer) || !layer.follow) return layer
  const path = followedPath(document, layer)
  const pose = path ? followPose(path, layer, 0) : layer
  return isMakerLayerTurnable(pose) ? { ...stopFollower(pose), follow: undefined } : layer
}

export function stopFollower(layer: MakerTurnableLayer) {
  const { 'pathprogress.0': _keys, ...tracks } = layer.tracks ?? {}
  const { pathprogress: _clock, ...animations } = layer.animations ?? {}
  const detached = Object.fromEntries(
    Object.entries(animations).map(([key, settings]) => [
      key,
      settings.parent === 'pathprogress' ? { ...settings, parent: undefined } : settings,
    ]),
  )
  return { ...layer, tracks, animations: detached }
}

/** A traversal uses the existing property clock, so it plays and scrubs with the timeline. */
export function animateFollower(
  layer: MakerLayer,
  timing: MakerTiming,
  reverse: boolean,
  linear: boolean,
): MakerLayer {
  if (!isMakerLayerTurnable(layer) || !layer.follow) return layer
  const keys = [
    { frame: 0, value: Number(reverse), linear },
    { frame: timing.length, value: Number(!reverse), linear },
  ]
  return {
    ...layer,
    tracks: { ...layer.tracks, 'pathprogress.0': keys },
    animations: { ...layer.animations, pathprogress: { timing } },
  }
}

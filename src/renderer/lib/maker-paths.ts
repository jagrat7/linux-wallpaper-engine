import {
  isMakerLayerTurnable,
  nextMakerId,
  type MakerDocument,
  type MakerLayer,
  type MakerPath,
  type MakerPathPoint,
  type MakerTurnableLayer,
} from '@wallpaperx/contracts/maker'
import { sampleKeys, type MakerKey, type MakerTiming } from '@wallpaperx/contracts/maker-animation'
import { followedPath, followPose, followProgress, pathHandles } from '@wallpaperx/maker-path'
import { layerGroup, translateLayer } from './maker'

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

/** Makes a layer follow a path, or lets it go where it is (no `source`). */
export function setFollower(document: MakerDocument, id: number, source?: number): MakerDocument {
  if (source === undefined) return detachPath(document, id)
  if (!document.layers.some((item) => item.kind === 'path' && item.id === source)) return document
  return {
    ...document,
    layers: document.layers.map((layer) =>
      layer.id === id && isMakerLayerTurnable(layer) && !layer.locked && canFollow(layer)
        ? {
            ...layer,
            follow: {
              source,
              progress: layer.follow?.progress ?? 0,
              align: layer.follow?.align ?? false,
            },
          }
        : layer,
    ),
  }
}

/**
 * Detaching leaves the layer at its first visible pose and removes only path-owned keys. A
 * group's layers come along, as they do when it is moved.
 */
export function detachPath(document: MakerDocument, id: number): MakerDocument {
  const layer = document.layers.find((item) => item.id === id)
  if (!layer || !isMakerLayerTurnable(layer) || !layer.follow) return document
  const path = followedPath(document, layer)
  const pose = path ? followPose(path, layer, 0) : layer
  if (!isMakerLayerTurnable(pose)) return document
  const [dx, dy] = [pose.origin[0] - layer.origin[0], pose.origin[1] - layer.origin[1]]
  return {
    ...document,
    layers: document.layers.map((item) => {
      if (item.id === id) return { ...stopFollower(pose), follow: undefined }
      return layerGroup(item) === id ? translateLayer(item, dx, dy) : item
    }),
  }
}

/** Removes the animation along the path. The layer stays where on the path it started. */
export function stopFollower(layer: MakerTurnableLayer) {
  const { 'pathprogress.0': _keys, ...tracks } = layer.tracks ?? {}
  const { pathprogress: _clock, ...animations } = layer.animations ?? {}
  const detached = Object.fromEntries(
    Object.entries(animations).map(([key, settings]) => [
      key,
      settings.parent === 'pathprogress' ? { ...settings, parent: undefined } : settings,
    ]),
  )
  const follow = layer.follow && { ...layer.follow, progress: followProgress(layer, 0) }
  return { ...layer, tracks, animations: detached, follow }
}

/** Ends keys at `length`, with a key there that holds the value they had. */
function endKeys(keys: readonly MakerKey[], length: number): readonly MakerKey[] {
  const past = keys.find((key) => key.frame > length)
  if (!past) return keys
  const kept = keys.filter((key) => key.frame <= length)
  if (kept.at(-1)?.frame === length) return kept
  return [...kept, { ...past, frame: length, value: sampleKeys(keys, length, past.value) }]
}

/**
 * A traversal uses the existing property clock, so it plays and scrubs with the timeline.
 * Replacing one keeps the clock's links and the events that still fit, and as in the timeline
 * everything on that clock takes the new timing. Keys past a shorter clock's end are cut off.
 */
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
  const animations = {
    ...layer.animations,
    pathprogress: { ...layer.animations?.pathprogress, relative: undefined, timing },
  }
  const root = animations.pathprogress.parent ?? 'pathprogress'
  const onClock = (property: string) =>
    property === root || layer.animations?.[property]?.parent === root
  const tracks = Object.entries(layer.tracks ?? {}).map(([field, track]) => [
    field,
    onClock(field.split('.')[0]) ? endKeys(track, timing.length) : track,
  ])
  return {
    ...layer,
    tracks: { ...Object.fromEntries(tracks), 'pathprogress.0': keys },
    animations: Object.fromEntries(
      Object.entries(animations).map(([key, settings]) => [
        key,
        onClock(key)
          ? {
              ...settings,
              timing,
              events: settings.events?.filter(({ frame }) => frame <= timing.length),
            }
          : settings,
      ]),
    ),
  }
}

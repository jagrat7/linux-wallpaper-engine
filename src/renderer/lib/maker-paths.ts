import {
  isMakerLayerTurnable,
  nextMakerId,
  type MakerDocument,
  type MakerLayer,
  type MakerPath,
  type MakerPathPoint,
  type MakerTurnableLayer,
} from '@wallpaperx/contracts/maker'
import {
  DEFAULT_TIMING,
  playbackFrame,
  type MakerKey,
  type MakerTiming,
} from '@wallpaperx/contracts/maker-animation'
import {
  followedPath,
  followPose,
  pathAt,
  pathHandles,
  pathProperty,
  usedPath,
} from '@wallpaperx/maker-path'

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

/** Where a path is at the start of the scene, with its points where their first keys put them. */
export const pathAtStart = (document: MakerDocument, layer: MakerLayer) => {
  const path = usedPath(document, layer)
  return path && pathAt(path, 0, document.timing ?? DEFAULT_TIMING)
}

/**
 * Keys a point or handle where it is dragged to while the timeline is open. All of a path's points share
 * one clock, so its whole shape loops together.
 */
export function keyPathPoint(
  path: MakerPath,
  index: number,
  side: 'position' | 'incoming' | 'outgoing',
  value: MakerPathPoint['position'],
  seconds: number,
): MakerPath {
  const point = path.points[index]
  if (!point) return path
  const lead = Object.entries(path.animations ?? {}).find(([, item]) => !item.parent)
  const timing: MakerTiming = lead?.[1].timing ?? { ...DEFAULT_TIMING, wraploop: true }
  const at = Math.round(playbackFrame(seconds * timing.fps, timing))
  const frame = Math.min(at, timing.length - Number(!!timing.wraploop))
  const tracks = { ...path.tracks }
  const animations = { ...path.animations }
  const set = (side: 'position' | 'incoming' | 'outgoing', value: MakerPathPoint['position']) => {
    const property = pathProperty(point.id, side)
    const base = side === 'position' ? point.position : pathHandles(path, index)[side]
    for (const axis of [0, 1] as const) {
      const field = `${property}.${axis}`
      const keys: readonly MakerKey[] =
        tracks[field] ?? (frame ? [{ frame: 0, value: base[axis] }] : [])
      const key = { ...keys.find((item) => item.frame === frame), frame, value: value[axis] }
      tracks[field] = [...keys.filter((item) => item.frame !== frame), key].toSorted(
        (a, b) => a.frame - b.frame,
      )
    }
    animations[property] ??= {
      timing,
      ...(lead && lead[0] !== property && { parent: lead[0] }),
    }
  }
  set(side, value)
  // The renderer mirrors the outgoing handle by itself, so both sides are keyed for an even curve
  if (side !== 'position' && point.mode === 'Mirror')
    set(side === 'incoming' ? 'outgoing' : 'incoming', [-value[0], -value[1]])
  return { ...path, tracks, animations }
}

/** Takes a path's keys away, leaving its points where they were set. */
export const stillPath = (path: MakerPath): MakerPath => ({
  ...path,
  tracks: undefined,
  animations: undefined,
})

/** Whether a layer can lie along a path. One that sits in a group is placed by it instead. */
export const canBend = (layer: MakerLayer): layer is MakerBendableLayer =>
  (layer.kind === 'image' || layer.kind === 'solid' || layer.kind === 'text') &&
  !('parent' in layer && layer.parent !== undefined) &&
  !('puppet' in layer && layer.puppet) &&
  !('skeleton' in layer && layer.skeleton)

export type MakerBendableLayer = Extract<MakerLayer, { kind: 'image' | 'solid' | 'text' }>

/** Lays a layer along a path, or flat again. A layer either bends along a path or follows one. */
export function setBend(document: MakerDocument, layer: MakerLayer, source?: number): MakerLayer {
  if (!canBend(layer) || layer.locked) return layer
  if (source === undefined) {
    const { tracks, animations } = stopProgress(layer, 'pathdeformprogress')
    return { ...layer, tracks, animations, bend: undefined }
  }
  const path = document.layers.find((item) => item.kind === 'path' && item.id === source)
  if (!path) return layer
  const flat = detachPath(document, layer)
  if (!canBend(flat)) return layer
  return {
    ...flat,
    bend: {
      mode: layer.kind === 'text' ? 'characters' : 'fixed',
      progress: 0.5,
      ...layer.bend,
      source,
    },
  }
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
    ...('bend' in layer && { bend: undefined }),
    follow: { progress: 0, align: false, ...layer.follow, source },
  }
}

/** Detaching leaves the layer at its first visible pose and removes only path-owned keys. */
export function detachPath(document: MakerDocument, layer: MakerLayer): MakerLayer {
  if (!isMakerLayerTurnable(layer) || !layer.follow) return layer
  const path = followedPath(document, layer) && pathAtStart(document, layer)
  const pose = path ? followPose(path, layer, 0) : layer
  return isMakerLayerTurnable(pose)
    ? { ...stopProgress(pose, 'pathprogress'), follow: undefined }
    : layer
}

/**
 * A traversal uses the existing property clock, so it plays and scrubs with the timeline. `property` is
 * the layer's progress along the path it follows or bends along.
 */
export function animateProgress(
  layer: MakerLayer,
  property: 'pathprogress' | 'pathdeformprogress',
  timing: MakerTiming,
  reverse: boolean,
  linear: boolean,
): MakerLayer {
  if (!isMakerLayerTurnable(layer)) return layer
  const keys = [
    { frame: 0, value: Number(reverse), linear },
    { frame: timing.length, value: Number(!reverse), linear },
  ]
  return {
    ...layer,
    tracks: { ...layer.tracks, [`${property}.0`]: keys },
    animations: { ...layer.animations, [property]: { timing } },
  }
}

export function stopProgress(
  layer: MakerTurnableLayer,
  property: 'pathprogress' | 'pathdeformprogress',
): MakerTurnableLayer {
  const { [`${property}.0`]: _keys, ...tracks } = layer.tracks ?? {}
  const { [property]: _clock, ...animations } = layer.animations ?? {}
  const detached = Object.fromEntries(
    Object.entries(animations).map(([key, settings]) => [
      key,
      settings.parent === property ? { ...settings, parent: undefined } : settings,
    ]),
  )
  return { ...layer, tracks, animations: detached }
}

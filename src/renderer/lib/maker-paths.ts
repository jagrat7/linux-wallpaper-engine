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
  sampleKeys,
  type MakerKey,
  type MakerTiming,
} from '@wallpaperx/contracts/maker-animation'
import {
  followedPath,
  followPose,
  pathAt,
  pathHandles,
  pathProperty,
  progressAt,
  usedPath,
} from '@wallpaperx/maker-path'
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

/** Removes a point with its keys, as a later point can get its id. The others keep their shared clock. */
export function removePoint(path: MakerPath, index: number): MakerPath {
  const point = path.points[index]
  if (path.points.length <= 2 || !point) return path
  const gone = (field: string) => field.startsWith(`point${point.id}_`)
  const animations = Object.entries(path.animations ?? {})
  const kept = animations.filter(([key]) => !gone(key))
  const leaderless = kept.filter(([, { parent }]) => parent !== undefined && gone(parent))
  const events = animations.find(([key]) => key === leaderless[0]?.[1].parent)?.[1].events
  return {
    ...path,
    points: path.points.toSpliced(index, 1),
    ...(path.tracks && {
      tracks: Object.fromEntries(Object.entries(path.tracks).filter(([field]) => !gone(field))),
    }),
    ...(path.animations && {
      animations: Object.fromEntries(
        kept.map(([key, settings]) => {
          if (settings.parent === undefined || !gone(settings.parent)) return [key, settings]
          const [lead] = leaderless[0]
          return key === lead
            ? [key, { ...settings, parent: undefined, events }]
            : [key, { ...settings, parent: lead }]
        }),
      ),
    }),
  }
}

export function reversePath(path: MakerPath): MakerPath {
  const points = path.points.toReversed().map((point) => ({
    ...point,
    incoming: point.outgoing,
    outgoing: point.incoming,
  }))
  // A closed curve should still start at the same point after reversing.
  if (path.closed) points.unshift(points.pop()!)
  const swap = (field: string) =>
    field.replace(/_(incoming|outgoing)/, (_, side) =>
      side === 'incoming' ? '_outgoing' : '_incoming',
    )
  const swapped = <V>(record: Record<string, V>) =>
    Object.fromEntries(Object.entries(record).map(([key, value]) => [swap(key), value]))
  return {
    ...path,
    points,
    ...(path.tracks && { tracks: swapped(path.tracks) }),
    ...(path.animations && {
      animations: Object.fromEntries(
        Object.entries(swapped(path.animations)).map(([key, settings]) => [
          key,
          settings.parent ? { ...settings, parent: swap(settings.parent) } : settings,
        ]),
      ),
    }),
  }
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

const editLayer = (
  document: MakerDocument,
  id: number,
  edit: (layer: MakerLayer) => MakerLayer,
): MakerDocument => ({
  ...document,
  layers: document.layers.map((layer) => (layer.id === id ? edit(layer) : layer)),
})

const isPath = (document: MakerDocument, id: number) =>
  document.layers.some((item) => item.kind === 'path' && item.id === id)

/**
 * Lays a layer along a path, or flat again (no `source`). A layer either bends along a path or follows
 * one.
 */
export function setBend(document: MakerDocument, id: number, source?: number): MakerDocument {
  if (source !== undefined && !isPath(document, source)) return document
  const free = source === undefined ? document : detachPath(document, id)
  return editLayer(free, id, (layer) => {
    if (!canBend(layer) || layer.locked) return layer
    if (source !== undefined)
      return {
        ...layer,
        bend: {
          mode: layer.kind === 'text' ? 'characters' : 'fixed',
          progress: 0.5,
          ...layer.bend,
          source,
        },
      }
    const { tracks, animations } = stopProgress(layer, 'pathdeformprogress')
    return { ...layer, tracks, animations, bend: undefined }
  })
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
  if (!isPath(document, source)) return document
  return editLayer(document, id, (layer) =>
    isMakerLayerTurnable(layer) && !layer.locked && canFollow(layer)
      ? {
          ...layer,
          ...('bend' in layer && { bend: undefined }),
          follow: { progress: 0, align: false, ...layer.follow, source },
        }
      : layer,
  )
}

/**
 * Detaching leaves the layer at its first visible pose and removes only path-owned keys. A
 * group's layers come along, as they do when it is moved.
 */
export function detachPath(document: MakerDocument, id: number): MakerDocument {
  const layer = document.layers.find((item) => item.id === id)
  if (!layer || !isMakerLayerTurnable(layer) || !layer.follow) return document
  const path = followedPath(document, layer) && pathAtStart(document, layer)
  const pose = path ? followPose(path, layer, 0) : layer
  const [dx, dy] = [pose.origin[0] - layer.origin[0], pose.origin[1] - layer.origin[1]]
  return {
    ...document,
    layers: document.layers.map((item) => {
      if (item.id === id) return { ...stopProgress(pose, 'pathprogress'), follow: undefined }
      return layerGroup(item) === id ? translateLayer(item, dx, dy) : item
    }),
  }
}

/** Ends keys at `length`, with a key there that holds the value they had. */
export function endKeys(keys: readonly MakerKey[], length: number): readonly MakerKey[] {
  const past = keys.find((key) => key.frame > length)
  if (!past) return keys
  const kept = keys.filter((key) => key.frame <= length)
  if (kept.at(-1)?.frame === length) return kept
  return [...kept, { ...past, frame: length, value: sampleKeys(keys, length, past.value) }]
}

/**
 * A traversal uses the existing property clock, so it plays and scrubs with the timeline. `property` is
 * the layer's progress along the path it follows or bends along. Replacing one keeps the clock's links
 * and the events that still fit, and as in the timeline everything on that clock takes the new timing.
 * Keys past a shorter clock's end are cut off.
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
  const own = { ...layer.animations?.[property], relative: undefined, timing }
  const root = own.parent ?? property
  const onClock = (name: string) => name === root || layer.animations?.[name]?.parent === root
  const tracks = Object.entries(layer.tracks ?? {}).map(([field, track]) => [
    field,
    onClock(field.split('.')[0]) ? endKeys(track, timing.length) : track,
  ])
  return {
    ...layer,
    tracks: { ...Object.fromEntries(tracks), [`${property}.0`]: keys },
    animations: Object.fromEntries(
      Object.entries({ ...layer.animations, [property]: own }).map(([key, settings]) => [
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

/** Removes the animation along the path. The layer stays where on the path it started. */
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
  const progress = Math.max(0, Math.min(1, progressAt(layer, property, 0)))
  return {
    ...layer,
    tracks,
    animations: detached,
    ...(property === 'pathprogress'
      ? layer.follow && { follow: { ...layer.follow, progress } }
      : 'bend' in layer && layer.bend && { bend: { ...layer.bend, progress } }),
  }
}

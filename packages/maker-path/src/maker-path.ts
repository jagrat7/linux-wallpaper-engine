import type {
  MakerDocument,
  MakerLayer,
  MakerPath,
  MakerPathPoint,
} from '@wallpaperx/contracts/maker'
import {
  curveKeys,
  playbackFrame,
  sampleKeys,
  type MakerTiming,
} from '@wallpaperx/contracts/maker-animation'

type Point = MakerPathPoint['position']
type Segment = [Point, Point, Point, Point]

const delta = (a: Point, b: Point, factor = 1): Point => [
  (a[0] - b[0]) * factor,
  (a[1] - b[1]) * factor,
]
const add = (a: Point, b: Point): Point => [a[0] + b[0], a[1] + b[1]]

const EPSILON = 1e-7
const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1]
const times = (a: Point, factor: number): Point => [a[0] * factor, a[1] * factor]
const middle = (a: Point, b: Point): Point => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]

/** The direction through a point between two chords, leaning towards the shorter one. */
function direction(incoming: Point, outgoing: Point): Point {
  const a = Math.hypot(...incoming)
  const b = Math.hypot(...outgoing)
  if (a <= EPSILON) return b > EPSILON ? times(outgoing, 1 / b) : [0, 0]
  if (b <= EPSILON) return times(incoming, 1 / a)
  const sum = add(times(incoming, b / ((a + b) * a)), times(outgoing, a / ((a + b) * b)))
  const length = Math.hypot(...sum)
  return length <= EPSILON ? [0, 0] : times(sum, 1 / length)
}

/**
 * The handles of an Auto point, as Wallpaper Engine 2.9 and the renderer's PathCurve.cpp work them out: a
 * third of the way to the next point on a straight line and further around a bend, so four points make a
 * circle.
 */
function autoHandles({ points, closed }: MakerPath, index: number) {
  const at = (i: number) => points[i]?.position
  const { position } = points[index]
  const prev = at(index - 1) ?? (closed ? at(points.length - 1) : undefined)
  const next = at(index + 1) ?? (closed ? at(0) : undefined)
  const before = prev && delta(position, prev)
  const after = next && delta(next, position)
  const incoming = before ?? after ?? [0, 0]
  const outgoing = after ?? incoming

  // The ends of an open path bend like the point next to them, mirrored over the chord between the two
  const mirrored = (tangent: Point, chord: Point): Point => {
    const unit = times(chord, 1 / Math.hypot(...chord))
    return delta(times(unit, 2 * dot(tangent, unit)), tangent)
  }
  const open = !closed && points.length > 2
  const heading =
    open && !prev && next && Math.hypot(...outgoing) > EPSILON
      ? mirrored(direction(outgoing, delta(at(2), next)), outgoing)
      : open && !next && prev && Math.hypot(...incoming) > EPSILON
        ? mirrored(direction(delta(prev, at(index - 2)), incoming), incoming)
        : direction(incoming, outgoing)
  const reach = (chord: Point) => {
    const length = Math.hypot(...chord)
    const cosine = Math.min(1, Math.max(0, dot(heading, chord) / Math.max(length, EPSILON)))
    return length / ((cosine + 1) * 1.5)
  }
  return {
    incoming: times(heading, -reach(incoming)),
    outgoing: times(heading, reach(outgoing)),
  }
}

/** A point's handles, relative to it. Mirror keeps them opposite, and Corner has none. */
export function pathHandles(path: MakerPath, index: number): { incoming: Point; outgoing: Point } {
  const point = path.points[index]
  if (point.mode === 'Corner') return { incoming: [0, 0], outgoing: [0, 0] }
  const auto = autoHandles(path, index)
  if (point.mode === 'Auto') return auto
  const outgoing = point.outgoing ?? auto.outgoing
  const opposite = times(outgoing, -1)
  return {
    incoming: point.mode === 'Independent' ? (point.incoming ?? opposite) : opposite,
    outgoing,
  }
}

/** Convert path-local coordinates to canvas pixels, or undo the same transform while dragging. */
export function pathPoint(path: MakerPath, point: Point, inverse = false): Point {
  const [sx, sy] = path.scale ?? [1, 1]
  const angle = ((path.rotation ?? 0) * Math.PI) / 180
  const c = Math.cos(angle),
    s = Math.sin(angle)
  if (inverse) {
    const [x, y] = delta(point, path.origin)
    return [(x * c + y * s) / (sx || 1), (y * c - x * s) / (sy || 1)]
  }
  const [x, y] = point
  return add(path.origin, [x * sx * c - y * sy * s, x * sx * s + y * sy * c])
}

/** Cubic segments in the path's own space. */
function localSegments(path: MakerPath): Segment[] {
  const { points } = path
  return Array.from({ length: points.length - (path.closed ? 0 : 1) }, (_, index) => {
    const next = (index + 1) % points.length
    const from = points[index].position
    const to = points[next].position
    return [
      from,
      add(from, pathHandles(path, index).outgoing),
      add(to, pathHandles(path, next).incoming),
      to,
    ]
  })
}

/** The same in canvas space, for the overlay to draw. */
export const pathSegments = (path: MakerPath) =>
  localSegments(path).map(([a, b, c, d]): Segment => [
    pathPoint(path, a),
    pathPoint(path, b),
    pathPoint(path, c),
    pathPoint(path, d),
  ])

type Sample = { position: Point; tangent: Point; distance: number }

/** The slope of a cubic, with a fallback where two of its points coincide. */
function slope([a, b, c, d]: Segment, t: 0 | 1): Point {
  const end = t ? delta(d, c) : delta(b, a)
  if (9 * dot(end, end) > EPSILON) return end
  const inner = t ? delta(d, b) : delta(c, a)
  return dot(inner, inner) > EPSILON ? inner : delta(d, a)
}

/**
 * The curve as short straight lines with the distance along it. The renderer's PathCurve::flatten splits
 * at the same places, so a layer is at the same spot in the editor and on the desktop.
 */
function flatten(path: MakerPath): Sample[] {
  const samples: Sample[] = []
  const push = (position: Point, tangent: Point) => {
    const last = samples.at(-1)
    const distance = last ? last.distance + Math.hypot(...delta(position, last.position)) : 0
    let heading = tangent
    if (dot(heading, heading) <= EPSILON) heading = last ? delta(position, last.position) : [1, 0]
    if (dot(heading, heading) <= EPSILON) heading = last?.tangent ?? [1, 0]
    samples.push({ position, tangent: times(heading, 1 / Math.hypot(...heading)), distance })
  }
  const scale = (1 << (2 - path.quality)) ** 2
  const offLine = (point: Point, from: Point, to: Point) => {
    const line = delta(to, from)
    const length = dot(line, line)
    const along =
      length <= EPSILON ? 0 : Math.min(1, Math.max(0, dot(delta(point, from), line) / length))
    const off = delta(point, add(from, times(line, along)))
    return dot(off, off)
  }
  const aligned = (a: Point, b: Point) =>
    dot(a, b) >= 0 && (a[0] * b[1] - a[1] * b[0]) ** 2 <= dot(a, a) * dot(b, b) * scale * 0.0025
  const split = (segment: Segment, depth: number) => {
    const [a, b, c, d] = segment
    const chord = delta(d, a)
    const straight =
      offLine(b, a, d) <= scale * 0.0625 &&
      offLine(c, a, d) <= scale * 0.0625 &&
      aligned(slope(segment, 0), chord) &&
      aligned(slope(segment, 1), chord)
    if (!depth || straight) return push(d, slope(segment, 1))
    const ab = middle(a, b)
    const bc = middle(b, c)
    const cd = middle(c, d)
    const abc = middle(ab, bc)
    const bcd = middle(bc, cd)
    const center = middle(abc, bcd)
    split([a, ab, abc, center], depth - 1)
    split([center, bcd, cd, d], depth - 1)
  }

  const segments = localSegments(path)
  let depth = 10
  while (depth && segments.length * ((1 << depth) + 1) > 0x10000) depth--
  for (const segment of segments) {
    push(segment[0], slope(segment, 0))
    split(segment, depth)
  }
  return samples
}

// A path is immutable over a seek, and can be shared by several animated layers.
const flattened = new WeakMap<MakerPath, Sample[]>()

/**
 * Sample by distance, not by point: progress is a part of the length, in the path's own space. A closed
 * path goes on around, so its end is its start.
 */
export function samplePath(path: MakerPath, progress: number) {
  let samples = flattened.get(path)
  if (!samples) {
    samples = flatten(path)
    flattened.set(path, samples)
  }
  const part = path.closed ? progress - Math.floor(progress) : Math.max(0, Math.min(1, progress))
  const target = part * samples.at(-1)!.distance
  let low = 0,
    high = samples.length
  while (low < high) {
    const mid = (low + high) >>> 1
    if (samples[mid].distance < target) low = mid + 1
    else high = mid
  }
  const after = samples[Math.min(low, samples.length - 1)]
  const before = samples[low - 1] ?? after
  const gap = after.distance - before.distance
  const amount = gap <= EPSILON ? 0 : (target - before.distance) / gap
  const mix = (a: Point, b: Point) => add(times(a, 1 - amount), times(b, amount))
  const [dx, dy] = mix(before.tangent, after.tangent)
  return {
    origin: pathPoint(path, mix(before.position, after.position)),
    /** The way the curve heads, before the path itself is turned */
    heading: (Math.atan2(dy, dx) * 180) / Math.PI,
  }
}

export const pathLayer = (document: MakerDocument, id: number): MakerPath | undefined =>
  document.layers.find((item): item is MakerPath => item.kind === 'path' && item.id === id)

export const followedPath = (document: MakerDocument, layer: MakerLayer): MakerPath | undefined =>
  'follow' in layer && layer.follow ? pathLayer(document, layer.follow.source) : undefined

/** The path a layer follows or bends along. */
export const usedPath = (document: MakerDocument, layer: MakerLayer): MakerPath | undefined =>
  followedPath(document, layer) ??
  ('bend' in layer && layer.bend ? pathLayer(document, layer.bend.source) : undefined)

/** The path as it is after some seconds, with its points where their keys move them. */
export function pathAt(path: MakerPath, seconds: number, timing: MakerTiming): MakerPath {
  const { tracks, animations } = path
  if (!tracks || !Object.values(tracks).some((keys) => keys.length)) return path
  const points = path.points.map((point, index) => {
    const read = (side: 'position' | 'incoming' | 'outgoing', from: Point): Point => {
      const property = pathProperty(point.id, side)
      const settings = animations?.[property]
      const clock = settings?.timing ?? timing
      const at = (axis: 0 | 1) => {
        const keys = curveKeys(tracks[`${property}.${axis}`] ?? [], clock)
        if (!keys.length) return from[axis]
        const value = sampleKeys(keys, playbackFrame(seconds * clock.fps, clock), 0)
        return value + (settings?.relative ? from[axis] : 0)
      }
      return [at(0), at(1)]
    }
    const position = read('position', point.position)
    if (point.mode === 'Auto' || point.mode === 'Corner') return { ...point, position }
    const handles = pathHandles(path, index)
    return {
      ...point,
      position,
      incoming: read('incoming', handles.incoming),
      outgoing: read('outgoing', handles.outgoing),
    }
  })
  return { ...path, points }
}

/** What Wallpaper Engine calls the animated part of a path's point. */
export const pathProperty = (id: number, side: 'position' | 'incoming' | 'outgoing') =>
  `point${id}_${side}`

/** How far along its path a layer is at a frame of its animation; 1 is the end. */
export function progressAt(
  layer: MakerLayer,
  property: 'pathprogress' | 'pathdeformprogress',
  frame: number,
): number {
  const own =
    property === 'pathprogress' ? 'follow' in layer && layer.follow : 'bend' in layer && layer.bend
  if (!own || !('tracks' in layer || 'animations' in layer)) return own ? own.progress : 0
  const settings = layer.animations?.[property]
  const keys = curveKeys(layer.tracks?.[`${property}.0`] ?? [], settings?.timing)
  return settings?.relative
    ? own.progress + sampleKeys(keys, frame, 0)
    : sampleKeys(keys, frame, own.progress)
}

/** The follower's progress, and the frame it is carried in: the path's pose, turn and size. */
function carrier(path: MakerPath, layer: MakerLayer, frame: number) {
  if (!('follow' in layer) || !layer.follow) return undefined
  const { follow } = layer
  const pose = samplePath(path, progressAt(layer, 'pathprogress', frame))
  const rotation = (path.rotation ?? 0) + (follow.align ? pose.heading : 0)
  return { place: { ...path, origin: pose.origin, rotation }, follow }
}

/**
 * Where a follower is. As in Wallpaper Engine the path carries it like a group does, so the path's turn
 * and size reach it too, and the tangent turns it when it faces along the path.
 */
export function followPose<T extends MakerLayer>(path: MakerPath, layer: T, frame: number): T {
  const carried = carrier(path, layer, frame)
  if (!carried || !('follow' in layer)) return layer
  const { place, follow } = carried
  const [px, py] = path.scale ?? [1, 1]
  const [sx, sy] = layer.scale ?? [1, 1]
  return {
    ...layer,
    origin: pathPoint(place, follow.offset ?? [0, 0]),
    ...((px !== 1 || py !== 1) && { scale: [sx * px, sy * py] }),
    ...(place.rotation !== 0 && { rotation: (layer.rotation ?? 0) + place.rotation }),
  }
}

/** Moves a follower to a point on the canvas, which sets it off from the path there. */
export function offsetFollower<T extends MakerLayer>(path: MakerPath, layer: T, to: Point): T {
  const carried = carrier(path, layer, 0)
  if (!carried) return layer
  const [x, y] = pathPoint(carried.place, to, true).map((value) => Math.round(value) + 0)
  return { ...layer, follow: { ...carried.follow, offset: x || y ? [x, y] : undefined } }
}

import type {
  MakerDocument,
  MakerLayer,
  MakerPath,
  MakerPathPoint,
} from '@wallpaperx/contracts/maker'
import { curveKeys, sampleKeys } from '@wallpaperx/contracts/maker-animation'

type Point = MakerPathPoint['position']
type Segment = [Point, Point, Point, Point]

const delta = (a: Point, b: Point, factor = 1): Point => [
  (a[0] - b[0]) * factor,
  (a[1] - b[1]) * factor,
]
const add = (a: Point, b: Point): Point => [a[0] + b[0], a[1] + b[1]]

/** Auto tangents pass smoothly through interior points and follow the end chords. */
export function pathHandles(path: MakerPath, index: number) {
  const { points, closed } = path
  const point = points[index]
  const prev = points[index - 1] ?? (closed ? points.at(-1)! : point)
  const next = points[index + 1] ?? (closed ? points[0] : point)
  const tangent = delta(
    next.position,
    prev.position,
    prev === point || next === point ? 1 / 3 : 1 / 6,
  )
  const zero: Point = [0, 0]
  const manual = point.mode === 'Mirror' || point.mode === 'Independent'
  const outgoing = point.mode === 'Corner' ? zero : (manual && point.outgoing) || tangent
  const incoming = (point.mode === 'Independent' && point.incoming) || delta(zero, outgoing)
  return { incoming, outgoing }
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

/** Cubic segments in canvas space, shared by the SVG tool and the playback sampler. */
export function pathSegments(path: MakerPath): Segment[] {
  const { points } = path
  return Array.from({ length: points.length - (path.closed ? 0 : 1) }, (_, index) => {
    const next = (index + 1) % points.length
    const from = points[index].position
    const to = points[next].position
    return [
      pathPoint(path, from),
      pathPoint(path, add(from, pathHandles(path, index).outgoing)),
      pathPoint(path, add(to, pathHandles(path, next).incoming)),
      pathPoint(path, to),
    ]
  })
}

function cubic([a, b, c, d]: Segment, t: number): Point {
  const s = 1 - t
  const at = (i: number) =>
    s ** 3 * a[i] + 3 * s * s * t * b[i] + 3 * s * t * t * c[i] + t ** 3 * d[i]
  return [at(0), at(1)]
}

function measure(path: MakerPath) {
  const segments = pathSegments(path)
  const steps = [12, 32, 64][path.quality]
  let previous = segments[0][0]
  const distance = [0]
  for (const segment of segments) {
    for (let i = 1; i <= steps; i++) {
      const point = cubic(segment, i / steps)
      distance.push(distance.at(-1)! + Math.hypot(...delta(point, previous)))
      previous = point
    }
  }
  return { segments, steps, distance }
}

// A path is immutable over a seek, and can be shared by several animated layers.
const measurements = new WeakMap<MakerPath, ReturnType<typeof measure>>()

/** Sample by distance, not by segment index. A zero-length path still has a finite pose. */
export function samplePath(path: MakerPath, progress: number) {
  let measured = measurements.get(path)
  if (!measured) {
    measured = measure(path)
    measurements.set(path, measured)
  }
  const { segments, steps, distance } = measured
  const target = Math.max(0, Math.min(1, progress)) * distance.at(-1)!
  let low = 0,
    high = distance.length - 1
  while (high - low > 1) {
    const mid = (low + high) >>> 1
    if (distance[mid] < target) low = mid
    else high = mid
  }
  const fraction = (target - distance[low]) / (distance[high] - distance[low] || 1)
  const segment = segments[Math.floor(low / steps)]
  const t = ((low % steps) + fraction) / steps
  const origin = cubic(segment, t)
  const [dx, dy] = delta(
    cubic(segment, Math.min(1, t + 0.0001)),
    cubic(segment, Math.max(0, t - 0.0001)),
  )
  const rotation = (Math.atan2(dy, dx) * 180) / Math.PI
  return { origin, rotation }
}

export function followedPath(document: MakerDocument, layer: MakerLayer): MakerPath | undefined {
  const source = 'follow' in layer ? layer.follow?.source : undefined
  return source === undefined
    ? undefined
    : document.layers.find((item): item is MakerPath => item.kind === 'path' && item.id === source)
}

/** How far along its path a follower is at a frame of its animation, from 0 to 1. */
export function followProgress(layer: MakerLayer, frame: number): number {
  if (!('follow' in layer) || !layer.follow) return 0
  const settings = layer.animations?.pathprogress
  const keys = curveKeys(layer.tracks?.['pathprogress.0'] ?? [], settings?.timing)
  const base = layer.follow.progress
  const progress = settings?.relative
    ? base + sampleKeys(keys, frame, 0)
    : sampleKeys(keys, frame, base)
  return Math.max(0, Math.min(1, progress))
}

/** The tangent supplies the rotation only when the follower asks to face along the path. */
export function followPose(path: MakerPath, layer: MakerLayer, frame: number) {
  if (!('follow' in layer) || !layer.follow) return layer
  const pose = samplePath(path, followProgress(layer, frame))
  return { ...layer, origin: pose.origin, ...(layer.follow.align && { rotation: pose.rotation }) }
}

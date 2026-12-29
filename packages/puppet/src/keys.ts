import type { PuppetKey } from '@wallpaperx/contracts/puppet'

/** The keys of one axis. What does not move is a string or nothing in the file. */
export const axisKeys = (channel: unknown, axis: 0 | 1 | 2 = 0): readonly PuppetKey[] => {
  if (Array.isArray(channel)) return axis === 0 ? channel : []
  const keys = typeof channel === 'object' && channel ? Reflect.get(channel, `c${axis}`) : null
  return Array.isArray(keys) ? keys : []
}

const handle = (side: PuppetKey['back']) =>
  side && side.enabled !== false ? [side.x ?? 0, side.y ?? 0] : [0, 0]

/** Ends a loop on its first key, mirrored, so it runs into its start (FUN_1400ada10). */
export const loopKeys = (keys: readonly PuppetKey[], length: number): readonly PuppetKey[] => {
  const inner = keys.filter(({ frame }) => frame < length)
  if (inner.length < 2) return inner.length > 0 ? inner : keys.slice(0, 1)
  const [{ value, front }] = inner
  const [x, y] = handle(front)
  return [...inner, { frame: length, value, back: { x: -x, y: -y, enabled: x !== 0 || y !== 0 } }]
}

/**
 * The value of a list of keys at `frame`, as resourcecompiler64.exe FUN_1400add00 works it out: a
 * cubic curve whose handles reach `x` times half the gap sideways and `y` up.
 */
export function sampleKeys(keys: readonly PuppetKey[], frame: number, still: number): number {
  if (keys.length === 0) return still
  const next = keys.findIndex((key) => key.frame >= frame)
  if (next < 0) return keys[keys.length - 1].value
  const [to, from] = [keys[next], keys[next - 1]]
  if (!from || to.frame === frame) return to.value
  if (to.step) return from.value
  const gap = to.frame - from.frame
  // A held key's own handles do nothing
  const [frontX, frontY] = from.step ? [0, 0] : handle(from.front)
  const [backX, backY] = handle(to.back)
  const at = (t: number, a: number, b: number, c: number, d: number) => {
    const u = 1 - t
    return u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d
  }
  const [x1, x2] = [frontX / 2, 1 + backX / 2]
  const share = (frame - from.frame) / gap
  if (!frontX && !frontY && !backX && !backY) return from.value + share * (to.value - from.value)
  let [low, high] = [0, 1]
  for (let round = 0; round < 40; round++) {
    const middle = (low + high) / 2
    if (at(middle, 0, x1, x2, 1) < share) low = middle
    else high = middle
  }
  return at((low + high) / 2, from.value, from.value + frontY, to.value + backY, to.value)
}

export interface Smoothing {
  fps: number
  /** How far the movement eases behind its keys, and how closely it still follows them. */
  amount: number
  stiffness: number
  loops: boolean
}

/** Eases samples behind the keys, as the editor's Smoothness and Stiffness do (FUN_14000c220). */
export function smoothSamples(
  samples: readonly number[],
  { fps, amount, stiffness, loops }: Smoothing,
): readonly number[] {
  if (!amount || samples.length === 0) return samples
  const follow = (all: readonly number[]) => {
    let [last, before] = [all[0], all[0]]
    return all.map((target) => {
      const free = ((target - last) * stiffness) / (fps * fps) + last * 1.9 - before * 0.9
      before = last
      last = target + (free - target) * amount
      return last
    })
  }
  if (!loops) return follow(samples)
  // A loop starts from where it ended, and its last frame is its first again
  const once = samples.slice(0, -1)
  const settled = follow([follow(once)[once.length - 1], ...once.slice(1)])
  return [...settled, settled[0]]
}

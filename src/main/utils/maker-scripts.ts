import type { MakerLayer, MakerValue } from '@wallpaperx/contracts/maker'

export const vector = (...components: number[]) =>
  components.map((component) => component.toFixed(5)).join(' ')

/**
 * The layer values a live edit draws just as a fresh start would, at the defaults scene.json omits.
 * Not `visible`: a layer hidden at the start stays hidden.
 */
export const LIVE_LAYER = {
  alpha: 1,
  angles: vector(0, 0, 0),
  brightness: 1,
  color: vector(1, 1, 1),
  scale: vector(1, 1, 1),
}

/** A scene value with its script, keeping the value's user binding. */
export function scripted(value: unknown, script?: string) {
  if (!script?.trim()) return value
  return typeof value === 'object' && value !== null ? { ...value, script } : { value, script }
}

// The editor normally omits defaults. A scripted field always needs its initial value.
const scriptDefaults: Record<string, MakerValue> = {
  visible: true,
  ...LIVE_LAYER,
  parallaxDepth: vector(1, 1),
}

/** Puts a layer's scripts on its scene object. */
export function attachScripts(object: Record<string, unknown>, layer: MakerLayer) {
  for (const [key, source] of Object.entries(layer.scripts ?? {})) {
    if (!source.trim()) continue
    const value = object[key] ?? scriptDefaults[key]
    if (value !== undefined) object[key] = scripted(value, source)
  }
  return object
}

/** The errors of each running script test, by session and then by the renderer's property key. */
export const scriptErrors = new Map<string, Map<string, string>>()

/** Takes a property's error from a line of the renderer's log. */
export function collectScriptErrors(errors: Map<string, string>, line: string) {
  const match =
    /ScriptEngine \[([^\]]+)\]: (.+)|Script module '([^']+)' evaluation rejected: (.+)/.exec(line)
  if (!match || errors.size >= 50) return
  const key = match[1] ?? match[3]
  if (/_[0-9]+$/.test(key)) errors.set(key, (match[2] ?? match[4]).slice(0, 1000))
}

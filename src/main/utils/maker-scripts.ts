import {
  PARTICLE_SCRIPT_KEYS,
  type MakerLayer,
  type MakerSceneSettings,
  type MakerValue,
  type ScriptConsole,
  type ScriptControl,
} from '@wallpaperx/contracts/maker'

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
export function scripted(
  value: unknown,
  owner: Pick<MakerSceneSettings, 'scripts' | 'scriptProperties' | 'scriptBindings'>,
  key: string,
) {
  const script = owner.scripts?.[key]
  if (!script?.trim()) return value
  const base = typeof value === 'object' && value !== null ? value : { value }
  const picked = owner.scriptProperties?.[key]
  const bound = Object.entries(owner.scriptBindings?.[key] ?? {}).flatMap(([name, user]) => {
    const value = picked?.[name]
    return value === undefined ? [] : [[name, { user, value }]]
  })
  if (!picked && !bound.length) return { ...base, script }
  return { ...base, script, scriptproperties: { ...picked, ...Object.fromEntries(bound) } }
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
    // These are in the particle layer's `instanceoverride`, which its object is built with
    if (
      layer.kind === 'particle' &&
      (PARTICLE_SCRIPT_KEYS.includes(key) || key.startsWith('controlpoint'))
    )
      continue
    const value = object[key] ?? scriptDefaults[key]
    if (value !== undefined) object[key] = scripted(value, layer, key)
  }
  return object
}

/** What each running script test reported, by session. */
export const scriptConsoles = new Map<string, ScriptConsole>()

const text = (value: unknown): value is string => typeof value === 'string'

/** A declared script value as an editor control. The script wrote it, so nothing is taken on trust. */
function scriptControl(kind: string, json: string): ScriptControl | undefined {
  const { name, label, value, options, min = 0, max = 100, integer } = JSON.parse(json)
  if (!text(name) || !name || name === '__proto__') return undefined
  const base = { name, label: text(label) && label ? label : name }
  switch (kind) {
    case 'bool':
      return { ...base, kind, value: value === true }
    case 'text':
      return { ...base, kind, value: text(value) ? value : '' }
    case 'color':
      if (![value?.x, value?.y, value?.z].every(Number.isFinite)) return undefined
      return { ...base, kind, value: vector(value.x, value.y, value.z) }
    case 'slider':
      if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) return undefined
      return {
        ...base,
        kind,
        min,
        max,
        step: integer ? 1 : Math.min(0.01, (max - min) / 100),
        value: Number.isFinite(value) ? value : min,
      }
    case 'combo': {
      const choices = (Array.isArray(options) ? options : []).filter(
        (option) => text(option?.label) && text(option.value) && option.value,
      )
      if (!choices.length) return undefined
      return { ...base, kind, options: choices, value: text(value) ? value : choices[0].value }
    }
    default:
      return undefined
  }
}

/** Takes what a line of the renderer's log says about a script: output, a declared value or an error. */
export function collectScriptOutput(output: ScriptConsole, line: string) {
  const shader = /ShaderError \[([^\]]+?)(?::(\d+))?\]: (.+)/.exec(line)
  if (shader) {
    const [, file, at, text] = shader
    const message = text.replace(/^'([^']*)' : +/, '$1: ').slice(0, 500)
    // Each pass of each layer that uses a shader reports it again
    const known = output.shaders.some((other) => other.file === file && other.message === message)
    // What the compiler adds as it gives up at the error before
    const follows =
      /missing #endif|compilation terminated/.test(message) &&
      output.shaders.some((other) => other.file === file)
    if (!known && !follows && output.shaders.length < 50)
      output.shaders.push({ file, ...(at && { line: Number(at) }), message })
    return
  }
  // Output first: its text is the script's own and may look like the other two
  const log = /^Script(Log|Error) \[(\w+_\d+)\]: (.*)/.exec(line)
  if (log) {
    output.logs.push({ module: log[2], message: log[3].slice(0, 1000), error: log[1] === 'Error' })
    if (output.logs.length > 100) output.logs.shift()
    return
  }
  const property = /^ScriptProperty \[(\w+_\d+)\] (\w+): (.+)/.exec(line)
  if (property) {
    const controls = output.properties[property[1]] ?? []
    if (controls.length >= 64 || Object.keys(output.properties).length >= 100) return
    try {
      const control = scriptControl(property[2], property[3])
      if (!control || controls.some(({ name }) => name === control.name)) return
      output.properties[property[1]] = [...controls, control]
    } catch {
      // Not JSON, so there is nothing to show a control for
    }
    return
  }
  const error =
    /ScriptEngine \[([^\]]+)\]: (.+)|Script module '([^']+)' evaluation rejected: (.+)/.exec(line)
  if (!error || Object.keys(output.errors).length >= 50) return
  const key = error[1] ?? error[3]
  if (/_[0-9]+$/.test(key)) output.errors[key] = (error[2] ?? error[4]).slice(0, 1000)
}

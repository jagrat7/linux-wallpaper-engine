import {
  MAKER_BLEND_MODES,
  type MakerCondition,
  type MakerEffectDefinition,
  type MakerEffectProperty,
  type MakerPaint,
} from '@wallpaperx/contracts/maker'

// Reads what an effect's own files say about it: its passes, and the settings its shaders declare
// in the comments beside their uniforms (`// {"material":"speed",...}`) and `// [COMBO]` lines. The
// shipped catalog (scripts/maker-catalog.ts) and a project's own effects both come through here.

/** The text of a project file an effect names, such as `shaders/effects/blur.frag`, or null. */
export type EffectReader = (path: string) => string | null

/** Wallpaper Engine's name for a `ui_…` key, from its install's locale file. */
export type EffectLocale = Readonly<Record<string, string>>

interface EffectFile {
  name?: string
  description?: string
  group?: string
  dependencies?: string[]
  passes: Array<{ material?: string; command?: string }>
}

interface MaterialPass {
  shader: string
  textures?: Array<string | null>
  combos?: Record<string, number>
  constantshadervalues?: Record<string, number | string>
}

interface Metadata {
  material?: string
  label?: string
  type?: string
  default?: number | string
  range?: [number, number]
  int?: boolean
  hidden?: boolean
  combo?: string
  options?: Record<string, number>
  require?: Record<string, number>
  /** One of what it requires is enough. */
  requireany?: boolean
  /** What the editor's brush paints in the slot: `opacitymask`, `flowmask`, `rgbmask` or `depth`. */
  mode?: string
  /** How the compiler stores a picture for the slot: `normalmap`, `r8`, `rg88`. */
  format?: string
}

/** A `// [COMBO]` line or an annotated uniform, and the `#if` branches it is in. */
interface Annotation {
  file: string
  branches: string[]
  metadata: Metadata
  directive?: string
  uniform?: { type: string; name: string }
}

const COMBO = /^\s*\/\/\s*\[(COMBO|COMBO_OFF|OFF_COMBO)\]\s*(\{.*\})\s*$/
const UNIFORM = /\buniform\s+(\w+)\s+(\w+)(?:\s*\[[^\]]+\])?\s*;\s*\/\/\s*(\{.*\})\s*$/
const INCLUDE = /^\s*#\s*include\s+"([^"]+)"/
const CONDITION = /^\s*#\s*(ifdef|ifndef|if|elif|else|endif)\b\s*([^/]*)/
const SLOT = /^g_Texture(\d+)$/

/** The engine's own files, and shared ones, can carry trailing commas, which its parser takes. */
export const parseLoose = (text: string) =>
  JSON.parse(text.replace(/^\uFEFF/, '').replace(/,(\s*[}\]])/g, '$1'))

const prettify = (key: string) => {
  const words = key
    .replace(/^ui_editor_properties_/, '')
    .replaceAll('_', ' ')
    .toLowerCase()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

const isNumber = (value: unknown): value is number => Number.isFinite(value)
const isText = (value: unknown): value is string => typeof value === 'string'
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const numbersIn = (value: unknown) =>
  isRecord(value)
    ? Object.fromEntries(
        Object.entries(value).filter((entry): entry is [string, number] => isNumber(entry[1])),
      )
    : undefined

/** An annotation with only the fields that are what they should be, or null when it is not one. */
function readMetadata(json: string): Metadata | null {
  let found: unknown
  try {
    found = parseLoose(json)
  } catch {
    return null
  }
  if (!isRecord(found)) return null
  const { default: initial, range } = found
  const texts = Object.fromEntries(
    ['material', 'label', 'type', 'combo', 'mode', 'format'].flatMap((key) =>
      isText(found[key]) ? [[key, found[key]]] : [],
    ),
  )
  return {
    ...texts,
    ...((isNumber(initial) || isText(initial)) && { default: initial }),
    ...(Array.isArray(range) &&
      isNumber(range[0]) &&
      isNumber(range[1]) &&
      range[1] > range[0] && { range: [range[0], range[1]] }),
    int: found.int === true,
    hidden: found.hidden === true,
    requireany: found.requireany === true,
    options: numbersIn(found.options),
    require: numbersIn(found.require),
  }
}

/** Every annotation of a shader file and the files it includes, in the order they are read. */
function* annotations(
  read: EffectReader,
  file: string,
  outer: string[] = [],
  seen: string[] = [],
): Generator<Annotation> {
  const source = seen.includes(file) ? null : read(file)
  if (source === null) return
  const branches: string[][] = []
  for (const line of source.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const directive = CONDITION.exec(line)
    if (directive) {
      const [, command, test] = directive
      if (command.startsWith('if')) branches.push([`#${command} ${test.trim()}`])
      else if (command === 'endif') branches.pop()
      else branches.at(-1)?.push(`#${command} ${test.trim()}`.trimEnd())
    }
    const active = [...outer, ...branches.map((branch) => branch.join(' → '))]
    const include = INCLUDE.exec(line)
    if (include) yield* annotations(read, `shaders/${include[1]}`, active, [...seen, file])
    const combo = COMBO.exec(line)
    const uniform = combo || /^\s*\/\//.test(line) ? null : UNIFORM.exec(line)
    if (!combo && !uniform) continue
    // The engine skips one it cannot read, and so is half-typed while a shader is edited
    const metadata = readMetadata((combo?.[2] ?? uniform?.[3])!)
    if (!metadata) continue
    yield {
      file,
      branches: active,
      metadata,
      ...(combo ? { directive: combo[1] } : { uniform: { type: uniform![1], name: uniform![2] } }),
    }
  }
}

// "#if PERSPECTIVE == 0", "#if NUMBLENDTEXTURES >= 2", "#if PERSPECTIVE == 0 → #else", "#if MASK"
const BRANCH_PATTERN = /^#if (\w+)(?: (==|>=) (\d+))?( → #else)?$/
// "#if LIGHTING || REFLECTION" and "#if REFLECTION && NORMALMAP"
const JOINED_PATTERN = /^#if (\w+(?: (\|\||&&) \w+)(?: \2 \w+)*)$/

/**
 * The #if branches every use of a uniform sits in. A uniform can be declared at the top of a
 * shader and read only inside `#if SPECULAR == 1`; the editor then shows and saves it only while
 * that branch is compiled in.
 */
function usageBranches(read: EffectReader, { file, uniform }: Annotation): string[] {
  if (!uniform) return []
  const uses = new RegExp(`\\b${uniform.name}\\b`)
  const stack: string[] = []
  let shared: string[] | null = null
  for (const line of (read(file) ?? '').split('\n')) {
    const directive = /^\s*#\s*(if|ifdef|ifndef|elif|else|endif)\b\s*(.*?)\s*$/.exec(line)
    if (directive) {
      const [, kind, expression] = directive
      if (kind === 'endif') stack.pop()
      else if (kind === 'else') stack.push(`${stack.pop()} → #else`)
      else if (kind === 'elif') stack.push(`${stack.pop()} → #elif`)
      else stack.push(`#${kind} ${expression}`)
      continue
    }
    if (/^\s*uniform\b/.test(line) || !uses.test(line)) continue
    const current: string[] = [...stack]
    shared = shared ? shared.filter((branch) => current.includes(branch)) : current
  }
  return shared ?? []
}

function conditionsFor(
  branches: Iterable<string>,
  { require = {}, requireany }: Pick<Metadata, 'require' | 'requireany'>,
): MakerCondition[] {
  const result: MakerCondition[] = []
  for (const branch of branches) {
    const joined = JOINED_PATTERN.exec(branch)
    if (joined) {
      const on = joined[1].split(/\W+/).map((key) => ({ key, value: 0, negate: true }))
      if (joined[2] === '&&') result.push(...on)
      else result.push({ ...on[0], or: on.slice(1) })
      continue
    }
    const match = BRANCH_PATTERN.exec(branch)
    // Not a condition we can evaluate: treat the property as live
    if (!match) continue
    const [, key, op, value, isElse] = match
    // `#if X` holds for any non-zero X, so it reads as "not 0"
    const negate = value === undefined ? !isElse : Boolean(isElse)
    const atLeast = op === '>='
    result.push({
      key,
      value: Number(value ?? 0),
      ...(negate && { negate }),
      ...(atLeast && { atLeast }),
    })
  }
  const [first, ...rest] = Object.entries(require).map(([key, value]) => ({ key, value }))
  if (first) result.push(...(requireany ? [{ ...first, or: rest }] : [first, ...rest]))
  return result
}

const stepFor = (min: number, max: number) => (max - min > 20 ? 0.1 : 0.01)

// The control-specific part of a property: Omit applied to each member of the union
type ControlShape = MakerEffectProperty extends infer Property
  ? Property extends unknown
    ? Omit<Property, 'key' | 'label' | 'target' | 'passes' | 'when'>
    : never
  : never

/** A default that should be a number, which is 0 in the engine when it is not. */
const numeric = (value: unknown) => {
  const number = Number(value ?? 0)
  return Number.isFinite(number) ? number : 0
}

const VECTORS: Partial<Record<string, number>> = { vec2: 2, vec3: 3, vec4: 4 }

function control(
  { directive, uniform, metadata }: Annotation,
  value: number | string | undefined,
  locale: EffectLocale,
): ControlShape | null {
  if (directive) {
    // Commented-out combos (COMBO_OFF, OFF_COMBO) are not offered by the editor
    if (directive !== 'COMBO') return null
    const fallback = numeric(value)
    if (metadata.type === 'imageblending') {
      return {
        control: 'combo',
        default: fallback,
        options: MAKER_BLEND_MODES.map((label, mode) => ({ label, value: mode })),
      }
    }
    if (metadata.type === 'audioprocessingoptions') {
      return {
        control: 'combo',
        default: fallback,
        options: ['Off', 'Left', 'Right', 'Both'].map((label, mode) => ({ label, value: mode })),
      }
    }
    const options = Object.entries(metadata.options ?? {})
    if (options.length > 0) {
      return {
        control: 'combo',
        default: fallback,
        options: options.map(([label, option]) => ({
          label: locale[label] ?? label,
          value: Number(option),
        })),
      }
    }
    return { control: 'bool', default: fallback !== 0 }
  }
  const type = metadata.type ?? (metadata.int ? 'integer' : uniform!.type)
  if (type === 'color') return { control: 'color', default: String(value ?? '1 1 1') }
  const size = VECTORS[type]
  if (size) {
    const zero = Array(size).fill(0).join(' ')
    return { control: 'vector', default: String(value ?? zero), size }
  }
  if (type === 'float' || type === 'int' || type === 'integer') {
    const fallback = numeric(value)
    if (!metadata.range) return { control: 'number', default: fallback }
    const [min, max] = metadata.range
    return {
      control: 'slider',
      default: fallback,
      min,
      max,
      step: type === 'float' ? stepFor(min, max) : 1,
    }
  }
  return null
}

const holds = (
  fixed: Map<string, number>,
  { key, value, negate, atLeast, or = [] }: MakerCondition,
): boolean => {
  const current = fixed.get(key) ?? 0
  return (
    (atLeast ? current >= value : current === value) !== Boolean(negate) ||
    or.some((other) => holds(fixed, other))
  )
}

const PAINTS: Partial<Record<string, MakerPaint>> = {
  opacitymask: 'mask',
  depth: 'depth',
  flowmask: 'flow',
  rgbmask: 'color',
}

const isNormalMap = ({ format, mode }: Metadata) => format === 'normalmap' || mode === 'normal'

/** One of an effect's materials, with what its shaders declare. */
interface Pass {
  material: MaterialPass
  /** Combos and uniforms with a name of their own, which an effect instance can set. */
  settings: Array<Annotation & { id: string; value: number | string | undefined }>
  /** Samplers by slot. */
  textures: Map<number, Annotation[]>
}

function readPass(read: EffectReader, material: MaterialPass): Pass {
  const settings: Pass['settings'] = []
  const textures: Pass['textures'] = new Map()
  for (const extension of ['vert', 'frag', 'geom']) {
    for (const annotation of annotations(read, `shaders/${material.shader}.${extension}`)) {
      const { directive, uniform, metadata } = annotation
      if (uniform?.type.startsWith('sampler')) {
        const slot = SLOT.exec(uniform.name)
        if (!slot) continue
        const index = Number(slot[1])
        textures.set(index, [...(textures.get(index) ?? []), annotation])
        continue
      }
      const id = directive ? metadata.combo : metadata.material
      if (!id || metadata.hidden) continue
      const overrides = directive ? material.combos : material.constantshadervalues
      settings.push({ ...annotation, id, value: overrides?.[id] ?? metadata.default })
    }
  }
  return { material, settings, textures }
}

// A slot the shader names takes a picked picture, which can switch on a combo
function pickable(annotated: Annotation[]) {
  const annotation = annotated.find(({ metadata }) => !metadata.hidden && metadata.label)
  if (!annotation) return undefined
  const combo =
    annotation.metadata.combo ??
    annotated.flatMap(({ metadata }) => metadata.combo ?? []).toSorted()[0]
  return { annotation, combo }
}

function properties(
  read: EffectReader,
  passes: Pass[],
  locale: EffectLocale,
): MakerEffectProperty[] {
  const label = (raw: string | undefined, fallback: string) => {
    const known = raw === undefined ? undefined : (locale[raw] ?? raw)
    return known?.startsWith('ui_editor_') ? prettify(known) : (known ?? prettify(fallback))
  }
  const byKey = new Map<string, MakerEffectProperty>()
  const declared = passes.flatMap(({ settings }) => settings)
  // Combos the page has a control for (including masks switched on by picking a picture).
  // Any other combo stays at its material/shader default
  const offered = new Set([
    ...declared
      .filter((setting) => setting.directive && control(setting, setting.value, locale))
      .map(({ id }) => id),
    ...passes.flatMap(({ textures }) =>
      [...textures.values()].flatMap((slot) => pickable(slot)?.combo ?? []),
    ),
  ])
  // Whether it can change here, by any of the combos it names
  const open = ({ key, or = [] }: MakerCondition) =>
    offered.has(key) || or.some((other) => offered.has(other.key))
  const fixedCombos = declared
    .filter(({ directive, id }) => directive && !offered.has(id))
    .map(({ id, value }) => [id, Number(value)] as const)
  const fixedByPass = passes.map(
    ({ material }) => new Map([...fixedCombos, ...Object.entries(material.combos ?? {})]),
  )

  passes.forEach(({ settings }, passIndex) => {
    const fixed = fixedByPass[passIndex]
    for (const setting of settings) {
      const { id, directive, metadata, branches, value } = setting
      const all = conditionsFor(new Set([...branches, ...usageBranches(read, setting)]), metadata)
      // A branch a fixed combo never selects: this declaration is dead
      if (all.some((condition) => !open(condition) && !holds(fixed, condition))) continue
      const when = all.filter(open)
      const shape = control(setting, value, locale)
      if (!shape) continue

      const existing = byKey.get(id)
      if (existing) {
        const { when: known, ...rest } = existing
        // A later declaration with a range upgrades a bare number input to a slider
        const upgrade = existing.control === 'number' && shape.control === 'slider' ? shape : {}
        byKey.set(id, {
          ...rest,
          ...upgrade,
          passes: [...new Set([...existing.passes, passIndex])],
          // The vertex and fragment stage can declare one key under different branches;
          // it is then live in both, so the condition goes
          ...(known && JSON.stringify(known) === JSON.stringify(when) && { when: known }),
        } as MakerEffectProperty)
        continue
      }
      byKey.set(id, {
        key: id,
        label: label(directive ? metadata.material : metadata.label, id),
        target: directive ? 'combo' : 'value',
        passes: [passIndex],
        ...(when.length > 0 ? { when } : {}),
        ...shape,
      })
    }
  })

  const labelCounts = new Map<string, number>()
  passes.forEach(({ textures }, passIndex) => {
    const fixed = fixedByPass[passIndex]
    for (const [slot, annotated] of [...textures].toSorted(([a], [b]) => a - b)) {
      const picked = pickable(annotated)
      if (!picked) continue
      const { annotation, combo } = picked
      const all = conditionsFor(annotation.branches, annotation.metadata)
      if (all.some((condition) => !open(condition) && !holds(fixed, condition))) continue
      const key = `texture_${slot}`
      const existing = byKey.get(key)
      if (existing) {
        byKey.set(key, {
          ...existing,
          passes: [...new Set([...existing.passes, passIndex])],
        })
        continue
      }
      const when = all.filter(open)
      const name = label(annotation.metadata.label, key)
      const paint = PAINTS[annotation.metadata.mode ?? '']
      const seen = (labelCounts.get(name) ?? 0) + 1
      labelCounts.set(name, seen)
      byKey.set(key, {
        key,
        label: seen > 1 ? `${name} ${seen}` : name,
        target: 'texture',
        passes: [passIndex],
        ...(when.length > 0 ? { when } : {}),
        control: 'texture',
        default: '',
        slot,
        ...(combo ? { combo } : {}),
        ...(paint ? { paint } : {}),
        ...(isNormalMap(annotation.metadata) && !paint ? { normal: true } : {}),
      })
    }
  })
  return [...byKey.values()]
}

/** What a shader's annotations offer, for a material that sets nothing itself. */
export const readShader = (shader: string, read: EffectReader, locale: EffectLocale = {}) =>
  properties(read, [readPass(read, { shader })], locale)

/**
 * An effect from its `effects/<id>/effect.json` and the materials and shaders that names. Throws
 * an error to show when a file it needs is missing or cannot be read.
 */
export function readEffect(
  id: string,
  read: EffectReader,
  locale: EffectLocale = {},
): Omit<MakerEffectDefinition, 'files' | 'support'> & { dependencies: string[] } {
  const json = <A>(file: string): A => {
    const source = read(file)
    if (source === null) throw new Error(`${file} is missing`)
    try {
      return parseLoose(source)
    } catch (error) {
      throw new Error(`${file} is not valid JSON`, { cause: error })
    }
  }
  const effect = json<EffectFile>(`effects/${id}/effect.json`)
  if (!Array.isArray(effect.passes)) throw new Error(`effects/${id}/effect.json has no passes`)
  // Override blocks line up with material passes only; command passes (copy, swap) have none
  const materials = effect.passes.flatMap(({ material }) => {
    if (!material) return []
    const passes = json<{ passes?: MaterialPass[] }>(material).passes ?? []
    if (typeof passes[0]?.shader !== 'string') throw new Error(`${material} names no shader`)
    return [passes.map((pass) => readPass(read, pass))]
  })
  const words = (raw: string | undefined) => (raw === undefined ? undefined : (locale[raw] ?? raw))
  return {
    id,
    name: words(effect.name) ?? prettify(id.split('/').at(-1)!),
    description: words(effect.description) ?? '',
    group: effect.group ?? 'other',
    // The texture slots its material fills, which an instance repeats
    passes: materials.map(([{ material }]) =>
      material.textures?.some((texture) => texture !== null)
        ? { textures: material.textures.map((texture) => (isText(texture) ? texture : null)) }
        : {},
    ),
    properties: properties(
      read,
      // Several passes in one material share an override block, so they count as one
      materials.map(([first, ...rest]) => ({
        material: first.material,
        settings: [first, ...rest].flatMap(({ settings }) => settings),
        textures: new Map([first, ...rest].flatMap(({ textures }) => [...textures])),
      })),
      locale,
    ),
    dependencies: effect.dependencies ?? [],
  }
}

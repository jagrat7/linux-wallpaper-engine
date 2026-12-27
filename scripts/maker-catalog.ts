// Writes the effect and particle catalog the Create page offers, trimmed from the reverse
// engineering survey (docs/re/data/effects-catalog.json) and the particle presets of a local
// Wallpaper Engine install. Run it after the survey or the install changes:
//
//   bun scripts/maker-catalog.ts [--assets <wallpaper_engine/assets>]
//
// `support` per effect comes from scripts/maker-support.json, which dev/maker/sweep.ts writes
// after rendering every effect once with linux-wallpaperengine.

import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { extname, join } from 'node:path'
import {
  MAKER_BLEND_MODES,
  type MakerCondition,
  type MakerEffectDefinition,
  type MakerEffectProperty,
  type MakerEffectSupport,
  type MakerPaint,
  type MakerParticlePreset,
} from '@wallpaperx/contracts/maker'

const root = join(import.meta.dirname, '..')
const SURVEY = 'docs/re/data/effects-catalog.json'
const SUPPORT = 'scripts/maker-support.json'
const OUT = 'packages/contracts/src/maker-catalog.gen.ts'

const assetsFlag = process.argv.indexOf('--assets')
const assets =
  assetsFlag > 0
    ? process.argv[assetsFlag + 1]
    : join(homedir(), '.local/share/Steam/steamapps/common/wallpaper_engine/assets')
if (!existsSync(assets)) throw new Error(`No Wallpaper Engine assets at ${assets}`)

const locale: Record<string, string> = JSON.parse(
  readFileSync(join(assets, '../locale/ui_en-us.json'), 'utf8'),
)

// Particle preset files this prototype knows how to carry over
const RUNTIME_EXTENSIONS = new Set(['.json', '.vert', '.frag', '.h', '.tex'])
// Internal, or unusable without input this prototype has no editor for
const SKIPPED_EFFECTS = new Set(['_empty', 'fluidsimulation'])

interface SurveyProperty {
  id: string
  type: string
  default: number | string
  label: string | null
  directive?: string
  /** Shader file the declaration is in, relative to the assets directory. */
  source: string
  uniform?: string
  preprocessor_branches: string[]
  options?: Array<{ label: string; value: number }>
  metadata: { range?: [number, number]; require?: Record<string, number>; material?: string }
}

interface SurveyTextureAnnotation {
  preprocessor_branches: string[]
  label: string | null
  metadata: {
    hidden?: boolean
    label?: string
    combo?: string
    /** What the editor's brush paints in the slot: `opacitymask`, `flowmask`, `rgbmask` or `depth`. */
    mode?: string
    require?: Record<string, number>
  }
}

interface SurveyTexture {
  index: number
  enabling_combos?: string[]
  annotations?: SurveyTextureAnnotation[]
}

interface SurveyEffect {
  id: string
  name: string | null
  description: string | null
  group: string
  dependencies: string[]
  passes: Array<{
    material: string
    material_passes: Array<{ properties: SurveyProperty[]; textures?: SurveyTexture[] }>
  }>
}

const prettify = (key: string) => {
  const words = key
    .replace(/^ui_editor_properties_/, '')
    .replaceAll('_', ' ')
    .toLowerCase()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

// "#if PERSPECTIVE == 0", "#if NUMBLENDTEXTURES >= 2", "#if PERSPECTIVE == 0 → #else", "#if MASK"
const BRANCH_PATTERN = /^#if (\w+)(?: (==|>=) (\d+))?( → #else)?$/

/**
 * The #if branches every use of a uniform sits in, in the survey's notation. A uniform can be
 * declared at the top of a shader and read only inside `#if SPECULAR == 1`; the editor then
 * shows and saves it only while that branch is compiled in.
 */
function usageBranches(property: SurveyProperty): string[] {
  if (!property.uniform) return []
  const uses = new RegExp(`\\b${property.uniform}\\b`)
  const stack: string[] = []
  let shared: string[] | null = null
  for (const line of readFileSync(join(assets, property.source), 'utf8').split('\n')) {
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
  require?: Record<string, number>,
): MakerCondition[] {
  const result: MakerCondition[] = []
  for (const branch of branches) {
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
  for (const [key, value] of Object.entries(require ?? {})) {
    result.push({ key, value })
  }
  return result
}

const conditions = (property: SurveyProperty): MakerCondition[] =>
  conditionsFor(
    new Set([...property.preprocessor_branches, ...usageBranches(property)]),
    property.metadata.require,
  )

const stepFor = (min: number, max: number) => (max - min > 20 ? 0.1 : 0.01)

// The control-specific part of a property: Omit applied to each member of the union
type ControlShape = MakerEffectProperty extends infer Property
  ? Property extends unknown
    ? Omit<Property, 'key' | 'label' | 'target' | 'passes' | 'when'>
    : never
  : never

function control(property: SurveyProperty): ControlShape | null {
  const { type, metadata } = property
  if (property.directive) {
    // Commented-out combos (COMBO_OFF, OFF_COMBO) are not offered by the editor
    if (property.directive !== 'COMBO') return null
    const fallback = Number(property.default)
    if (type === 'imageblending') {
      return {
        control: 'combo',
        default: fallback,
        options: MAKER_BLEND_MODES.map((label, value) => ({ label, value })),
      }
    }
    if (type === 'audioprocessingoptions') {
      return {
        control: 'combo',
        default: fallback,
        options: ['Off', 'Left', 'Right', 'Both'].map((label, value) => ({ label, value })),
      }
    }
    if (property.options?.length) {
      return { control: 'combo', default: fallback, options: property.options }
    }
    return { control: 'bool', default: fallback !== 0 }
  }
  if (type === 'color') return { control: 'color', default: String(property.default) }
  if (type === 'vec2' || type === 'vec4') {
    return { control: 'vector', default: String(property.default), size: type === 'vec2' ? 2 : 4 }
  }
  if (type === 'number' || type === 'integer') {
    const fallback = Number(property.default)
    if (!metadata.range) return { control: 'number', default: fallback }
    const [min, max] = metadata.range
    return {
      control: 'slider',
      default: fallback,
      min,
      max,
      step: type === 'integer' ? 1 : stepFor(min, max),
    }
  }
  return null
}

const formatLabel = (raw: string | null | undefined, fallback: string) =>
  raw?.startsWith('ui_editor_') ? prettify(raw) : (raw ?? prettify(fallback))

interface MaterialFile {
  passes?: Array<{ textures?: Array<string | null>; combos?: Record<string, number> }>
}

function materialPassData(effect: SurveyEffect, materialPath: string) {
  // A pass can also use a material from the shared assets rather than the effect's own
  const own = join(assets, 'effects', effect.id, materialPath)
  const material: MaterialFile = parseLoose(
    readFileSync(existsSync(own) ? own : join(assets, materialPath), 'utf8'),
  )
  return material.passes?.[0]
}

const holds = (fixed: Map<string, number>, { key, value, negate, atLeast }: MakerCondition) => {
  const current = fixed.get(key) ?? 0
  return (atLeast ? current >= value : current === value) !== Boolean(negate)
}

const PAINTS: Partial<Record<string, MakerPaint>> = {
  opacitymask: 'mask',
  depth: 'depth',
  flowmask: 'flow',
  rgbmask: 'color',
}

// A slot the shader names takes a picked picture, which can switch on a combo
function pickableTexture(texture: SurveyTexture) {
  const annotation = texture.annotations?.find(
    (entry) => !entry.metadata.hidden && (entry.label || entry.metadata.label),
  )
  if (!annotation) return undefined
  return { annotation, combo: annotation.metadata.combo ?? texture.enabling_combos?.[0] }
}

function properties(effect: SurveyEffect): MakerEffectProperty[] {
  const byKey = new Map<string, MakerEffectProperty>()
  // Override blocks line up with material passes only; command passes (copy, swap) have none
  const materialPasses = effect.passes.filter((pass) => pass.material_passes.length > 0)
  const declared = materialPasses.flatMap((pass) =>
    pass.material_passes.flatMap((material) => material.properties),
  )
  const textures = (pass: SurveyEffect['passes'][number]) =>
    pass.material_passes.flatMap((material) => material.textures ?? [])
  // Combos the page has a control for (including masks switched on by picking a picture).
  // Any other combo stays at its material/shader default
  const offered = new Set([
    ...declared.filter((property) => property.directive && control(property)).map(({ id }) => id),
    ...materialPasses.flatMap((pass) =>
      textures(pass).flatMap((texture) => pickableTexture(texture)?.combo ?? []),
    ),
  ])
  const fixedCombos = declared
    .filter((property) => property.directive && !offered.has(property.id))
    .map((property) => [property.id, Number(property.default)] as const)
  const fixedByPass = materialPasses.map(
    (pass) =>
      new Map([
        ...fixedCombos,
        ...Object.entries(materialPassData(effect, pass.material)?.combos ?? {}),
      ]),
  )

  materialPasses.forEach((pass, passIndex) => {
    const fixed = fixedByPass[passIndex]
    for (const property of pass.material_passes.flatMap((material) => material.properties)) {
      const all = conditions(property)
      // A branch a fixed combo never selects: this declaration is dead
      if (all.some((condition) => !offered.has(condition.key) && !holds(fixed, condition))) continue
      const when = all.filter((condition) => offered.has(condition.key))
      const shape = control(property)
      if (!shape) continue

      const existing = byKey.get(property.id)
      if (existing) {
        if (!existing.passes.includes(passIndex)) existing.passes.push(passIndex)
        // The vertex and fragment stage can declare one key under different branches;
        // it is then live in both, so the condition goes
        if (JSON.stringify(existing.when ?? []) !== JSON.stringify(when)) {
          delete existing.when
        }
        // A later declaration with a range upgrades a bare number input to a slider
        if (existing.control === 'number' && shape.control === 'slider') {
          Object.assign(existing, shape)
        }
        continue
      }
      byKey.set(property.id, {
        key: property.id,
        label: formatLabel(property.label, property.id),
        target: property.directive ? 'combo' : 'value',
        passes: [passIndex],
        ...(when.length > 0 ? { when } : {}),
        ...shape,
      })
    }
  })

  const labelCounts = new Map<string, number>()
  materialPasses.forEach((pass, passIndex) => {
    const fixed = fixedByPass[passIndex]
    for (const texture of textures(pass)) {
      const pickable = pickableTexture(texture)
      if (!pickable) continue
      const { annotation, combo } = pickable
      const all = conditionsFor(annotation.preprocessor_branches, annotation.metadata.require)
      if (all.some((condition) => !offered.has(condition.key) && !holds(fixed, condition))) continue
      const key = `texture_${texture.index}`
      const existing = byKey.get(key)
      if (existing) {
        if (!existing.passes.includes(passIndex)) existing.passes.push(passIndex)
        continue
      }
      const when = all.filter((condition) => offered.has(condition.key))
      const label = formatLabel(annotation.label ?? annotation.metadata.label, key)
      const paint = PAINTS[annotation.metadata.mode ?? '']
      const seen = (labelCounts.get(label) ?? 0) + 1
      labelCounts.set(label, seen)
      byKey.set(key, {
        key,
        label: seen > 1 ? `${label} ${seen}` : label,
        target: 'texture',
        passes: [passIndex],
        ...(when.length > 0 ? { when } : {}),
        control: 'texture',
        default: '',
        slot: texture.index,
        ...(combo ? { combo } : {}),
        ...(paint ? { paint } : {}),
      })
    }
  })
  return [...byKey.values()]
}

/**
 * What the editor copies into a project when the effect is added (docs/re/live-editor.md):
 * the definition, every dependency as is, and the compiled .tex of each texture source, which
 * the template keeps in its preview project.
 */
function effectFiles(effect: SurveyEffect): MakerEffectDefinition['files'] {
  const base = `effects/${effect.id}`
  const files = [{ from: `${base}/effect.json`, to: `${base}/effect.json` }]
  for (const dependency of effect.dependencies) {
    files.push({ from: `${base}/${dependency}`, to: dependency })
    if (extname(dependency) !== '.png') continue
    const compiled = dependency.replace(/\.png$/, '.tex')
    const from = `${base}/preview/${compiled}`
    if (existsSync(join(assets, from))) files.push({ from, to: compiled })
  }
  for (const file of files) {
    if (!existsSync(join(assets, file.from))) throw new Error(`Missing ${file.from}`)
  }
  return files
}

/** Per material pass, the texture slots its material fills; an instance repeats them. */
function effectPasses(effect: SurveyEffect): MakerEffectDefinition['passes'] {
  return effect.passes
    .filter((pass) => pass.material_passes.length > 0)
    .map((pass) => {
      const textures = materialPassData(effect, pass.material)?.textures
      return textures?.some((texture) => texture !== null) ? { textures } : {}
    })
}

// Some shipped JSON carries trailing commas, which the engine's parser accepts
const parseLoose = (text: string) => JSON.parse(text.replace(/,(\s*[}\]])/g, '$1'))

interface PresetVariant {
  objects?: Array<Record<string, unknown>>
  dependencies?: string[]
}

/**
 * Saved projects name a preset by its id, which came from its place in the list. Wallpaper Engine
 * 2.9 moved these, so they keep the id they had.
 */
const KEPT_IDS: Record<string, string> = {
  'particles/presets/lightning1.json': 'lightning-0',
  'particles/presets/lightning2.json': 'lightning-1',
  'particles/presets/thunderbolt.json': 'lightning-4',
}

/** Particle presets whose variant is a single particle system and nothing else. */
function particlePresets(): Array<Omit<MakerParticlePreset, 'support'>> {
  const presets: Array<Omit<MakerParticlePreset, 'support'>> = []
  for (const directory of readdirSync(join(assets, 'presets')).toSorted()) {
    const file = join(assets, 'presets', directory, 'preset.json')
    if (!existsSync(file)) continue
    const preset = parseLoose(readFileSync(file, 'utf8'))
    if (typeof preset.name !== 'string') continue
    const title = locale[preset.name] ?? prettify(directory)
    const labels: Array<{ label: string; value: number }> = preset.options?.droplistOptions ?? []
    const variants: PresetVariant[] = preset.variants ?? []
    variants.forEach((variant, index) => {
      const [object, ...rest] = variant.objects ?? []
      if (!object || rest.length > 0 || typeof object.particle !== 'string') return
      if (object.effects || object.image) return
      const dependencies = variant.dependencies ?? []
      if (!dependencies.includes(object.particle)) return
      if (dependencies.some((dependency) => !RUNTIME_EXTENSIONS.has(extname(dependency)))) return
      const files = [
        // The editor also keeps the preset's own description in the project
        { from: `presets/${directory}/preset.json`, to: `presets/${directory}/preset.json` },
        ...dependencies.map((dependency) => ({
          from: `presets/${directory}/${dependency}`,
          to: dependency,
        })),
      ]
      if (files.some((entry) => !existsSync(join(assets, entry.from)))) return
      const definition = parseLoose(
        readFileSync(join(assets, 'presets', directory, object.particle), 'utf8'),
      )
      // The list is in the order the editor shows, and each entry names its variant
      const variantLabel = labels.find(({ value }) => value === index)?.label
      const suffix = variantLabel ? (locale[variantLabel] ?? variantLabel) : ''
      presets.push({
        id: KEPT_IDS[object.particle] ?? `${directory}-${index}`,
        label: suffix && suffix !== title ? `${title}: ${suffix}` : title,
        name: typeof object.name === 'string' ? object.name : title,
        particle: object.particle,
        ...((definition.flags & 4) !== 0 && { perspective: true }),
        files,
      })
    })
  }
  return presets
}

/** The pictures shipped for particles, as a material names them. */
const particleTextures = readdirSync(join(assets, 'materials/particle'), { recursive: true })
  .map(String)
  .filter((file) => extname(file) === '.tex')
  .map((file) => `particle/${file.replace(/\.tex$/, '')}`)
  .toSorted()

const survey: { effects: SurveyEffect[] } = JSON.parse(readFileSync(join(root, SURVEY), 'utf8'))
const support: {
  effects: Record<string, MakerEffectSupport>
  particles: Record<string, MakerEffectSupport>
} = existsSync(join(root, SUPPORT))
  ? JSON.parse(readFileSync(join(root, SUPPORT), 'utf8'))
  : { effects: {}, particles: {} }

const effects: MakerEffectDefinition[] = survey.effects
  .filter((effect) => !SKIPPED_EFFECTS.has(effect.id))
  .map((effect) => ({
    id: effect.id,
    name: effect.name ?? prettify(effect.id),
    description: effect.description ?? '',
    group: effect.group,
    passes: effectPasses(effect),
    files: effectFiles(effect),
    properties: properties(effect),
    support: support.effects[effect.id] ?? 'neutral',
  }))

const particles = particlePresets().map((preset) => ({
  ...preset,
  support: support.particles[preset.id] ?? 'neutral',
}))
// One entry per line keeps the file small and its diffs readable
const lines = (entries: unknown[]) =>
  entries.map((entry) => `    ${JSON.stringify(entry)},`).join('\n')
writeFileSync(
  join(root, OUT),
  `// Generated by scripts/maker-catalog.ts; do not edit.
import type { MakerEffectDefinition, MakerParticlePreset } from './maker'

export const MAKER_CATALOG: {
  effects: MakerEffectDefinition[]
  particles: MakerParticlePreset[]
  particleTextures: string[]
} = {
  effects: [
${lines(effects)}
  ],
  particles: [
${lines(particles)}
  ],
  particleTextures: [
${lines(particleTextures)}
  ],
}
`,
)
console.log(`Wrote ${OUT}: ${effects.length} effects, ${particles.length} particle presets`)

// Writes the effect and particle catalog the Create page offers, read from the effects and particle
// presets of a local Wallpaper Engine install. Run it after the install changes:
//
//   bun scripts/maker-catalog.ts [--assets <wallpaper_engine/assets>]
//
// `support` per effect comes from scripts/maker-support.json, which dev/maker/sweep.ts writes
// after rendering every effect once with linux-wallpaperengine.

import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { extname, join } from 'node:path'
import {
  MAKER_SURFACE_MAPS,
  type MakerEffectDefinition,
  type MakerEffectProperty,
  type MakerEffectSupport,
  type MakerParticlePreset,
} from '@wallpaperx/contracts/maker'
import {
  parseLoose,
  readEffect,
  readShader,
  type EffectReader,
} from '../src/main/utils/effect-source'

const root = join(import.meta.dirname, '..')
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

/** The words of the keys this catalog keeps without the install's translation, as `Snow particles`. */
const prettify = (key: string) => {
  const words = key.replaceAll('_', ' ').toLowerCase()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/**
 * What the editor copies into a project when the effect is added (docs/re/live-editor.md):
 * the definition, every dependency as is, and the compiled .tex of each texture source, which
 * the template keeps in its preview project.
 */
function effectFiles(id: string, dependencies: string[]): MakerEffectDefinition['files'] {
  const base = `effects/${id}`
  const files = [{ from: `${base}/effect.json`, to: `${base}/effect.json` }]
  for (const dependency of dependencies) {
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

/** A shipped effect's file: from the effect's own folder, or shared with the other effects. */
const shippedFile =
  (id: string): EffectReader =>
  (path) => {
    const file = [join(assets, 'effects', id, path), join(assets, path)].find((candidate) =>
      existsSync(candidate),
    )
    return file ? readFileSync(file, 'utf8') : null
  }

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

const support: {
  effects: Record<string, MakerEffectSupport>
  particles: Record<string, MakerEffectSupport>
} = existsSync(join(root, SUPPORT))
  ? JSON.parse(readFileSync(join(root, SUPPORT), 'utf8'))
  : { effects: {}, particles: {} }

const effects: MakerEffectDefinition[] = readdirSync(join(assets, 'effects'))
  .toSorted()
  .filter((id) => !SKIPPED_EFFECTS.has(id))
  .map((id) => {
    const { dependencies, ...effect } = readEffect(id, shippedFile(id), locale)
    return {
      ...effect,
      files: effectFiles(id, dependencies),
      support: support.effects[id] ?? 'neutral',
    }
  })

/**
 * The settings of the shader pictures are drawn with. Fog is left out, as Create has none of its
 * scene settings, and so is the picture itself. The surface map holds four maps, one a channel,
 * which Create takes as pictures of their own and puts together.
 */
function pictureMaterial(): MakerEffectProperty[] {
  const declared = readShader('genericimage4', shippedFile(''), locale)
  const mapped = (map: string, negate: boolean) => ({
    key: `${map.toUpperCase()}_MAP`,
    value: 0,
    ...(negate && { negate }),
  })
  const own = declared.flatMap((property): MakerEffectProperty[] => {
    const { key, when = [] } = property
    if (key === 'FOG' || key === 'texture_0') return []
    // A map takes the place of the one value, and only one makes anything glow
    if (key === 'metallic' || key === 'roughness')
      return [{ ...property, when: [...when, mapped(key, false)] }]
    if (key.startsWith('emissive')) return [{ ...property, when: [mapped('emissive', true)] }]
    return [property]
  })
  const lit = own.find(({ key }) => key === 'texture_1')?.when
  return own.concat(
    MAKER_SURFACE_MAPS.map((map) => ({
      key: `${map}_map`,
      label: locale[`ui_editor_properties_${map}_map`] ?? prettify(`${map}_map`),
      target: 'texture',
      passes: [0],
      when: lit,
      control: 'texture',
      default: '',
      slot: 2,
      combo: `${map.toUpperCase()}_MAP`,
      paint: 'mask',
    })),
  )
}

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
import type { MakerEffectDefinition, MakerEffectProperty, MakerParticlePreset } from './maker'

export const MAKER_CATALOG: {
  effects: MakerEffectDefinition[]
  particles: MakerParticlePreset[]
  picture: MakerEffectProperty[]
  particleTextures: string[]
} = {
  effects: [
${lines(effects)}
  ],
  particles: [
${lines(particles)}
  ],
  picture: [
${lines(pictureMaterial())}
  ],
  particleTextures: [
${lines(particleTextures)}
  ],
}
`,
)
console.log(`Wrote ${OUT}: ${effects.length} effects, ${particles.length} particle presets`)

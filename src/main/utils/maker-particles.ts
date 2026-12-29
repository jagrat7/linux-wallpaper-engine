import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import type { MakerLayer, MakerParticlePreset } from '@wallpaperx/contracts/maker'
import {
  PARTICLE_CHILD_FIELDS,
  PARTICLE_GROUPS,
  PARTICLE_MATERIAL_FIELDS,
  PARTICLE_MAX_DEPTH,
  PARTICLE_SYSTEM_FIELDS,
  type MakerParticleElement,
  type MakerParticleSheet,
  type MakerParticleSystem,
  type ParticleValue,
  type ParticleValues,
} from '@wallpaperx/contracts/maker-particles'
import { findElementType, withParticleDefaults } from '@wallpaperx/maker-particles'
import { readTexSize } from './tex'

// A layer's own particle system, to and from the files Wallpaper Engine keeps one in: a particle
// file and a material for the system and for each of its children.

type ParticleLayer = Extract<MakerLayer, { kind: 'particle' }>
type Json = Record<string, unknown>

const isRecord = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The particle file of a layer's own system. */
export const particleSystemFile = (layer: ParticleLayer) => `particles/wpx-${layer.id}.json`

/** A sprite sheet to describe beside a project's own picture; without one a stale description goes. */
export interface ParticleSheetFile {
  texture: string
  sheet?: MakerParticleSheet
}

const COMBOS = new Set(
  PARTICLE_MATERIAL_FIELDS.flatMap(({ key }) => (key === key.toUpperCase() ? [key] : [])),
)

function material({ texture, normal, values }: MakerParticleSystem['material']) {
  const combos: Json = {}
  const constants: Json = {}
  for (const [key, value] of Object.entries(values)) {
    if (key === 'blending') continue
    if (key === key.toUpperCase()) combos[key] = Number(value)
    else constants[key] = value
  }
  return {
    passes: [
      {
        blending: values.blending ?? 'additive',
        cullmode: 'nocull',
        depthtest: 'disabled',
        depthwrite: 'disabled',
        shader: 'genericparticle',
        textures: normal ? [texture, normal] : [texture],
        ...(Object.keys(combos).length > 0 && { combos }),
        ...(Object.keys(constants).length > 0 && { constantshadervalues: constants }),
      },
    ],
  }
}

/** The particle files and materials of a system and its children, and its pictures' sprite sheets. */
export function particleSystemFiles(layer: ParticleLayer & { system: MakerParticleSystem }) {
  const files: { path: string; content: unknown }[] = []
  const sheets: ParticleSheetFile[] = []

  const add = (system: MakerParticleSystem, stem: string) => {
    const { sheet, texture } = system.material
    if (!texture.includes('/')) sheets.push({ texture, sheet })
    files.push({ path: `materials/particle/${stem}.json`, content: material(system.material) })
    const elements = Object.fromEntries(
      PARTICLE_GROUPS.map((group) => [
        group,
        system[group].map(({ id, name, values }) => ({
          ...withParticleDefaults(values, findElementType(group, name)?.fields ?? []),
          id,
          name,
        })),
      ]),
    )
    files.push({
      path: `particles/${stem}.json`,
      content: {
        ...withParticleDefaults(system.values, PARTICLE_SYSTEM_FIELDS),
        ...elements,
        material: `materials/particle/${stem}.json`,
        controlpoint: Array.from({ length: 8 }, (_, id) => ({
          flags: 0,
          offset: '0 0 0',
          ...system.points[id],
          id,
        })),
        children: system.children.map(({ id, name, values, system: child }) => {
          add(child, `${stem}-${id}`)
          const { scale, ...rest } = withParticleDefaults(values, PARTICLE_CHILD_FIELDS)
          return {
            ...rest,
            id,
            name: `particles/${stem}-${id}.json`,
            // The renderer and Wallpaper Engine read the name as the file; this one is only ours
            wpxname: name,
            scale: Array(3)
              .fill(Number(scale ?? 1))
              .join(' '),
          }
        }),
      },
    })
  }
  add(layer.system, `wpx-${layer.id}`)
  return { files, sheets }
}

/** Writes how a picture is cut into frames in the settings beside it, which the renderer reads. */
export async function writeParticleSheet(dir: string, { texture, sheet }: ParticleSheetFile) {
  const base = path.join(dir, 'materials', texture)
  const text = await fs.readFile(`${base}.tex-json`, 'utf8').catch(() => null)
  const settings: unknown = text ? JSON.parse(text) : {}
  if (!isRecord(settings) || (!sheet && !settings.spritesheetsequences)) return
  const { spritesheetsequences: _old, ...rest } = settings
  let sequences: Json = {}
  if (sheet) {
    const { width, height } = readTexSize(await fs.readFile(`${base}.tex`))
    sequences = {
      spritesheetsequences: [
        {
          duration: 1,
          frames: sheet.frames,
          width: width / sheet.columns,
          height: height / sheet.rows,
        },
      ],
    }
  }
  await fs.writeFile(
    `${base}.tex-json`,
    `${JSON.stringify({ ...rest, ...sequences }, null, '\t')}\n`,
  )
}

// ── Reading a shipped preset ───────────────────────────────────────────────

// Some shipped files have trailing commas, which Wallpaper Engine's reader accepts
const parseLoose = (text: string): unknown => JSON.parse(text.replace(/,(\s*[}\]])/g, '$1'))

const fieldValue = (value: unknown): ParticleValue | undefined => {
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'string')
    return value
  if (Array.isArray(value) && value.every((entry) => typeof entry === 'string')) return value
  return undefined
}

const fieldValues = (from: Json, without: readonly string[] = []): ParticleValues =>
  Object.fromEntries(
    Object.entries(from).flatMap(([key, value]) => {
      const known = without.includes(key) ? undefined : fieldValue(value)
      return known === undefined ? [] : [[key, known]]
    }),
  )

const records = (value: unknown) => (Array.isArray(value) ? value.filter(isRecord) : [])

const textAt = (value: unknown, index: number) => {
  const entry = Array.isArray(value) ? value[index] : undefined
  return typeof entry === 'string' ? entry : undefined
}

/** Whether a texture is one of Wallpaper Engine's own, which every project can use by its name. */
const isShared = async (assetsDir: string, texture: string) =>
  fs.access(path.join(assetsDir, 'materials', `${texture}.tex`)).then(
    () => true,
    () => false,
  )

/** Reads a shipped preset's particle files as a system the editor can change. */
export async function readParticlePreset(
  assetsDir: string,
  preset: MakerParticlePreset,
): Promise<MakerParticleSystem> {
  const sources = new Map(preset.files.map(({ from, to }) => [to, from]))
  const read = async (file: string): Promise<Json> => {
    const source = path.join(assetsDir, sources.get(file) ?? file)
    const parsed = parseLoose(await fs.readFile(source, 'utf8'))
    if (!isRecord(parsed)) throw new Error(`${file} is not a particle file`)
    return parsed
  }

  const readSystem = async (file: string, depth: number): Promise<MakerParticleSystem> => {
    const definition = await read(file)
    const [pass] = records(
      typeof definition.material === 'string' ? (await read(definition.material)).passes : [],
    )
    const texture = textAt(pass?.textures, 0) ?? 'particle/halo'
    if (!(await isShared(assetsDir, texture)))
      throw new Error(`The preset’s picture ${texture} is not one projects can use`)

    // Element ids only have to differ within their system, and shipped files repeat or lack some
    let nextId = 1
    const elements = (value: unknown): MakerParticleElement[] =>
      records(value).flatMap((entry) =>
        typeof entry.name === 'string'
          ? [{ id: nextId++, name: entry.name, values: fieldValues(entry, ['id', 'name']) }]
          : [],
      )
    const [renderer, emitter, initializer, operator] = PARTICLE_GROUPS.map((group) =>
      elements(definition[group]),
    )
    const children = await Promise.all(
      records(depth < PARTICLE_MAX_DEPTH ? definition.children : []).map(async (child) => {
        const id = nextId++
        const source = String(child.name)
        const scale = Number(String(fieldValue(child.scale)).split(' ')[0]) || 1
        const known = new Set(PARTICLE_CHILD_FIELDS.map(({ key }) => key))
        const values = Object.fromEntries(
          Object.entries(fieldValues(child)).filter(([key]) => known.has(key)),
        )
        return {
          id,
          name: path.basename(source, '.json').replaceAll('_', ' '),
          values: { ...values, ...(scale !== 1 && { scale }) },
          system: await readSystem(source, depth + 1),
        }
      }),
    )

    const combos = isRecord(pass?.combos) ? pass.combos : {}
    const constants = isRecord(pass?.constantshadervalues) ? pass.constantshadervalues : {}
    const normal = textAt(pass?.textures, 1)
    return {
      material: {
        texture,
        ...(normal && { normal }),
        values: {
          ...(typeof pass?.blending === 'string' && { blending: pass.blending }),
          ...Object.fromEntries(
            Object.entries(fieldValues(combos)).filter(([key]) => COMBOS.has(key)),
          ),
          ...fieldValues(constants),
        },
      },
      values: fieldValues(definition, ['material']),
      renderer: renderer.length > 0 ? renderer : [{ id: nextId++, name: 'sprite', values: {} }],
      emitter,
      initializer,
      operator,
      points: Object.fromEntries(
        records(definition.controlpoint).flatMap((point) => {
          const values = { ...fieldValues(point, ['id']) } as Record<string, ParticleValue>
          // Without any flags, naming a parent's point is enough to copy it
          if (values.flags === undefined && values.parentcontrolpoint !== undefined)
            values.flags = 4
          const used =
            Number(values.flags) ||
            [values.offset, values.angles].some((value) => value && /[1-9]/.test(String(value)))
          return typeof point.id === 'number' && point.id >= 0 && point.id < 8 && used
            ? [[String(point.id), values]]
            : []
        }),
      ),
      children,
    }
  }
  return readSystem(preset.particle, 0)
}

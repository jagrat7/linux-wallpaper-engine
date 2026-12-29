import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { MAKER_MATERIAL_OPTIONS, type MakerLayer } from '@wallpaperx/contracts/maker'
import type { MakerMaterial } from '@wallpaperx/contracts/maker-material'
import { MAKER_DEFAULT_PLACE } from '@wallpaperx/contracts/maker-space'

type SpriteLayer = Extract<MakerLayer, { kind: 'sprite' }>

export const spriteMaterial = (id: number) => `materials/wpx-sprite-${id}.json`

/** The material of a sprite, set up as Wallpaper Engine's own (ricepod's `sunsprite.json`). */
export const spritePass = ({ texture, glow }: SpriteLayer) => ({
  shader: 'billboard4',
  combos: { SPRITE: 1, LIGHTING: 0, FOG: glow ? 0 : 1 },
  blending: glow ? 'additive' : 'translucent',
  depthtest: glow ? 'disabled' : 'enabled',
  depthwrite: 'disabled',
  cullmode: 'nocull',
  textures: [texture],
})

export const spriteFields = (layer: SpriteLayer) => ({
  sprite: spriteMaterial(layer.id),
  size: layer.size,
  orientation: ['screen', 'upright', 'fixed'].indexOf(layer.facing),
  axis: layer.axis.map((value) => value.toFixed(5)).join(' '),
  rotation: layer.turn,
  worldspace: true,
  camerarelative: layer.far ?? false,
  orienttowardsscreencenter: layer.towardsCenter ?? false,
  occlusion: layer.occlusion ?? true,
  occlusiontestscale: layer.occlusionScale ?? 1,
  // The scale of a layer is part of its place, which a sprite always has
  ...(!layer.place && { scale: MAKER_DEFAULT_PLACE.scale.join(' ') }),
})

/** Changes to put in a file the project was given, kept apart from the file as it came. */
export interface MaterialPatch {
  path: string
  material: MakerMaterial
}

/** One for each file, as models that share one share its changes. */
export function materialPatches(layers: readonly MakerLayer[]): MaterialPatch[] {
  const patches = new Map<string, MakerMaterial>()
  for (const layer of layers) {
    if (layer.kind !== 'model') continue
    for (const [file, { file: _file, ...material }] of Object.entries(layer.materials ?? {})) {
      const other = patches.get(file)
      const values = { ...other?.values, ...material.values }
      patches.set(file, { ...other, ...material, values })
    }
  }
  return [...patches].map(([file, material]) => ({ path: file, material }))
}

interface Pass {
  textures?: (string | null)[]
  combos?: Record<string, unknown>
  constantshadervalues?: Record<string, unknown>
  [key: string]: unknown
}

/** What a material's file has of the options offered, in the terms of a change. */
export function readLook(pass: Record<string, unknown> = {}): NonNullable<MakerMaterial['file']> {
  const fields = (value: unknown): Record<string, unknown> =>
    typeof value === 'object' && value ? Object.fromEntries(Object.entries(value)) : {}
  const [combos, constants] = [fields(pass.combos), fields(pass.constantshadervalues)]
  const values: Record<string, string | number | boolean> = {}
  for (const { key, target, control } of MAKER_MATERIAL_OPTIONS) {
    const value = target === 'combo' ? combos[key] : constants[key]
    if (control === 'bool' && value !== undefined) values[key] = Number(value) !== 0
    else if (typeof value === 'number' || typeof value === 'string') values[key] = value
  }
  return {
    values,
    bothSides: pass.cullmode === 'nocull',
    depthTest: pass.depthtest !== 'disabled',
    depthWrite: pass.depthwrite !== 'disabled',
  }
}

const enabled = (on: boolean) => (on ? 'enabled' : 'disabled')

export function patchPass(pass: Pass, material: MakerMaterial): Pass {
  const combos = { ...pass.combos }
  const constants = { ...pass.constantshadervalues }
  for (const [key, value] of Object.entries(material.values)) {
    const option = MAKER_MATERIAL_OPTIONS.find((candidate) => candidate.key === key)
    if (option?.target === 'combo') combos[key] = Number(value)
    else if (option) constants[key] = value
  }
  const { blending, bothSides, depthTest, depthWrite } = material
  return {
    ...pass,
    combos,
    ...(Object.keys(constants).length > 0 && { constantshadervalues: constants }),
    ...(blending && { blending }),
    ...(bothSides !== undefined && { cullmode: bothSides ? 'nocull' : 'normal' }),
    ...(depthTest !== undefined && { depthtest: enabled(depthTest) }),
    ...(depthWrite !== undefined && { depthwrite: enabled(depthWrite) }),
  }
}

// Bits of a .tex file's flags, as resourcecompiler64.exe sets them (0x14006c140)
const WRAP = {
  U: { clamp: 1 << 7, mirror: 1 << 9 },
  V: { clamp: 1 << 8, mirror: 1 << 10 },
}
const CLAMP_BOTH = 2
/** After `TEXV0005`, `TEXI0001` and the format. */
const FLAGS_AT = 22

export function wrapFlags(flags: number, { wrapU, wrapV }: MakerMaterial) {
  if (!wrapU && !wrapV) return flags
  let next = flags & ~CLAMP_BOTH
  const both = (flags & CLAMP_BOTH) !== 0
  for (const [axis, wrap] of [
    ['U', wrapU ?? (both ? 'clamp' : undefined)],
    ['V', wrapV ?? (both ? 'clamp' : undefined)],
  ] as const) {
    if (!wrap) continue
    next &= ~(WRAP[axis].clamp | WRAP[axis].mirror)
    if (wrap !== 'repeat') next |= WRAP[axis][wrap]
  }
  return next
}

const exists = (file: string) =>
  fs.access(file).then(
    () => true,
    () => false,
  )

/** Puts changes in a file, starting each time from the copy of it as it came. */
async function rewrite(file: string, change: (data: Buffer) => Buffer) {
  const kept = `${file}.original`
  const original = await fs.readFile(kept).catch(async () => {
    const data = await fs.readFile(file)
    await fs.writeFile(kept, data)
    return data
  })
  // In place of the old one, as a running preview has that open under another name
  await fs.writeFile(`${file}.new`, change(original))
  await fs.rename(`${file}.new`, file)
}

/** The materials' own files, whatever the project was given, with what was changed of them. */
export async function applyMaterials(projectDir: string, patches: readonly MaterialPatch[]) {
  // Several materials can show one picture, so what they do at its edges is put together first
  const wraps = new Map<string, MakerMaterial>()
  for (const { path: file, material } of patches) {
    const target = path.join(projectDir, file)
    // One never changed stays the very file it came as
    const { values, ...rest } = material
    const plain =
      Object.keys(values).length === 0 && Object.values(rest).every((value) => value === undefined)
    if (plain && !(await exists(`${target}.original`))) continue
    let textures: string[] = []
    await rewrite(target, (data) => {
      const json: { passes: Pass[] } = JSON.parse(
        data
          .toString('utf8')
          // Wallpaper Engine's own have lines commented out, and commas after the last value
          .replace(/^\s*\/\/.*$/gm, '')
          .replace(/,(\s*[}\]])/g, '$1'),
      )
      textures = json.passes.flatMap((pass) =>
        (pass.textures ?? []).filter((name): name is string => Boolean(name)),
      )
      const passes = json.passes.map((pass) => patchPass(pass, material))
      return Buffer.from(`${JSON.stringify({ ...json, passes }, null, '\t')}\n`)
    })
    for (const name of textures) {
      const other = wraps.get(name)
      wraps.set(name, {
        values: {},
        wrapU: material.wrapU ?? other?.wrapU,
        wrapV: material.wrapV ?? other?.wrapV,
      })
    }
  }
  for (const [name, wrap] of wraps) {
    const texture = path.join(projectDir, 'materials', `${name}.tex`)
    // Wallpaper Engine's own are not the project's to change, and one never changed stays as it came
    if (!(await exists(texture))) continue
    if (!wrap.wrapU && !wrap.wrapV && !(await exists(`${texture}.original`))) continue
    await rewrite(texture, (data) => {
      const next = Buffer.from(data)
      next.writeUInt32LE(wrapFlags(data.readUInt32LE(FLAGS_AT), wrap), FLAGS_AT)
      return next
    })
  }
}

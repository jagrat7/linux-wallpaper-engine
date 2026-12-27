import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vite-plus/test'
import type { MakerLayer } from '@wallpaperx/contracts/maker'
import type { MakerMaterial } from '@wallpaperx/contracts/maker-material'
import { applyMaterials, materialPatches, patchPass, readLook, wrapFlags } from './maker-material'
import { encodeTex } from './tex'

let dir: string
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'wpx-material-'))
  await fs.mkdir(path.join(dir, 'materials'))
})
afterEach(() => fs.rm(dir, { recursive: true, force: true }))

const read = async () =>
  JSON.parse(await fs.readFile(path.join(dir, 'materials/crate.json'), 'utf8')).passes[0]

it('sorts options into combos and shader values, and keeps the rest of the pass', () => {
  const pass = { shader: 'generic4', cullmode: 'nocull', combos: { FOG: 1 }, textures: ['a'] }
  expect(
    patchPass(pass, {
      values: { UVSCROLLING: true, uvscrollspeed: '0.1 0', FOG: false },
      blending: 'additive',
      bothSides: false,
      depthWrite: false,
    }),
  ).toEqual({
    shader: 'generic4',
    textures: ['a'],
    combos: { FOG: 0, UVSCROLLING: 1 },
    constantshadervalues: { uvscrollspeed: '0.1 0' },
    blending: 'additive',
    cullmode: 'normal',
    depthwrite: 'disabled',
  })
})

it('starts each time from the file as it came, so an option can be taken back', async () => {
  const original = { passes: [{ shader: 'generic4', textures: ['crate'] }] }
  await fs.writeFile(path.join(dir, 'materials/crate.json'), JSON.stringify(original))
  await fs.writeFile(
    path.join(dir, 'materials/crate.tex'),
    encodeTex({ width: 1, height: 1, rgba: new Uint8Array(4) }),
  )
  const apply = (material: Parameters<typeof patchPass>[1]) =>
    applyMaterials(dir, [{ path: 'materials/crate.json', material }])
  const flags = async () =>
    (await fs.readFile(path.join(dir, 'materials/crate.tex'))).readUInt32LE(22)

  const before = await fs.readFile(path.join(dir, 'materials/crate.tex'))
  await apply({ values: { LIGHTING: false }, wrapU: 'mirror' })
  expect((await read()).combos).toEqual({ LIGHTING: 0 })
  expect(await flags()).toBe(before.readUInt32LE(22) | (1 << 9))
  await apply({ values: {} })
  expect((await read()).combos).toEqual({})
  expect(await fs.readFile(path.join(dir, 'materials/crate.tex'))).toEqual(before)
})

it('clamps one side of a picture that was clamped on both', () => {
  expect(wrapFlags(2, { values: {} })).toBe(2)
  expect(wrapFlags(2, { values: {}, wrapU: 'repeat' })).toBe(1 << 8)
  expect(wrapFlags(1, { values: {}, wrapU: 'clamp', wrapV: 'mirror' })).toBe(
    1 | (1 << 7) | (1 << 10),
  )
})

it('puts together what several models and materials change of one file', async () => {
  const material = (file: string) =>
    fs.writeFile(
      path.join(dir, `materials/${file}.json`),
      JSON.stringify({ passes: [{ shader: 'generic4', textures: ['crate'] }] }),
    )
  await Promise.all([material('crate'), material('lid')])
  const texture = path.join(dir, 'materials/crate.tex')
  await fs.writeFile(texture, encodeTex({ width: 1, height: 1, rgba: new Uint8Array(4) }))
  const model = (id: number, materials: Record<string, MakerMaterial>): MakerLayer => ({
    kind: 'model',
    id,
    name: 'Crate',
    visible: true,
    origin: [0, 0],
    model: 'models/crate.mdl',
    extent: 1,
    size: 1,
    rotation: [0, 0, 0],
    materials,
  })
  const apply = (...layers: MakerLayer[]) => applyMaterials(dir, materialPatches(layers))
  const [crate, lid] = ['materials/crate.json', 'materials/lid.json']
  // The second model has the file too, and changed nothing
  await apply(
    model(1, { [crate]: { values: { LIGHTING: false }, wrapU: 'mirror' } }),
    model(2, { [crate]: { values: {} }, [lid]: { values: { FOG: false } } }),
  )
  expect((await read()).combos).toEqual({ LIGHTING: 0 })
  expect((await fs.readFile(texture)).readUInt32LE(22) & (1 << 9)).not.toBe(0)
  await apply(model(1, { [crate]: { values: {} } }))
  expect((await fs.readFile(texture)).readUInt32LE(22) & (1 << 9)).toBe(0)
})

it('reads what a file has, for the options to show', () => {
  const pass = { cullmode: 'normal', combos: { FOG: 0 }, constantshadervalues: { color: '1 0 0' } }
  expect(readLook(pass)).toEqual({
    values: { FOG: false, color: '1 0 0' },
    bothSides: false,
    depthTest: true,
    depthWrite: true,
  })
})

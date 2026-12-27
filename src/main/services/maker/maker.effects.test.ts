import * as fs from 'node:fs'
import * as path from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vite-plus/test'
import type { MakerAction, MakerResult } from '@wallpaperx/contracts/maker'
import { bootApp, type TestApp } from '#test/helpers/app'
import { createTestEnv } from '#test/helpers/test-env'
import { buildProject, newDocument, writeProject } from '../../utils/maker-project'
import { MakerService } from './maker'

// The project's own effects through the maker service, in a fake Wallpaper Engine install.

const ID = 'wpx-effects'
const env = createTestEnv()
let app: TestApp
let maker: MakerService['Service']
let project: string
let assets: string

const write = (root: string, files: Record<string, string | object>) => {
  for (const [file, data] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    fs.writeFileSync(path.join(root, file), typeof data === 'string' ? data : JSON.stringify(data))
  }
}
const text = (file: string) => fs.readFileSync(path.join(project, file), 'utf8')
const material = (shader: string, textures?: Array<string | null>) => ({
  passes: [{ shader, ...(textures && { textures }) }],
})
const slider = (key: string) =>
  `uniform float u_${key}; // {"material":"${key}","label":"${key}","default":1,"range":[0,2]}\n`

type Success = Extract<MakerResult, { success: true }>
async function run(action: MakerAction): Promise<Success> {
  const result = await app.run(maker.mutate(action))
  if (!result.success) throw new Error(result.error)
  return result
}

beforeAll(async () => {
  app = await bootApp(env)
  maker = app.service(MakerService)
  const { install } = await app.run(maker.snapshot)
  if (!install) throw new Error('the machine has no Wallpaper Engine')
  project = path.join(install.root, ID)
  assets = install.assetsDir
  write(assets, {
    'effects/_empty/effect.json': { passes: [{ material: 'materials/effects/empty.json' }] },
    'effects/_empty/materials/effects/empty.json': material('effects/empty'),
    'effects/_empty/shaders/effects/empty.vert': 'void main() {}',
    'effects/_empty/shaders/effects/empty.frag': 'void main() {}',
    'shaders/common.h': 'float shared;',
  })
})
afterAll(async () => {
  await app.quit()
  env.dispose()
})
beforeEach(async () => {
  fs.rmSync(project, { recursive: true, force: true })
  await writeProject(project, buildProject(newDocument('Effects', 640, 360)), null)
})

describe('a project’s own effects', () => {
  it('starts one as a copy of Wallpaper Engine’s empty effect, and never over another', async () => {
    const from = { effect: '_empty' }
    const first = await run({ kind: 'addEffect', id: ID, name: 'Soft Glow!', from })
    expect(first.effect).toBe('soft_glow')
    expect(first.project?.document.effects).toMatchObject([
      { id: 'soft_glow', name: 'Soft Glow!', files: [], passes: [{}] },
    ])
    expect(text('materials/effects/soft_glow.json')).toContain('effects/soft_glow')
    expect(text('shaders/effects/soft_glow.frag')).toBe('void main() {}')
    const second = await run({ kind: 'addEffect', id: ID, name: 'Soft Glow!', from })
    expect(second.effect).toBe('soft_glow-2')
  })

  it('reads its settings again once a shader is edited, and refuses files that make no effect', async () => {
    await run({ kind: 'addEffect', id: ID, name: 'Glow', from: { effect: '_empty' } })
    const edit = { kind: 'editEffect', id: ID, effect: 'glow' } as const
    const { files = [] } = await run(edit)
    expect(files.map((file) => file.path)).toEqual([
      'effects/glow/effect.json',
      'materials/effects/glow.json',
      'shaders/effects/glow.vert',
      'shaders/effects/glow.frag',
    ])
    const frag = { path: 'shaders/effects/glow.frag', text: `${slider('speed')}void main() {}` }
    const saved = await run({ ...edit, files: [frag] })
    expect(saved.project?.document.effects?.[0].properties).toMatchObject([
      { key: 'speed', control: 'slider', max: 2 },
    ])
    expect(text(frag.path)).toBe(frag.text)

    const broken = { path: 'effects/glow/effect.json', text: '{' }
    const refused = await app.run(maker.mutate({ ...edit, files: [broken] }))
    expect(refused).toMatchObject({ success: false, error: expect.stringContaining('effect.json') })
    expect(text(broken.path)).not.toBe('{')
    const outside = { path: 'shaders/../../escape.frag', text: '' }
    expect((await app.run(maker.mutate({ ...edit, files: [outside] }))).success).toBe(false)
  })

  it('finds and imports effects of installed Workshop items, and never over an edited one', async () => {
    const item = path.join(assets, '../../../workshop/content/431960/42')
    write(item, {
      'project.json': { title: 'Bars pack' },
      'effects/Bars/effect.json': {
        name: 'Audio bars',
        preview: 'preview/project.json',
        passes: [{ material: 'materials/effects/bars.json' }],
      },
      'materials/effects/bars.json': material('effects/bars', [null, 'noise', 'util/white']),
      'materials/noise.tex': 'noise',
      'shaders/effects/bars.vert': 'void main() {}',
      'shaders/effects/bars.frag':
        '#include "common.h"\n#include "own.h"\n' +
        'uniform sampler2D g_Texture3; // {"label":"Mask","default":"noise"}\n',
      'shaders/own.h': slider('count'),
    })
    const { found } = await run({ kind: 'findEffects' })
    expect(found).toMatchObject([{ name: 'Audio bars', from: 'Bars pack' }])

    const added = await run({ kind: 'addEffect', id: ID, from: { path: found?.[0].path ?? '' } })
    expect(added.effect).toBe('workshop/42/Bars')
    expect(
      JSON.parse(text('materials/workshop/42/Bars/effects/bars.json')).passes[0],
    ).toMatchObject({
      shader: 'workshop/42/Bars/effects/bars',
      textures: [null, 'workshop/42/Bars/noise', 'util/white'],
    })
    const shader = text('shaders/workshop/42/Bars/effects/bars.frag')
    expect(shader).toContain('#include "common.h"')
    expect(shader).toContain('#include "workshop/42/Bars/own.h"')
    expect(shader).toContain('"default":"workshop/42/Bars/noise"')
    expect(text('materials/workshop/42/Bars/noise.tex')).toBe('noise')
    const [definition] = added.project?.document.effects ?? []
    expect(definition.properties.map(({ key }) => key)).toEqual(['count', 'texture_3'])

    const own = 'shaders/workshop/42/Bars/own.h'
    fs.writeFileSync(path.join(project, own), 'edited')
    const again = await run({ kind: 'addEffect', id: ID, from: { path: found?.[0].path ?? '' } })
    expect(again.effect).toBe('workshop/42/Bars-2')
    expect(text(own)).toBe('edited')
  })

  it('imports nothing when a shader is missing', async () => {
    const folder = path.join(env.root, 'broken')
    write(folder, {
      'effect.json': { passes: [{ material: 'materials/effects/half.json' }] },
      'materials/effects/half.json': material('effects/half'),
    })
    const action = { kind: 'addEffect', id: ID, from: { path: `${folder}/effect.json` } } as const
    expect(await app.run(maker.mutate(action))).toEqual({
      success: false,
      error: 'shaders/effects/half.frag is missing',
    })
    expect(fs.existsSync(path.join(project, 'effects'))).toBe(false)
  })

  it('keeps the project readable whatever an annotation says', async () => {
    await run({ kind: 'addEffect', id: ID, name: 'Typo', from: { effect: '_empty' } })
    const text =
      'uniform float u_a; // {"material":"a","default":"soft","range":[0]}\n' +
      'uniform vec2 u_b; // {"material":"b","default":[1,2],"label":7}\n' +
      'uniform float u_c; // ["material"]\n' +
      '// [COMBO] {"combo":"MODE","options":{"One":"1","Two":2}}\n'
    const files = [{ path: 'shaders/effects/typo.frag', text }]
    const saved = await run({ kind: 'editEffect', id: ID, effect: 'typo', files })
    expect(saved.project?.document.effects?.[0].properties).toMatchObject([
      { key: 'a', control: 'number', default: 0 },
      { key: 'b', control: 'vector', default: '0 0' },
      { key: 'MODE', options: [{ label: 'Two', value: 2 }] },
    ])
    const { projects } = await app.run(maker.snapshot)
    expect(projects.map(({ id }) => id)).toContain(ID)
  })

  it('keeps files apart whose names have no Latin letters', async () => {
    const folder = path.join(env.root, '频谱')
    const passes = ['模糊', '合成'].map((name) => ({ material: `materials/${name}.json` }))
    write(folder, {
      'effect.json': { passes },
      'materials/模糊.json': material('effects/模糊'),
      'materials/合成.json': material('effects/合成'),
      'shaders/effects/模糊.frag': 'blur',
      'shaders/effects/合成.frag': 'mix',
    })
    const added = await run({ kind: 'addEffect', id: ID, from: { path: `${folder}/effect.json` } })
    const { files = [] } = await run({ kind: 'editEffect', id: ID, effect: added.effect ?? '' })
    const shaders = files.filter((file) => file.path.endsWith('.frag'))
    expect(shaders.map((file) => file.text).toSorted()).toEqual(['blur', 'mix'])
  })
})

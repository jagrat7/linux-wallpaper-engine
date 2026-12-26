import * as fs from 'node:fs'
import * as path from 'node:path'
import { Effect, Fiber } from 'effect'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vite-plus/test'
import type { MakerDocument, MakerResult } from '@wallpaperx/contracts/maker'
import { bootApp, onInvalidate, type TestApp } from '#test/helpers/app'
import { waitFor } from '#test/helpers/fake-commands'
import { puppetMdl, squareMdl, writeMaterial, writeModelFile } from '#test/helpers/models'
import { createTestEnv } from '#test/helpers/test-env'
import { buildProject, newDocument, writeProject } from '../../utils/maker-project'
import { MakerService } from './maker'

// The Create page's projects through the maker service, in a fake Wallpaper Engine install. The
// pictures and frames need Electron and the real renderer: `node dev/maker/verify.mjs` covers them.

const ID = 'wpx-dusk'
const env = createTestEnv()
let app: TestApp
let maker: MakerService['Service']
let project: string

const titled = (title: string): MakerDocument => newDocument(title, 640, 360)
const savedTitle = (): unknown =>
  JSON.parse(fs.readFileSync(path.join(project, 'maker.json'), 'utf8')).title
const save = (title: string) => maker.mutate({ kind: 'save', id: ID, document: titled(title) })

beforeAll(async () => {
  app = await bootApp(env)
  maker = app.service(MakerService)
})
afterAll(async () => {
  await app.quit()
  env.dispose()
})
beforeEach(async () => {
  const { install } = await app.run(maker.snapshot)
  if (!install) throw new Error('the machine has no Wallpaper Engine')
  project = path.join(install.root, ID)
  fs.rmSync(project, { recursive: true, force: true })
  await writeProject(project, buildProject(titled('Dusk')), null)
})

describe('MakerService', () => {
  it('lists the readable projects and what the installed renderer can preview', async () => {
    const broken = path.join(path.dirname(project), 'wpx-broken')
    fs.mkdirSync(broken)
    fs.writeFileSync(path.join(broken, 'maker.json'), '{"version":1}')

    expect(await app.run(maker.snapshot)).toMatchObject({
      canRender: true,
      canStream: true,
      canEditLive: true,
      projects: [{ id: ID, path: project, document: { title: 'Dusk' } }],
    })
    fs.rmSync(broken, { recursive: true })
  })

  it('saves in the order asked for, and finishes a save whose caller goes away', async () => {
    const results = await app.run(
      Effect.all([save('one'), save('two'), save('three')], { concurrency: 'unbounded' }),
    )
    expect(results.map((result) => result.success)).toEqual([true, true, true])
    expect(savedTitle()).toBe('three')

    // As when the window closes while its last edit is being saved
    await app.run(
      Effect.gen(function* () {
        const leaving = yield* Effect.forkChild(save('last'), { startImmediately: true })
        yield* Fiber.interrupt(leaving)
      }),
    )
    await waitFor(savedTitle, (title) => title === 'last')
  })

  it('refuses a document it cannot read and a project that is not there, changing nothing', async () => {
    const before = fs.readFileSync(path.join(project, 'maker.json'), 'utf8')
    for (const action of [
      { kind: 'save', id: ID, document: { ...titled('bad'), width: -1 } },
      { kind: 'save', id: 'wpx-gone', document: titled('gone') },
    ] as const) {
      expect(await app.run(maker.mutate(action))).toMatchObject({
        success: false,
        error: expect.any(String),
      })
    }
    expect(await app.run(maker.render('../outside'))).toMatchObject({ success: false })
    expect(fs.readFileSync(path.join(project, 'maker.json'), 'utf8')).toBe(before)
    expect(fs.existsSync(path.join(path.dirname(project), 'wpx-gone'))).toBe(false)
  })

  it('draws again for each render asked for once the last has begun', async () => {
    // The fake renderer says what the project holds now, then dies, so each capture ends at once
    fs.writeFileSync(path.join(project, 'backend-exits'), '')
    for (const edit of ['first', 'second', 'third']) {
      fs.writeFileSync(path.join(project, 'backend-stderr.txt'), edit)
      expect(await app.run(maker.render(ID))).toEqual({
        success: false,
        error: `The renderer stopped before it drew a frame. ${edit}`,
      })
    }
  })

  it('makes nothing without Wallpaper Engine, and lists the projects again once it is back', async () => {
    const away = `${env.steam.assetsDir}-away`
    fs.renameSync(env.steam.assetsDir, away)
    expect(await app.run(maker.snapshot)).toMatchObject({ install: null, projects: [] })
    expect(await app.run(save('lost'))).toEqual({
      success: false,
      error: 'Install Wallpaper Engine through Steam to make wallpapers',
    })
    fs.renameSync(away, env.steam.assetsDir)
    expect(await app.run(maker.snapshot)).toMatchObject({ projects: [{ id: ID }] })
    expect(savedTitle()).toBe('Dusk')
  })

  it('finds Wallpaper Engine in a Steam library added since the last look', async () => {
    const away = `${env.steam.assetsDir}-away`
    fs.renameSync(env.steam.assetsDir, away)
    expect((await app.run(maker.snapshot)).install).toBeNull()

    const added = path.join(env.root, 'other-drive')
    const assetsDir = path.join(added, 'steamapps/common/wallpaper_engine/assets')
    fs.mkdirSync(assetsDir, { recursive: true })
    env.steam.linkLibrary(added)
    expect((await app.run(maker.snapshot)).install?.assetsDir).toBe(assetsDir)

    fs.rmSync(added, { recursive: true })
    fs.renameSync(away, env.steam.assetsDir)
  })

  it('deletes a project and announces the library', async () => {
    const announced: string[] = []
    const stop = onInvalidate(app.runtime, (key) => announced.push(key))
    expect(await app.run(maker.mutate({ kind: 'delete', id: ID }))).toEqual({ success: true })
    stop()
    expect(fs.existsSync(project)).toBe(false)
    expect(announced).toContain('wallpaper.getWallpapers')
    expect((await app.run(maker.snapshot)).projects).toEqual([])
  })

  describe('adding a model', () => {
    // The project folder a model was made in, and the shader Wallpaper Engine draws it with
    const source = path.join(env.root, 'made-elsewhere')
    const add = (file: string): Promise<MakerResult> =>
      app.run(maker.mutate({ kind: 'addModel', id: ID, path: file }))
    const read = (file: string) => fs.readFileSync(path.join(project, file))
    const json = (file: string) => JSON.parse(read(file).toString())
    beforeEach(() => {
      fs.rmSync(source, { recursive: true, force: true })
      const shaders = path.join(env.steam.assetsDir, 'shaders')
      fs.mkdirSync(shaders, { recursive: true })
      fs.writeFileSync(path.join(shaders, 'generic4.frag'), '')
    })

    it('adds a puppet as a picture that plays its first animation', async () => {
      writeMaterial(source, 'Hero', [255, 0, 0], 64)
      const mdl = puppetMdl('materials/Hero.json', 64)
      const result = await add(writeModelFile(source, 'Hero_puppet.mdl', mdl))

      expect(result).toMatchObject({ success: true })
      expect(json('maker.json').layers[1]).toMatchObject({
        kind: 'image',
        name: 'Hero',
        texture: 'hero',
        size: [64, 64],
        puppet: {
          model: 'models/hero.mdl',
          clips: [
            { id: 7, name: 'Right' },
            { id: 9, name: 'Down' },
          ],
        },
      })
      expect(read('models/hero.mdl')).toEqual(mdl)
      expect(json('models/hero.json')).toMatchObject({
        material: 'materials/hero.json',
        puppet: 'models/hero.mdl',
      })
      expect(json('materials/hero.json').passes[0].textures).toEqual(['hero'])
      expect(json('scene.json').objects[1]).toMatchObject({
        image: 'models/hero.json',
        animationlayers: [{ animation: 7, name: 'Right', rate: 1, blend: 1, additive: false }],
      })
    })

    it('keeps two models of the same name apart', async () => {
      writeMaterial(source, 'Hero', [255, 0, 0], 64)
      const file = writeModelFile(source, 'Hero.mdl', puppetMdl('materials/Hero.json', 64))
      await add(file)
      await add(file)
      const [, first, second] = json('scene.json').objects
      expect([first.image, second.image]).toEqual(['models/hero.json', 'models/hero-2.json'])
      expect(json('models/hero-2.json').puppet).toBe('models/hero-2.mdl')
      expect(second.animationlayers[0].id).not.toBe(first.animationlayers[0].id)
    })

    it('adds a 3D model with its materials where the model file names them', async () => {
      writeMaterial(source, 'models/crate/wood', [0, 255, 0], 8, 'generic4')
      const file = writeModelFile(
        source,
        'crate/Crate.mdl',
        squareMdl('materials/models/crate/wood.json', 2),
      )
      expect(await add(file)).toMatchObject({ success: true })
      expect(json('maker.json').layers[1]).toMatchObject({
        kind: 'model',
        model: 'models/crate.mdl',
        extent: 2,
        size: 180,
      })
      expect(json('scene.json').objects[1]).toMatchObject({
        model: 'models/crate.mdl',
        scale: '90.00000 90.00000 90.00000',
      })
      for (const name of ['json', 'tex']) {
        const material = `materials/models/crate/wood.${name}`
        expect(read(material)).toEqual(fs.readFileSync(path.join(source, material)))
      }
    })

    it('refuses a model that would not draw, changing nothing', async () => {
      const files = () => fs.readdirSync(project, { recursive: true })
      writeMaterial(source, 'models/odd', [0, 255, 0], 8, 'its_own')
      writeMaterial(source, 'background', [0, 255, 0], 8, 'generic4')
      const before = files()
      const cases: [name: string, data: Buffer, error: RegExp][] = [
        ['text.mdl', Buffer.from('{"not": "a model"}'), /not a Wallpaper Engine model/],
        ['cut.mdl', puppetMdl('materials/background.json', 64).subarray(0, 300), /cut short/],
        ['lost.mdl', puppetMdl('materials/lost.json', 64), /needs materials\/lost\.json/],
        ['away.mdl', puppetMdl('../../secret.json', 64), /outside its project/],
        ['odd.mdl', squareMdl('materials/models/odd.json', 2), /shader of its own/],
        ['bare.mdl', squareMdl('materials/background.json', 2, 0x9), /can’t draw this 3D model/],
        // The new project's own picture has these names
        ['same.mdl', squareMdl('materials/background.json', 2), /already has a different/],
      ]
      for (const [name, data, error] of cases) {
        expect(await add(writeModelFile(source, name, data)), name).toEqual({
          success: false,
          error: expect.stringMatching(error),
        })
      }
      expect(files()).toEqual(before)
    })
  })
})

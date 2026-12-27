import * as fs from 'node:fs'
import * as path from 'node:path'
import { Effect, Fiber } from 'effect'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vite-plus/test'
import { findMakerEffect, type MakerDocument } from '@wallpaperx/contracts/maker'
import { bootApp, onInvalidate, type TestApp } from '#test/helpers/app'
import { waitFor } from '#test/helpers/fake-commands'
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

// A document whose picture is tinted, through a mask when one is named
const masked = (texture?: string): MakerDocument => {
  const document = titled('Masked')
  const [layer] = document.layers
  if (layer.kind !== 'image') throw new Error('expected a picture')
  const values: Record<string, string> = texture ? { texture_1: `masks/${texture}` } : {}
  layer.effects.push({ id: 18, effect: 'tint', visible: true, values })
  return document
}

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
  await writeProject(project, buildProject(titled('Dusk')), null)
})

describe('MakerService', () => {
  it('lists a project while it is being saved, so its editor stays open', async () => {
    // A long title keeps the file half written for longer
    const title = 'Dusk '.repeat(200_000)
    let saving = true
    const saves = app
      .run(Effect.all(Array.from({ length: 20 }, () => save(title))))
      .finally(() => (saving = false))
    while (saving) {
      expect((await app.run(maker.snapshot)).projects.map(({ id }) => id)).toEqual([ID])
    }
    expect((await saves).every(({ success }) => success)).toBe(true)
  })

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

  it('reads a painted mask back, and clears unused ones only before the first edit', async () => {
    const id = 'wpx-masked'
    const dir = path.join(path.dirname(project), id)
    const masks = path.join(dir, 'materials/masks')
    const add = (name: string) => {
      fs.mkdirSync(masks, { recursive: true })
      for (const kind of ['png', 'tex', 'tex-json']) {
        fs.writeFileSync(path.join(masks, `${name}.${kind}`), name)
      }
    }
    const saveMasked = (texture?: string) =>
      app.run(maker.mutate({ kind: 'save', id, document: masked(texture) }))
    for (const { from } of findMakerEffect('tint')?.files ?? []) {
      const asset = path.join(env.steam.assetsDir, from)
      fs.mkdirSync(path.dirname(asset), { recursive: true })
      fs.writeFileSync(asset, '')
    }
    await writeProject(dir, buildProject(masked('used')), null)
    add('used')
    add('left_behind')

    // Taking the mask off can be undone, so it stays, as do those painted from here on
    expect((await saveMasked()).success).toBe(true)
    add('painted')
    expect((await saveMasked()).success).toBe(true)
    expect(new Set(fs.readdirSync(masks).map((file) => file.split('.')[0]))).toEqual(
      new Set(['used', 'painted']),
    )

    const read = (texture: string) => app.run(maker.mutate({ kind: 'readTexture', id, texture }))
    expect(await read('masks/used')).toEqual({
      success: true,
      image: `data:image/png;base64,${Buffer.from('used').toString('base64')}`,
    })
    for (const outside of ['masks/gone', '../maker', 'masks/../../maker']) {
      expect(await read(outside)).toMatchObject({ success: false })
    }
    fs.rmSync(dir, { recursive: true })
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
})

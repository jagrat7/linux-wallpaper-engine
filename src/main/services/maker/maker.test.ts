import * as fs from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { writePsdBuffer, type Layer } from 'ag-psd'
import { Effect, Fiber, Stream } from 'effect'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vite-plus/test'
import { findMakerEffect, type MakerDocument, type MakerResult } from '@wallpaperx/contracts/maker'
import { bootApp, onInvalidate, type TestApp } from '#test/helpers/app'
import { BACKEND_HELP, waitFor } from '#test/helpers/fake-commands'
import {
  packScene,
  puppetMdl,
  squareMdl,
  writeMaterial,
  writeModelFile,
} from '#test/helpers/models'
import { createTestEnv } from '#test/helpers/test-env'
import { writeFakeFfmpeg, writeFakeFrames } from '#test/helpers/video'
import { buildProject, newDocument, writeProject } from '../../utils/maker-project'
import { readMdl } from '../../utils/mdl'
import { writeMdl } from '../../utils/mdl-writer'
import { readModelScene } from '../../utils/model-scene'
import { MakerService } from './maker'

// The Create page's projects through the maker service, in a fake Wallpaper Engine install. The
// pictures and frames need Electron and the real renderer: `node dev/maker/verify.mjs` covers them.

const ID = 'wpx-dusk'

const loopingMdl = () => {
  const data = puppetMdl('materials/background.json', 64)
  const section = data.indexOf('MDLS0004')
  data.writeUInt32LE(section, section + 9)
  return data
}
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
  fs.rmSync(project, { recursive: true, force: true })
  await writeProject(project, buildProject(titled('Dusk')), null)
})

describe('MakerService', () => {
  it('renders a saved project to a video, and cancels it with its stream', async () => {
    const folder = path.join(env.root, 'Videos')
    const input = {
      id: ID,
      format: 'mp4_h264' as const,
      width: 16,
      height: 16,
      fps: 10,
      duration: 1,
      blend: 0,
      bitrate: 8_000_000,
      folder,
    }
    const failure = (stream: ReturnType<typeof maker.renderVideo>) =>
      app.run(Effect.flip(Stream.runDrain(stream)).pipe(Effect.map(({ message }) => message)))
    expect((await app.run(maker.snapshot)).videoFormats).toBeNull()
    expect(await failure(maker.renderVideo(input))).toBe('FFmpeg is not installed.')

    writeFakeFfmpeg(env)
    expect((await app.run(maker.snapshot)).videoFormats).toEqual(['mp4_h264', 'gif', 'png'])
    const engine = fs.readFileSync(path.join(env.bin.binDir, 'lovely'))
    writeFakeFrames(env, { help: BACKEND_HELP.engine })
    try {
      const file = path.join(folder, 'Dusk.mp4')
      const progress = await app.run(Stream.runCollect(maker.renderVideo(input)))
      expect([...progress].at(-1)).toEqual({ frame: 10, frames: 10, path: file })
      expect(fs.statSync(file).size).toBe(10 * 16 * 16 * 4)

      const first = Stream.take(maker.renderVideo({ ...input, duration: 600 }), 1)
      expect([...(await app.run(Stream.runCollect(first)))]).toEqual([{ frame: 1, frames: 6000 }])
      expect(fs.readdirSync(folder)).toEqual(['Dusk.mp4'])
      expect(await failure(maker.renderVideo({ ...input, id: 'wpx-gone' }))).not.toBe('')
    } finally {
      fs.writeFileSync(path.join(env.bin.binDir, 'lovely'), engine)
    }
  })

  it('creates and reopens a blank scene with the chosen projection, including after its last layer is deleted', async () => {
    const result = await app.run(
      maker.mutate({ kind: 'create', title: '  Dawn ', width: 1080, height: 1920 }),
    )
    if (!result.success || !result.project) throw new Error('Failed to create a scene')
    const { id, path: dir, document } = result.project
    try {
      expect(document).toMatchObject({ title: 'Dawn', layers: [], width: 1080, height: 1920 })
      const scene = () => JSON.parse(fs.readFileSync(path.join(dir, 'scene.json'), 'utf8'))
      expect(scene()).toMatchObject({
        general: { orthogonalprojection: { width: 1080, height: 1920 } },
        objects: [],
      })
      const layer = { ...titled('Dawn').layers[0], locked: true }
      await app.run(
        maker.mutate({
          kind: 'save',
          id,
          document: { ...document, layers: [layer], schemeColor: '0.1 0.2 0.3' },
        }),
      )
      expect(scene().objects[0]).toHaveProperty('locktransforms', true)
      const metadata = JSON.parse(fs.readFileSync(path.join(dir, 'project.json'), 'utf8'))
      expect(metadata.general.properties.schemecolor.value).toBe('0.1 0.2 0.3')
      await app.run(maker.mutate({ kind: 'save', id, document }))
      expect(
        (await app.run(maker.snapshot)).projects.find((item) => item.id === id)?.document,
      ).toEqual(document)
      expect(scene().objects).toEqual([])
    } finally {
      await app.run(maker.mutate({ kind: 'delete', id }))
    }
  })

  it('saves a separate copy, including assets, without overwriting a project of the same name', async () => {
    const copy = () => app.run(maker.mutate({ kind: 'create', title: 'Dusk', from: ID }))
    const file = 'picture.png'
    fs.writeFileSync(path.join(project, file), 'original')
    const result = await copy()
    if (!result.success || !result.project) throw new Error('Failed to copy a project')
    const { id, path: dir } = result.project
    try {
      expect(id).toBe('wpx-dusk-2')
      expect(fs.readFileSync(path.join(dir, file), 'utf8')).toBe('original')
      fs.writeFileSync(path.join(dir, file), 'copy')
      await app.run(maker.mutate({ kind: 'save', id, document: titled('Edited copy') }))
      expect(savedTitle()).toBe('Dusk')
      expect(fs.readFileSync(path.join(project, file), 'utf8')).toBe('original')
    } finally {
      await app.run(maker.mutate({ kind: 'delete', id }))
    }
    fs.symlinkSync(path.join(project, file), path.join(project, 'link'))
    expect((await copy()).success).toBe(false)
    expect(fs.existsSync(dir)).toBe(false)
  })

  it('exports a native project without a stale editable document or any link to the source', async () => {
    const document = titled('Dusk')
    document.layers.push({
      kind: 'text',
      id: 18,
      name: 'Title',
      text: 'Two words',
      padding: 16,
      font: 'fonts/RobotoMono-Regular.ttf',
      pointSize: 24,
      color: '1 1 1',
      origin: [100, 50],
      visible: true,
    })
    await app.run(maker.mutate({ kind: 'save', id: ID, document }))
    fs.writeFileSync(path.join(project, 'preview.jpg'), 'cover')
    const result = await app.run(
      maker.mutate({ kind: 'create', from: ID, title: 'Dusk', format: 'native' }),
    )
    if (!result.success || !result.exported) throw new Error('Failed to export a project')
    const dir = result.exported
    try {
      expect(dir).toBe(project + '-2')
      expect(fs.existsSync(path.join(dir, 'maker.json'))).toBe(false)
      expect(fs.readFileSync(path.join(dir, 'preview.jpg'), 'utf8')).toBe('cover')
      const text = (folder: string) =>
        JSON.parse(fs.readFileSync(path.join(folder, 'scene.json'), 'utf8')).objects[1]
      expect(text(dir)).toMatchObject({ text: 'Two words', padding: 16 })
      expect(text(project)).toMatchObject({ text: 'Two\twords', padding: 16 })
      expect((await app.run(maker.snapshot)).projects.map(({ id }) => id)).toEqual([ID])
      expect(
        (await app.run(maker.mutate({ kind: 'delete', id: path.basename(dir) }))).success,
      ).toBe(false)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('rejects invalid template sizes and a copy without a source before listing any new project', async () => {
    for (const width of [0, -1, 8193, 1.5, Infinity]) {
      const result = await app.run(
        maker.mutate({ kind: 'create', title: 'Invalid', width, height: 540 }),
      )
      expect(result.success).toBe(false)
    }
    expect(
      (await app.run(maker.mutate({ kind: 'create', title: 'Invalid', from: 'wpx-missing' })))
        .success,
    ).toBe(false)
    expect(fs.existsSync(path.join(path.dirname(project), 'wpx-invalid'))).toBe(false)
  })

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
      canWrapLoop: true,
      canAnimateLayers: true,
      canDrawParticles: false,
      canRunEvents: true,
      canDrawSpace: false,
      canPlayMotion: false,
      canUsePaths: false,
      canUseSceneApi: false,
      canShareAnimations: false,
      canRigPuppets: false,
      projects: [{ id: ID, path: project, document: { title: 'Dusk' } }],
    })
    fs.rmSync(broken, { recursive: true })
  })

  it('offers what a newer renderer lists in its help', async () => {
    const engine = path.join(env.bin.binDir, 'lovely')
    const old = fs.readFileSync(engine, 'utf8')
    const features =
      'wraploop, layer-keyframes, animation-events, camera-layers, state-machines, sprites'
    const help = `if [ "$*" = --help ]; then echo '  Scene animation features: ${features}'; fi`
    fs.writeFileSync(engine, old.replace('\n', `\n${help}\n`))
    try {
      expect(await app.run(maker.snapshot)).toMatchObject({
        canWrapLoop: true,
        canAnimateLayers: true,
        canRunEvents: true,
        canDrawSpace: true,
        canPlayMotion: true,
      })
    } finally {
      fs.writeFileSync(engine, old)
    }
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

    // Another project's, put together from a mask its document names
    const lit = masked()
    const [picture] = lit.layers
    if (picture.kind !== 'image') throw new Error('expected a picture')
    lit.layers[0] = {
      ...picture,
      material: { values: { LIGHTING: true, metallic_map: 'masks/metal' } },
    }
    const litDir = path.join(path.dirname(project), 'wpx-lit')
    const [{ to }] = buildProject(lit).surfaces
    fs.mkdirSync(path.join(litDir, 'materials/masks'), { recursive: true })
    for (const name of [to, 'masks/metal', 'masks/old'])
      fs.writeFileSync(path.join(litDir, `materials/${name}.tex`), '')
    await writeProject(litDir, { ...buildProject(lit), surfaces: [] }, null)
    const look = { kind: 'editEffect', id: 'wpx-lit', effect: 'none' } as const
    expect((await app.run(maker.mutate(look))).success).toBe(false)
    expect(fs.existsSync(path.join(litDir, `materials/${to}.tex`))).toBe(true)
    expect(fs.existsSync(path.join(litDir, 'materials/masks/old.tex'))).toBe(false)
    fs.rmSync(litDir, { recursive: true })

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

  it('saves while the renderer is still busy with a preview', async () => {
    // The fake renderer never draws, so the capture lasts until it is stopped
    const drawing = app.run(maker.render(ID))
    const beside = path.dirname(path.dirname(project))
    const copy = () =>
      fs.readdirSync(beside).find((name) => name.startsWith('.wallpaperx-preview-'))
    // The processes started on the copy
    const renderers = () => {
      const name = copy()
      if (!name) return []
      return fs.readdirSync('/proc').filter((pid) => {
        try {
          return /^\d+$/.test(pid) && fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes(name)
        } catch {
          return false
        }
      })
    }
    await expect.poll(renderers).not.toEqual([])
    expect(
      await Promise.race([app.run(save('Late')).then(() => 'saved'), drawing.then(() => 'drawn')]),
    ).toBe('saved')
    expect(savedTitle()).toBe('Late')
    for (const pid of renderers()) process.kill(Number(pid))
    expect(await drawing).toMatchObject({ success: false })
    expect(copy()).toBeUndefined()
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
    // The project folder a model was made in, and the shaders Wallpaper Engine draws them with
    const source = path.join(env.root, 'made-elsewhere')
    const add = (file: string, model?: string): Promise<MakerResult> =>
      app.run(maker.mutate({ kind: 'addModel', id: ID, path: file, model }))
    const read = (file: string) => fs.readFileSync(path.join(project, file))
    const json = (file: string) => JSON.parse(read(file).toString())
    const engine = path.join(env.bin.binDir, 'lovely')
    /** Runs `use` with the engine as up to 1.4.0, which can't say whether it draws a model. */
    const onOlderEngine = async <A>(use: () => Promise<A>): Promise<A> => {
      const current = fs.readFileSync(engine, 'utf8')
      fs.writeFileSync(engine, current.replace('--check-model <file>', ''))
      return use().finally(() => fs.writeFileSync(engine, current))
    }
    beforeEach(() => {
      fs.rmSync(source, { recursive: true, force: true })
      const shaders = path.join(env.steam.assetsDir, 'shaders')
      fs.mkdirSync(shaders, { recursive: true })
      for (const name of ['generic4', 'genericimage4']) {
        for (const stage of ['vert', 'frag'])
          fs.writeFileSync(path.join(shaders, `${name}.${stage}`), '')
      }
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
            { id: 7, name: 'Right', frames: 1 },
            { id: 9, name: 'Down', frames: 1 },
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

    it('brings a shader the model’s project has itself, with what it includes', async () => {
      writeMaterial(source, 'glow', [0, 255, 0], 8, 'glow')
      const shaders = path.join(source, 'shaders')
      fs.mkdirSync(shaders)
      fs.writeFileSync(path.join(shaders, 'glow.vert'), '#include "wave.h"\nvoid main() {}')
      fs.writeFileSync(path.join(shaders, 'glow.frag'), 'void main() {}')
      fs.writeFileSync(path.join(shaders, 'wave.h'), '// waves')
      const model = squareMdl('materials/glow.json', 2)
      expect(await add(writeModelFile(source, 'glow.mdl', model))).toMatchObject({ success: true })
      for (const name of ['glow.vert', 'glow.frag', 'wave.h']) {
        expect(read(`shaders/${name}`)).toEqual(fs.readFileSync(path.join(shaders, name)))
      }
    })

    it('keeps a puppet’s own material settings and the pictures they name', async () => {
      writeMaterial(source, 'Hero', [255, 0, 0], 64)
      writeMaterial(source, 'background', [0, 0, 255])
      const material = path.join(source, 'materials/Hero.json')
      const pass = {
        blending: 'additive',
        combos: { MASK: 1 },
        constantshadervalues: { multiply: 0.5 },
        shader: 'generic4',
        textures: ['Hero', null, 'background', '_rt_FullFrameBuffer'],
      }
      fs.writeFileSync(material, JSON.stringify({ passes: [{ ...pass, usertextures: ['x'] }] }))
      const mdl = puppetMdl('materials/Hero.json', 64)
      expect(await add(writeModelFile(source, 'Hero.mdl', mdl))).toMatchObject({ success: true })
      const kept = {
        passes: [{ ...pass, textures: ['hero', null, 'hero/1', '_rt_FullFrameBuffer'] }],
      }
      expect(json('materials/hero.json')).toEqual(kept)
      expect(read('materials/hero/1.tex')).toEqual(
        fs.readFileSync(path.join(source, 'materials/background.tex')),
      )
      // The project's own files are written again on each save
      const { document } = (await app.run(maker.snapshot)).projects[0]
      await app.run(maker.mutate({ kind: 'save', id: ID, document }))
      expect(json('materials/hero.json')).toEqual(kept)
    })

    it('adds from a scene package, asking which when it has several', async () => {
      writeMaterial(source, 'Hero', [255, 0, 0], 64)
      const files = Object.fromEntries(
        ['json', 'tex'].map((extension) => [
          `materials/Hero.${extension}`,
          fs.readFileSync(path.join(source, `materials/Hero.${extension}`)),
        ]),
      )
      const mdl = puppetMdl('materials/hero.json', 64)
      const pkg = path.join(source, 'scene.pkg')
      const one = { 'scene.json': '{}', 'models/Hero_puppet.mdl': mdl, ...files }
      fs.writeFileSync(pkg, packScene({ ...one, 'models/Friend.mdl': mdl }))
      expect(await add(pkg)).toEqual({
        success: true,
        models: ['models/Friend.mdl', 'models/Hero_puppet.mdl'],
      })
      expect(json('maker.json').layers).toHaveLength(1)
      expect(await add(pkg, 'models/Friend.mdl')).toMatchObject({ success: true })

      fs.writeFileSync(pkg, packScene(one))
      expect(await add(pkg)).toMatchObject({ success: true })
      expect(json('maker.json').layers.slice(1)).toMatchObject([
        { name: 'Friend', texture: 'friend' },
        { name: 'Hero', texture: 'hero', size: [64, 64] },
      ])
      fs.writeFileSync(pkg, packScene({ 'scene.json': '{}' }))
      expect(await add(pkg)).toMatchObject({ error: expect.stringMatching(/no puppets or 3D/) })
      fs.writeFileSync(pkg, 'PK not a scene')
      expect(await add(pkg)).toMatchObject({ error: expect.stringMatching(/not a scene package/) })
    })

    it('compiles a puppet the editor saved, whose material may not be there yet', async () => {
      writeMaterial(source, 'Hero', [255, 0, 0], 64)
      fs.rmSync(path.join(source, 'materials/Hero.json'))
      const puppet = {
        version: 'PUED0002',
        materialbasedirectory: 'materials/',
        puppet: {
          texture: '../materials/Hero',
          material: 'Hero',
          vertices: ['0 0', '1 0', '0 1'].map((uvs) => ({ position: `${uvs} 0`, uvs })),
          faces: [[0, 1, 2]],
          bones: [{ origin: '0 0 0', angles: '0 0 0', parent: -1 }],
        },
        animations: [{ id: 5, name: 'Wave', mode: 'loop', fps: 30, length: 10, curve: 'mine' }],
        later: { kept: true },
      }
      const file = writeModelFile(source, 'Hero_puppet.json', Buffer.from(JSON.stringify(puppet)))
      expect(await add(file)).toMatchObject({ success: true })
      expect(json('maker.json').layers[1]).toMatchObject({
        name: 'Hero',
        puppet: {
          model: 'models/hero_puppet.mdl',
          source: true,
          clips: [{ id: 5, name: 'Wave', frames: 10 }],
        },
      })
      expect(json('materials/hero.json').passes[0].textures).toEqual(['hero'])
      // Its source goes along, with fields this app doesn't know
      expect(json('models/hero_puppet.json')).toMatchObject({
        later: { kept: true },
        puppet: { texture: '../materials/hero', material: 'hero' },
        animations: [{ id: 5, name: 'Wave', curve: 'mine' }],
      })
    })

    it('brings a puppet’s clipping masks, and leaves them out for a renderer that refuses them', async () => {
      writeMaterial(source, 'Hero', [255, 0, 0], 64)
      writeMaterial(source, 'masks/shade', [255, 0, 0], 64)
      const puppet = {
        version: 'PUED0003',
        puppet: {
          texture: '../materials/Hero',
          material: 'Hero',
          vertices: ['-32 32', '32 32', '0 -32'].map((place) => ({
            position: `${place} 0`,
            uvs: '0 0',
            vertexisland: 1,
          })),
          faces: [[0, 1, 2]],
          bones: [{ id: 1, origin: '0 0 0', angles: '0 0 0', parent: -1 }],
          vertexislands: [{ id: 1, clippingmaskid: 4 }],
          clippingmasks: [{ id: 4, texture: 'masks/shade' }],
        },
        animations: [],
      }
      const file = writeModelFile(source, 'Hero_puppet.json', Buffer.from(JSON.stringify(puppet)))
      expect(await add(file)).toMatchObject({ success: true })
      expect(readMdl(read('models/hero_puppet.mdl')).masks).toEqual([])
      expect(json('models/hero_puppet.json').puppet.clippingmasks).toMatchObject([{ id: 4 }])
      // Still there after the edits that clear away old masks
      expect(await app.run(save('Later'))).toMatchObject({ success: true })
      expect(read('materials/masks/shade.tex').length).toBeGreaterThan(0)
    })

    it('keeps a puppet edited here as Wallpaper Engine does, and gives it back', async () => {
      writeMaterial(project, 'hero', [255, 0, 0], 64)
      const puppet = (origin: string) =>
        JSON.stringify({
          version: 'PUED0003',
          puppet: {
            texture: '../materials/hero',
            material: 'hero',
            vertices: ['-32 32', '32 32', '0 -32'].map((place) => ({
              position: `${place} 0`,
              uvs: '0 0',
              indices: '1 1 1 1',
              weights: '1 0 0 0',
            })),
            faces: [[0, 1, 2]],
            bones: [{ id: 1, name: 'Root', origin, angles: '0 0 0', parent: -1 }],
            attachments: [
              { name: 'Hand', parent: 1, transform: '1 0 0 0 0 1 0 0 0 0 1 0 10 4 0 1' },
            ],
          },
          animations: [],
        })
      const edit = (change: { source?: string; model?: string }) =>
        app.run(maker.mutate({ kind: 'puppet', id: ID, texture: 'hero', ...change }))
      const saved = await edit({ source: puppet('2 0 0') })
      if (!saved.success) throw new Error(saved.error)
      if (!saved.puppet?.model) throw new Error('not saved')
      const { model } = saved.puppet
      expect(saved.puppet).toMatchObject({ clips: [], points: [{ name: 'Hand', place: [44, 28] }] })
      expect(readMdl(read(model))).toMatchObject({ puppet: true })
      // Another edit is another file, so undoing one only names the file before
      const again = await edit({ source: puppet('4 0 0') })
      expect(again).toMatchObject({
        success: true,
        puppet: { model: expect.not.stringContaining(model) },
      })
      expect(await edit({ model })).toMatchObject({
        puppet: {
          source: puppet('2 0 0'),
          image: expect.stringMatching(/^data:image\/png;base64,/),
        },
      })
    })

    it('makes a 3D model of an OBJ file, and says which pictures it lacks', async () => {
      const obj = path.join(source, 'Crate.obj')
      fs.mkdirSync(source, { recursive: true })
      fs.writeFileSync(
        obj,
        [
          'mtllib Crate.mtl',
          ['v 0 0 0', 'v 4 0 0', 'v 4 2 0', 'v 0 2 0', 'vt 0 0', 'vt 1 0', 'vt 1 1', 'vt 0 1'],
          ['usemtl Wood', 'f 1/1 2/2 3/3 4/4', 'usemtl Iron', 'f 1/1 2/2 3/3'],
        ]
          .flat()
          .join('\n'),
      )
      fs.writeFileSync(
        path.join(source, 'Crate.mtl'),
        'newmtl Wood\nKd 1 1 1\nmap_Kd C:\\art\\wood.png\nnewmtl Iron\nKd 1 0 0\n',
      )
      expect(await add(obj)).toMatchObject({
        success: true,
        note: 'Added in plain colors where these pictures are missing: wood.png',
      })
      expect(json('maker.json').layers[1]).toMatchObject({
        kind: 'model',
        name: 'Crate',
        extent: 4,
        bounds: [0, 0, 0, 4, 2, 0],
        // The middle of the canvas, though the model's own centre is a corner
        origin: [230, 225],
      })
      expect(json('materials/models/crate/2.json').passes[0]).toMatchObject({
        shader: 'generic4',
        textures: ['models/crate/2'],
      })
      const { length } = read('materials/models/crate/2.tex')
      expect([...read('materials/models/crate/2.tex').subarray(length - 4)]).toEqual([
        255, 0, 0, 255,
      ])
    })

    it('makes a moving 3D model of an FBX file, or a still one for an older renderer', async () => {
      // A bar that bends in the middle, made in Blender
      const fbx = fileURLToPath(new URL('./fixtures/bend.fbx', import.meta.url))
      expect(await onOlderEngine(() => add(fbx))).toMatchObject({ success: true })
      const [, still] = json('maker.json').layers
      expect(still).toMatchObject({ kind: 'model', name: 'bend' })
      expect(still).not.toHaveProperty('rig')
      expect(read('models/bend.mdl').toString('latin1', 0, 8)).toBe('MDLV0019')

      expect(await add(fbx)).toMatchObject({ success: true })
      expect(json('maker.json').layers[2]).toMatchObject({
        kind: 'model',
        rig: { clips: [{ frames: 30 }] },
      })

      const { model } = await readModelScene(fbx, fs.readFileSync(fbx), async () => null, true)
      expect(readMdl(writeMdl(model))).toMatchObject({
        puppet: false,
        clips: [{ id: 1, frames: 30 }],
      })
      const upper = model.bones?.findIndex(({ name }) => name === 'Upper') ?? -1
      const turn = (frame: number) => model.clips?.[0].tracks[upper][frame * 9 + 3] ?? 0
      expect(Math.abs(turn(15) - turn(0))).toBeCloseTo(Math.PI / 2, 1)
      expect(turn(30)).toBeCloseTo(turn(0), 1)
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

    it('asks a newer renderer about other formats, and plays a 3D model’s animations', async () => {
      const old = fs.readFileSync(engine, 'utf8')
      const upgrade = (answer: string) =>
        fs.writeFileSync(
          engine,
          old.replace('\n', `\nif [ "$1" = --check-model ]; then ${answer}; fi\n`),
        )
      writeMaterial(source, 'sign', [0, 255, 0], 8, 'generic4')
      const flat = writeModelFile(source, 'flat.mdl', squareMdl('materials/sign.json', 2, 0x9))
      const moving = writeModelFile(source, 'moving.mdl', puppetMdl('materials/sign.json', 2, true))
      try {
        upgrade('echo "unsupported vertex layout"; exit 1')
        expect((await app.run(maker.snapshot)).canAnimateModels).toBe(true)
        expect(await add(flat)).toEqual({
          success: false,
          error: 'Lovely can’t draw this model: unsupported vertex layout',
        })
        upgrade('echo puppet; exit 0')
        expect(await add(flat)).toMatchObject({ error: expect.stringMatching(/as a 3D model/) })
        upgrade('echo model; exit 0')
        expect(await add(flat)).toMatchObject({ success: true })
        expect(await add(moving)).toMatchObject({ success: true })
        // Its colors are four bytes at the end of each point
        const painted = path.join(source, 'Painted.obj')
        fs.writeFileSync(painted, 'v 0 0 0 1 0 0\nv 4 0 0 0 1 0\nv 4 2 0 0 0 1\nf 1 2 3\n')
        expect(await add(painted)).toMatchObject({ success: true })
      } finally {
        fs.writeFileSync(engine, old)
      }
      expect(json('maker.json').layers[1]).not.toHaveProperty('rig')
      expect(json('maker.json').layers[2]).toMatchObject({ kind: 'model', extent: 2 })
      expect(json('scene.json').objects[2]).toMatchObject({
        model: 'models/moving.mdl',
        animationlayers: [{ animation: 7, name: 'Right' }],
      })
      expect(json('maker.json').layers[3]).toMatchObject({ bounds: [0, 0, 0, 4, 2, 0] })
      expect(json('materials/models/painted/1.json').passes[0].combos).toEqual({ VERTEXCOLOR: 1 })
    })

    it('refuses a model that would not draw, changing nothing', async () => {
      const files = () => fs.readdirSync(project, { recursive: true })
      writeMaterial(source, 'models/odd', [0, 255, 0], 8, 'its_own')
      writeMaterial(source, 'background', [0, 255, 0], 8, 'generic4')
      const before = files()
      const cases: [name: string, data: Buffer, error: RegExp][] = [
        ['text.mdl', Buffer.from('{"not": "a model"}'), /not a Wallpaper Engine model/],
        ['cut.mdl', puppetMdl('materials/background.json', 64).subarray(0, 300), /cut short/],
        // Its first section says it ends where it starts, which would never end
        ['loop.mdl', loopingMdl(), /cut short/],
        ['lost.mdl', puppetMdl('materials/lost.json', 64), /needs materials\/lost\.json/],
        ['away.mdl', puppetMdl('../../secret.json', 64), /outside its project/],
        ['odd.mdl', squareMdl('materials/models/odd.json', 2), /needs shaders\/its_own\.vert/],
        ['bare.mdl', squareMdl('materials/background.json', 2, 0x9), /takes a newer Lovely/],
        // The new project's own picture has these names
        ['same.mdl', squareMdl('materials/background.json', 2), /already has a different/],
      ]
      for (const [name, data, error] of cases) {
        const file = writeModelFile(source, name, data)
        expect(await onOlderEngine(() => add(file)), name).toEqual({
          success: false,
          error: expect.stringMatching(error),
        })
      }
      expect(files()).toEqual(before)
    })
  })

  describe('with a Photoshop file', () => {
    const painted = (name: string, [left, top, width, height]: readonly number[]) => ({
      name,
      left,
      top,
      imageData: {
        width,
        height,
        data: Uint8ClampedArray.from({ length: width * height * 4 }, (_, at) =>
          at % 4 === 3 ? 255 : 200,
        ),
      },
    })
    const file = () => path.join(project, 'art.psd')
    const write = (children: Layer[]) =>
      fs.writeFileSync(file(), writePsdBuffer({ width: 320, height: 180, children }))
    const add = async (as: 'layers' | 'puppet', replace?: number) => {
      const result = await app.run(
        maker.mutate({ kind: 'addPhotoshop', id: ID, path: file(), as, replace }),
      )
      if (!result.success || !result.project) throw new Error(result.success ? '' : result.error)
      const { document } = result.project
      return { document, layers: document.layers.slice(1), note: result.note }
    }

    it('adds its layers as parts of one picture in a 3D scene', async () => {
      const made = await app.run(
        maker.mutate({ kind: 'create', title: 'Deep', width: 640, height: 360, template: '3d' }),
      )
      if (!made.success || !made.project) throw new Error('Failed to create')
      const { id, document } = made.project
      const hero = { name: 'Hero', children: [painted('Face', [240, 0, 80, 90])] }
      write([painted('Sky', [0, 0, 320, 180]), hero])
      const result = await app.run(
        maker.mutate({ kind: 'addPhotoshop', id, path: file(), as: 'layers' }),
      )
      if (!result.success || !result.project) throw new Error('Failed to add')
      const [sky, group, face] = result.project.document.layers.slice(document.layers.length)
      // As wide as anything new, with the face in its upper right corner
      const scale = Array(3).fill(expect.closeTo(1.5 / 320))
      expect(sky.place).toMatchObject({ origin: [0, 0, 0], scale })
      expect(group.place).toMatchObject({ origin: [0, 0, 0], scale: [1, 1, 1] })
      expect(face.place).toMatchObject({
        origin: [expect.closeTo((120 * 1.5) / 320), expect.closeTo((45 * 1.5) / 320), 0],
        scale,
      })
    })

    it('adds its layers where they are in it, and brings changes over later', async () => {
      const hero = (x: number) => ({ name: 'Hero', children: [painted('Face', [x, 40, 20, 20])] })
      write([painted('Sky', [0, 0, 320, 180]), hero(100)])
      const { layers } = await add('layers')
      // Twice as large, to fill the canvas as the file does
      expect(layers).toMatchObject([
        { kind: 'image', name: 'Sky', origin: [320, 180], scale: [2, 2] },
        { kind: 'group', name: 'Hero' },
        { kind: 'image', name: 'Face', origin: [220, 100], size: [20, 20] },
      ])
      const [sky, group, face] = layers
      expect(face).toHaveProperty('parent', group.id)

      write([painted('Sky', [0, 0, 320, 180]), hero(110), painted('Moon', [0, 0, 9, 9])])
      const next = await add('layers', sky.id)
      expect(next.note).toBe('Changed: Face. New: Moon')
      // Fading it in the file fades it here
      write([
        { ...painted('Sky', [0, 0, 320, 180]), opacity: 0.5 },
        hero(110),
        painted('Moon', [0, 0, 9, 9]),
      ])
      const faded = await add('layers', sky.id)
      expect(faded.note).toBe('Changed: Sky')
      expect(faded.layers[0]).toHaveProperty('alpha', expect.closeTo(0.5, 1))

      expect(next.layers).toMatchObject([
        sky,
        group,
        { id: face.id, origin: [240, 100] },
        { name: 'Moon' },
      ])
    })

    it('makes a puppet of its Rig group, whose motions outlive a change of the drawing', async () => {
      const rig = (arm: number) => {
        const skin = [painted('joint', [176, 70, 4, 4]), painted('Skin', [170, 66, arm, 12])]
        const body = [painted('Shape', [140, 60, 40, 80]), { name: 'Arm', children: skin }]
        return [{ name: 'Rig', children: [{ name: 'Body', children: body }] }]
      }
      write(rig(50))
      const { document, layers } = await add('puppet')
      const [puppet] = layers
      if (puppet.kind !== 'image' || !puppet.puppet || !puppet.texture) {
        throw new Error('expected a puppet')
      }
      const source = JSON.parse(
        fs.readFileSync(path.join(project, puppet.puppet.model.replace('.mdl', '.json')), 'utf8'),
      )
      expect(source.puppet.bones).toMatchObject([{ name: 'Body' }, { name: 'Arm', parent: 0 }])

      const turn = { c0: [], c1: [], c2: [{ frame: 0, value: 1 }] }
      const wave = {
        id: 3,
        name: 'Wave',
        mode: 'loop',
        fps: 30,
        length: 10,
        bones: [{ id: 2, angles: turn }],
      }
      // Its arm is renamed, turned about another place, and painted
      const [body, arm] = source.puppet.bones
      const [x, y] = arm.origin.split(' ').map(Number)
      const [first, ...others] = source.puppet.vertices
      const moved = {
        ...source.puppet,
        bones: [body, { ...arm, name: 'Wing', origin: `${x + 5} ${y} 0` }],
        vertices: [{ ...first, weights: '0.5 0.5 0 0' }, ...others],
      }
      const edited = await app.run(
        maker.mutate({
          kind: 'puppet',
          id: ID,
          texture: puppet.texture,
          source: JSON.stringify({ ...source, puppet: moved, animations: [wave] }),
        }),
      )
      if (!edited.success || !edited.puppet?.model) throw new Error('not saved')
      const waving = { ...puppet, puppet: { ...puppet.puppet, model: edited.puppet.model } }
      const changed = { ...document, layers: [document.layers[0], waving] }
      await app.run(maker.mutate({ kind: 'save', id: ID, document: changed }))

      write(rig(70))
      const next = await add('puppet', puppet.id)
      expect(next.note).toBe('Changed: Arm. Not kept: Painted weights and changes to the mesh')
      const [updated] = next.layers
      if (updated.kind !== 'image' || !updated.puppet) throw new Error('expected a puppet')
      const now = JSON.parse(
        fs.readFileSync(path.join(project, updated.puppet.model.replace('.mdl', '.json')), 'utf8'),
      )
      expect(now.puppet.bones[1].name).toBe('Wing')
      const [home] = now.wallpaperx.homes['Body/Arm']
      expect(Number(now.puppet.bones[1].origin.split(' ')[0])).toBe(home + 5)
      expect(next.layers).toMatchObject([{ id: puppet.id, puppet: { clips: [{ name: 'Wave' }] } }])
    })
  })
})

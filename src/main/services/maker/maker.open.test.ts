import { createHash } from 'node:crypto'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { writePsdBuffer } from 'ag-psd'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vite-plus/test'
import type { MakerAction, MakerDocument, MakerProject } from '@wallpaperx/contracts/maker'
import { bootApp, type TestApp } from '#test/helpers/app'
import { packScene, writeMaterial } from '#test/helpers/models'
import { startFakeSteamProfiles } from '#test/helpers/steam-profiles'
import { createTestEnv } from '#test/helpers/test-env'
import { MakerService } from './maker'

// Opening wallpapers made elsewhere as copies, in a fake Wallpaper Engine install.

const env = createTestEnv()
const steam = startFakeSteamProfiles({ '42': 'Ada <3' })
let app: TestApp
let maker: MakerService['Service']
let root: string
let workshop: string

const SCENE = {
  camera: { center: '0 0 0', eye: '0 0 1', up: '0 1 0' },
  general: { orthogonalprojection: { width: 640, height: 360 }, odd: 1 },
  objects: [
    {
      id: 9,
      name: 'Back',
      image: 'models/back.json',
      origin: '320 180 0',
      mystery: [1, 2],
      effects: [
        {
          id: 10,
          file: 'effects/custom/effect.json',
          passes: [{ id: 11, textures: [null, 'masks/kept_mask'], constantshadervalues: { q: 1 } }],
        },
      ],
    },
    { id: 12, name: 'Hum', sound: ['sounds/夜 hum.mp3'], volume: 0.5, playbackmode: 'loop' },
    { id: 13, name: 'Thing', shape: 'quad', origin: '10 10 0' },
  ],
  version: 1,
}
const PROJECT = {
  title: 'Night',
  type: 'scene',
  file: 'scene.json',
  preview: 'preview.gif',
  workshopid: '42',
  general: { properties: {} },
}

const mutate = (action: MakerAction) => app.run(maker.mutate(action))
const open = async (from: string, title = 'Night copy'): Promise<MakerProject> => {
  const result = await mutate({ kind: 'create', title, open: from })
  if (!result.success) throw new Error(result.error)
  if (!result.project) throw new Error('no project')
  return result.project
}
const json = (...file: string[]) => JSON.parse(fs.readFileSync(path.join(...file), 'utf8'))

/** Every file under a folder with a hash of what is in it. */
const contents = (dir: string) =>
  Object.fromEntries(
    fs
      .readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => {
        const file = path.join(entry.parentPath, entry.name)
        const { mtimeMs } = fs.statSync(file)
        const hash = createHash('sha1').update(fs.readFileSync(file)).digest('hex')
        return [path.relative(dir, file), `${hash} ${mtimeMs}`]
      }),
  )

beforeAll(async () => {
  app = await bootApp(env)
  maker = app.service(MakerService)
  const { install } = await app.run(maker.snapshot)
  if (!install) throw new Error('the machine has no Wallpaper Engine')
  root = install.root
  workshop = path.join(root, '../../../../workshop/content/431960/42')
})
afterAll(async () => {
  await app.quit()
  steam.stop()
  env.dispose()
})
beforeEach(() => {
  fs.rmSync(workshop, { recursive: true, force: true })
  fs.mkdirSync(workshop, { recursive: true })
  const files = path.join(workshop, 'files')
  writeMaterial(files, 'back', [255, 0, 0])
  const packed = {
    'scene.json': JSON.stringify(SCENE),
    'models/back.json': '{"material":"materials/back.json"}',
    'materials/back.json': fs.readFileSync(path.join(files, 'materials/back.json')),
    'materials/back.tex': fs.readFileSync(path.join(files, 'materials/back.tex')),
    'materials/masks/kept_mask.tex': 'mask',
    'effects/custom/effect.json': '{"name":"Swirl"}',
    'sounds/夜 hum.mp3': 'hum',
  }
  fs.rmSync(files, { recursive: true })
  fs.writeFileSync(path.join(workshop, 'scene.pkg'), packScene(packed))
  fs.writeFileSync(path.join(workshop, 'project.json'), JSON.stringify(PROJECT))
  fs.writeFileSync(path.join(workshop, 'preview.gif'), 'GIF')
})

describe('opening a wallpaper', () => {
  it('makes a copy of a Workshop scene that can be edited, and never touches the item', async () => {
    const before = contents(workshop)
    const { id, path: dir, document, thumbnail } = await open(workshop)
    try {
      expect(id).toBe('wpx-night-copy')
      expect(document).toMatchObject({
        title: 'Night copy',
        source: { title: 'Night', workshopId: '42', author: 'Ada <3' },
        layers: [
          {
            kind: 'image',
            model: 'models/back.json',
            // From the texture, as the scene does not say
            size: [64, 64],
            effects: [{ name: 'Swirl' }],
          },
          { kind: 'sound', sound: 'sounds/夜 hum.mp3' },
          { kind: 'kept', name: 'Thing' },
        ],
      })
      expect(thumbnail).toBe(path.join(dir, 'preview.gif'))
      expect(json(dir, 'scene.json')).toEqual(SCENE)
      expect(json(dir, 'project.json')).toEqual({
        title: 'Night copy',
        type: 'scene',
        file: 'scene.json',
        preview: 'preview.gif',
        general: { properties: {} },
      })
      expect(fs.existsSync(path.join(dir, 'scene.pkg'))).toBe(false)

      const [back, ...rest] = document.layers
      const edited: MakerDocument = { ...document, layers: [{ ...back, name: 'Sky' }, ...rest] }
      expect(await mutate({ kind: 'save', id, document: edited })).toMatchObject({ success: true })
      const [object, ...others] = json(dir, 'scene.json').objects
      expect(object).toEqual({ ...SCENE.objects[0], name: 'Sky' })
      expect(others).toEqual(SCENE.objects.slice(1))
      // A mask only an effect Create does not know uses is not a leftover
      expect(fs.existsSync(path.join(dir, 'materials/masks/kept_mask.tex'))).toBe(true)
      expect(contents(workshop)).toEqual(before)
    } finally {
      await mutate({ kind: 'delete', id })
    }
  })

  it('keeps masks only the wallpaper’s own files name, and takes Photoshop files', async () => {
    const theirs = path.join(env.home, 'theirs')
    for (const folder of ['materials/masks', 'models'])
      fs.mkdirSync(path.join(theirs, folder), { recursive: true })
    writeMaterial(theirs, 'back', [255, 0, 0])
    fs.writeFileSync(path.join(theirs, 'models/back.json'), '{"material":"materials/back.json"}')
    fs.writeFileSync(path.join(theirs, 'materials/masks/surface.tex'), 'mask')
    fs.writeFileSync(path.join(theirs, 'scene.json'), JSON.stringify(SCENE))
    fs.writeFileSync(path.join(theirs, 'project.json'), JSON.stringify(PROJECT))
    const psd = path.join(theirs, 'art.psd')
    const data = Uint8ClampedArray.from({ length: 16 }, () => 255)
    const children = [{ name: 'Sky', left: 0, top: 0, imageData: { width: 2, height: 2, data } }]
    fs.writeFileSync(psd, writePsdBuffer({ width: 2, height: 2, children }))
    const { id, document, path: dir } = await open(theirs)
    try {
      expect(await mutate({ kind: 'save', id, document })).toMatchObject({ success: true })
      expect(fs.existsSync(path.join(dir, 'materials/masks/surface.tex'))).toBe(true)
      expect(await mutate({ kind: 'addPhotoshop', id, path: psd, as: 'picture' })).toMatchObject({
        success: true,
      })
      const saved = json(dir, 'scene.json').objects
      expect(saved).toHaveLength(4)
      expect(saved.slice(0, 3)).toEqual(SCENE.objects)
    } finally {
      await mutate({ kind: 'delete', id })
    }
  })

  it('keeps what it does not know in a second copy, a native export and an added layer', async () => {
    const first = await open(workshop)
    const second = await mutate({ kind: 'create', title: 'Second', from: first.id })
    if (!second.success || !second.project) throw new Error('Failed to copy')
    const native = await mutate({
      kind: 'create',
      title: 'Native',
      from: second.project.id,
      format: 'native',
    })
    if (!native.success || !native.exported) throw new Error('Failed to export')
    try {
      expect(json(second.project.path, 'scene.json')).toEqual(SCENE)
      expect(second.project.document.source).toEqual(first.document.source)
      expect(json(native.exported, 'scene.json')).toEqual(SCENE)
      expect(fs.readdirSync(native.exported)).not.toContain('maker-source.json')
      const added = await mutate({
        kind: 'addSound',
        id: first.id,
        sound: { name: 'rain.wav', data: 'AAAA' },
      })
      expect(added).toMatchObject({ success: true })
      const { objects } = json(first.path, 'scene.json')
      expect(objects.slice(0, 3)).toEqual(SCENE.objects)
      expect(objects[3]).toMatchObject({ sound: ['sounds/rain.wav'] })
    } finally {
      await mutate({ kind: 'delete', id: first.id })
      await mutate({ kind: 'delete', id: second.project.id })
      fs.rmSync(native.exported, { recursive: true })
    }
  })

  it('leaves a sound muted here out for the renderer, and brings it back whole', async () => {
    const { id, path: dir, document } = await open(workshop)
    try {
      const muted = document.layers.map((layer) =>
        layer.kind === 'sound' ? { ...layer, visible: false } : layer,
      )
      await mutate({ kind: 'save', id, document: { ...document, layers: muted } })
      expect(json(dir, 'scene.json').objects).toEqual([SCENE.objects[0], SCENE.objects[2]])
      await mutate({ kind: 'save', id, document })
      expect(json(dir, 'scene.json')).toEqual(SCENE)
    } finally {
      await mutate({ kind: 'delete', id })
    }
  })

  it('opens an editor project whose scene has another name', async () => {
    const mine = path.join(root, 'mine')
    fs.mkdirSync(path.join(mine, 'models'), { recursive: true })
    fs.writeFileSync(path.join(mine, 'gifscene.json'), JSON.stringify(SCENE))
    fs.writeFileSync(
      path.join(mine, 'project.json'),
      JSON.stringify({ ...PROJECT, file: 'gifscene.json', workshopid: undefined }),
    )
    const { id, path: dir, document } = await open(mine, 'Mine')
    expect(document.source).toMatchObject({ title: 'Night' })
    expect(document.source?.workshopId).toBeUndefined()
    expect(json(dir, 'scene.json')).toEqual(SCENE)
    expect(json(dir, 'project.json').file).toBe('scene.json')
    expect(json(mine, 'gifscene.json')).toEqual(SCENE)
    await mutate({ kind: 'delete', id })
    expect(fs.existsSync(mine)).toBe(true)
    fs.rmSync(mine, { recursive: true })
  })

  it('opens the wallpaper a Workshop preset is for, with its settings', async () => {
    const properties = { glow: { type: 'bool', text: 'Glow', value: false } }
    fs.writeFileSync(
      path.join(workshop, 'project.json'),
      JSON.stringify({ ...PROJECT, general: { properties } }),
    )
    const preset = path.join(workshop, '../43')
    fs.mkdirSync(preset)
    const write = (dependency: string) =>
      fs.writeFileSync(
        path.join(preset, 'project.json'),
        JSON.stringify({ title: 'Glowing', dependency, preset: { glow: true } }),
      )
    try {
      write('42')
      const { id, path: dir, document } = await open(preset)
      expect(document.source).toMatchObject({ title: 'Night', workshopId: '42' })
      expect(json(dir, 'project.json').general.properties.glow.value).toBe(true)
      await mutate({ kind: 'delete', id })
      write('44')
      await expect(open(preset)).rejects.toThrow('isn’t installed')
    } finally {
      fs.rmSync(preset, { recursive: true })
    }
  })

  it('leaves nothing behind when a wallpaper can’t be opened', async () => {
    const before = fs.readdirSync(root)
    const escape = path.join(root, '../escaped.txt')
    fs.writeFileSync(
      path.join(workshop, 'scene.pkg'),
      packScene({ 'scene.json': '{}', '../../escaped.txt': 'x' }),
    )
    await expect(open(workshop)).rejects.toThrow('outside its folder')
    expect(fs.existsSync(escape)).toBe(false)
    fs.writeFileSync(path.join(workshop, 'scene.pkg'), packScene({ 'models/a.json': '{}' }))
    await expect(open(workshop)).rejects.toThrow('no scene.json')
    fs.writeFileSync(path.join(workshop, 'project.json'), '{"type":"application"}')
    await expect(open(workshop)).rejects.toThrow('Only scene, video and web')
    expect(fs.readdirSync(root)).toEqual(before)
  })
})

describe('video and web projects', () => {
  let source: string
  const write = (name: string, data: string) => {
    fs.mkdirSync(path.dirname(path.join(source, name)), { recursive: true })
    fs.writeFileSync(path.join(source, name), data)
    return path.join(source, name)
  }
  const make = async (media: string) => {
    const result = await mutate({ kind: 'create', title: 'Clip', media })
    if (!result.success) throw new Error(result.error)
    if (!result.project) throw new Error('no project')
    return result.project
  }
  beforeEach(() => {
    source = path.join(root, '../media-source')
    fs.rmSync(source, { recursive: true, force: true })
  })

  it('plays a video, and takes another in its place without losing the first', async () => {
    const { id, path: dir, document } = await make(write('My clip.mp4', 'one'))
    try {
      expect(document).toMatchObject({ media: { kind: 'video', file: 'My clip.mp4' }, layers: [] })
      expect(json(dir, 'project.json')).toMatchObject({
        type: 'video',
        file: 'My clip.mp4',
        title: 'Clip',
      })
      expect(fs.existsSync(path.join(dir, 'scene.json'))).toBe(false)
      const media = write('My clip.mp4', 'two')
      expect(await mutate({ kind: 'replaceMedia', id, media })).toMatchObject({
        project: { document: { media: { file: 'My clip-2.mp4' } } },
      })
      expect(fs.readFileSync(path.join(dir, 'My clip.mp4'), 'utf8')).toBe('one')
      expect(json(dir, 'project.json').file).toBe('My clip-2.mp4')
      const page = write('page.html', '')
      expect(await mutate({ kind: 'replaceMedia', id, media: page })).toMatchObject({
        success: false,
      })
    } finally {
      await mutate({ kind: 'delete', id })
    }
  })

  it('copies a web page with its folder, and writes the settings it reads', async () => {
    write('js/app.js', 'run()')
    write('.git/config', 'secret')
    write('project.json', '{"title":"Another"}')
    write('preview.jpg', 'its own')
    write('materials/masks/mine.png', 'used by the page')
    const { id, path: dir, document } = await make(write('index.html', '<p>Hi</p>'))
    try {
      expect(fs.readdirSync(dir).toSorted()).toEqual([
        'index.html',
        'js',
        'maker.json',
        'materials',
        'preview.jpg',
        'project.json',
      ])
      expect(document.preview).toBe('preview.jpg')
      const speed = { name: 'speed', text: 'Speed', type: 'slider', value: '3', min: 1, max: 5 }
      await mutate({
        kind: 'save',
        id,
        document: { ...document, properties: [{ ...speed, type: 'slider' }] },
      })
      expect(json(dir, 'project.json')).toMatchObject({
        type: 'web',
        file: 'index.html',
        general: { properties: { speed: { type: 'slider', value: 3, min: 1, max: 5 } } },
      })
      expect(fs.existsSync(path.join(dir, 'materials/masks/mine.png'))).toBe(true)
      // The drawn preview never goes over the page's own file
      const { preview: _preview, ...automatic } = document
      await mutate({ kind: 'save', id, document: automatic })
      expect(json(dir, 'project.json').preview).toBe('wpx-preview.jpg')
    } finally {
      await mutate({ kind: 'delete', id })
    }
    // The folder itself does as well as the page in it
    const again = await make(source)
    expect(again.document.media).toEqual({ kind: 'web', file: 'index.html' })
    await mutate({ kind: 'delete', id: again.id })
  })

  it('opens a copy of a web wallpaper, keeping settings it can’t edit', async () => {
    const properties = {
      art: { type: 'directory', text: 'Pictures', mode: 'fetchall', order: 1 },
      glow: { type: 'bool', text: 'Glow', value: true, order: 2, condition: 'art.value' },
    }
    fs.rmSync(path.join(workshop, 'scene.pkg'))
    fs.writeFileSync(path.join(workshop, 'main.html'), 'page')
    const project = { ...PROJECT, type: 'Web', file: 'main.html', general: { properties } }
    fs.writeFileSync(path.join(workshop, 'project.json'), JSON.stringify(project))
    const { id, path: dir, document } = await open(workshop)
    expect(document).toMatchObject({ media: { kind: 'web', file: 'main.html' }, layers: [] })
    expect(document.source?.limits).toEqual([
      'The setting “Pictures” picks a folder and can’t be edited here.',
    ])
    expect(json(dir, 'project.json')).toMatchObject({ type: 'Web', general: { properties } })
    expect(fs.readFileSync(path.join(dir, 'main.html'), 'utf8')).toBe('page')
    await mutate({ kind: 'delete', id })
  })
})

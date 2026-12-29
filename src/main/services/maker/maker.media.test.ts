import * as fs from 'node:fs'
import * as path from 'node:path'
import { MAKER_FONTS, findMakerEffect } from '@wallpaperx/contracts/maker'
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'
import { bootApp, type TestApp } from '#test/helpers/app'
import { createTestEnv } from '#test/helpers/test-env'
import { readTexSize } from '../../utils/tex'
import { MakerService } from './maker'

const env = createTestEnv()
let app: TestApp
let maker: MakerService['Service']
let id: string
let dir: string

const file = (name: string, data: string | Buffer) => {
  const source = path.join(env.root, name)
  fs.writeFileSync(source, data)
  return source
}

beforeAll(async () => {
  app = await bootApp(env)
  maker = app.service(MakerService)
  const made = await app.run(
    maker.mutate({ kind: 'create', title: 'Media', width: 640, height: 360 }),
  )
  if (!made.success || !made.project) throw new Error('no project')
  id = made.project.id
  dir = made.project.path
  // The files Blend needs, which a real install has
  const { install } = await app.run(maker.snapshot)
  for (const { from } of findMakerEffect('blend')?.files ?? []) {
    const asset = path.join(install?.assetsDir ?? '', from)
    fs.mkdirSync(path.dirname(asset), { recursive: true })
    fs.writeFileSync(asset, '')
  }
})
afterAll(async () => {
  await app.quit()
  env.dispose()
})

describe('files brought into a project', () => {
  it('copies a font whole, under a name of its own', async () => {
    const font = Buffer.from('\0\x01\0\0 the rest of it', 'latin1')
    const source = file('Größe Bold.TTF', font)
    const add = () => app.run(maker.mutate({ kind: 'addFile', id, path: source, target: 'font' }))
    expect(await add()).toEqual({ success: true, file: 'fonts/Gr_e Bold.ttf' })
    expect(await add()).toEqual({ success: true, file: 'fonts/Gr_e Bold-2.ttf' })
    expect(fs.readFileSync(path.join(dir, 'fonts/Gr_e Bold.ttf'))).toEqual(font)
  })

  it.each([
    ['font', 'page.ttf', '<html>', 'That file is not a font'],
    ['font', 'font.woff', 'wOFF', 'Pick a TTF or OTF font'],
    ['sound', 'notes.txt', 'la la', 'Pick an MP3, OGG, WAV or FLAC file'],
    ['setting', 'page.html', '<html>', 'Pick a PNG, JPEG, GIF, WebP or AVIF'],
    ['setting', 'big.gif', Buffer.alloc(1024 * 1024 + 1), 'Pick a picture of at most 1 MB'],
  ] as const)('refuses as a %s: %s', async (target, name, data, error) => {
    const result = await app.run(
      maker.mutate({ kind: 'addFile', id, path: file(name, data), target }),
    )
    expect(result).toEqual({ success: false, error })
  })

  it('makes an MP4 a picture layer, with the video whole inside its texture', async () => {
    const video = Buffer.concat([
      Buffer.from('\0\0\0\x18ftypmp42', 'latin1'),
      Buffer.alloc(5000, 7),
    ])
    const added = await app.run(
      maker.mutate({ kind: 'addVideo', id, path: file('Sea.mp4', video), width: 320, height: 180 }),
    )
    if (!added.success || !added.project) throw new Error('not added')
    expect(added.project.document.layers.at(-1)).toMatchObject({
      kind: 'image',
      texture: 'sea',
      video: true,
      size: [320, 180],
    })
    const tex = fs.readFileSync(path.join(dir, 'materials/sea.tex'))
    expect(readTexSize(tex)).toEqual({ width: 320, height: 180 })
    // The video flag, and the length and bytes of the file at the end
    expect(tex.readUInt32LE(22) & 0x20).toBe(0x20)
    expect(tex.subarray(-video.length)).toEqual(video)
    expect(tex.readUInt32LE(tex.length - video.length - 4)).toBe(video.length)

    const refused = await app.run(
      maker.mutate({
        kind: 'addVideo',
        id,
        path: file('a.mp4', 'nothing like it'),
        width: 1,
        height: 1,
      }),
    )
    expect(refused).toEqual({ success: false, error: 'Pick an MP4 video' })
  })

  it('writes what pictures show and how sounds play', async () => {
    const { projects } = await app.run(maker.snapshot)
    const document = projects.find((project) => project.id === id)!.document
    const [video] = document.layers
    if (video.kind !== 'image') throw new Error('expected the video')
    const at = { visible: true, origin: [320, 180] as [number, number] }
    const result = await app.run(
      maker.mutate({
        kind: 'save',
        id,
        document: {
          ...document,
          properties: [
            { name: 'photo', type: 'scenetexture', text: 'Photo', value: '' },
            { name: 'open', type: 'usershortcut', text: 'Open', value: '' },
          ],
          layers: [
            { ...video, id: 30, bindings: { texture: 'photo' } },
            { ...video, id: 31 },
            {
              ...at,
              kind: 'solid',
              id: 32,
              name: 'Icon',
              size: [64, 64],
              color: '1 1 1',
              bindings: { texture: { name: 'open', type: 'usershortcut' } },
            },
            {
              ...at,
              kind: 'image',
              id: 33,
              name: 'Blend',
              texture: 'sea',
              size: [10, 10],
              scale: [1, 1],
              effects: [
                {
                  id: 40,
                  effect: 'blend',
                  visible: true,
                  values: {},
                  bindings: { texture_1: { name: '$mediaThumbnail', type: 'system' } },
                },
              ],
            },
            {
              ...at,
              kind: 'sound',
              id: 34,
              name: 'Birds',
              sound: 'sounds/a.ogg',
              more: ['sounds/b.ogg'],
              loop: false,
              pause: [2, 9],
              startSilent: true,
              spatial: { attenuation: 1, near: 0.5 },
              volume: 0.4,
            },
            {
              ...at,
              kind: 'text',
              id: 35,
              name: 'T',
              text: 'T',
              font: MAKER_FONTS[0].value,
              pointSize: 9,
              color: '1 1 1',
            },
          ],
        },
      }),
    )
    expect(result).toMatchObject({ success: true })
    const read = (name: string) => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'))
    const material = (object: { image: string }) => read(read(object.image).material).passes[0]
    const { objects } = read('scene.json')
    // Two layers share the video, and only one takes the user's picture
    expect(material(objects[0])).toMatchObject({ textures: ['sea'], usertextures: ['photo'] })
    expect(material(objects[1])).not.toHaveProperty('usertextures')
    expect(material(objects[2])).toMatchObject({
      textures: ['util/white'],
      usertextures: [{ name: 'open', type: 'usershortcut' }],
    })
    expect(objects[3].effects[0].passes[0].usertextures).toEqual([
      null,
      { name: '$mediaThumbnail', type: 'system' },
    ])
    expect(objects[4]).toMatchObject({
      sound: ['sounds/a.ogg', 'sounds/b.ogg'],
      playbackmode: 'random',
      mintime: 2,
      maxtime: 9,
      startsilent: true,
      spatialization: true,
      mindistance: 0.5,
      volume: 0.4,
    })
  })
})

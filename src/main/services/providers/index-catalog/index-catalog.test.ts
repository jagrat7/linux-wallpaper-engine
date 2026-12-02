import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

const { mockEmit } = vi.hoisted(() => ({ mockEmit: vi.fn() }))

vi.mock('../../invalidation', () => ({ invalidationService: { emit: mockEmit } }))

import { IndexCatalogProvider } from './index-catalog'

// The smallest PNG header: signature, then IHDR with width 1920 and height 1080
const png = () => {
  const buffer = Buffer.alloc(33)
  buffer.writeUInt32BE(0x89504e47, 0)
  buffer.writeUInt32BE(0x0d0a1a0a, 4)
  buffer.writeUInt32BE(13, 8)
  buffer.write('IHDR', 12)
  buffer.writeUInt32BE(1920, 16)
  buffer.writeUInt32BE(1080, 20)
  return buffer
}

let root: string
let folder: string
const remote = { mutate: vi.fn(async () => ({ success: true })) }

/** A dharmx provider reading `folder`. */
const makeProvider = () => new IndexCatalogProvider('dharmx', remote, async () => folder)

const place = async (relative: string, contents: Buffer | string = png()) => {
  await fs.mkdir(path.dirname(path.join(folder, relative)), { recursive: true })
  await fs.writeFile(path.join(folder, relative), contents)
}

beforeEach(async () => {
  vi.clearAllMocks()
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'index-catalog-provider-'))
  folder = path.join(root, 'downloads', 'dharmx')
})

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true })
})

describe('IndexCatalogProvider.query', () => {
  it('lists each downloaded image by its path, with the details saved beside it', async () => {
    await place('anime/beach.png')
    await place(
      '.meta/anime/beach.png.json',
      JSON.stringify({
        title: 'A beach',
        category: 'anime',
        tags: ['anime', 'sea'],
        width: 3840,
        height: 2160,
      }),
    )
    await place('nature/hill.png')
    // Not finished, and not an image
    await place('anime/.next.png.part')
    await place('animated/clip.mp4')

    const provider = makeProvider()
    expect(provider.descriptor.id).toBe('dharmx')
    const wallpapers = (await provider.query()).toSorted((a, b) => a.id.localeCompare(b.id))
    expect(wallpapers.map((wallpaper) => wallpaper.id)).toEqual([
      'anime/beach.png',
      'nature/hill.png',
    ])
    expect(wallpapers[0]).toMatchObject({
      provider: 'dharmx',
      kind: 'image',
      type: 'image',
      title: 'A beach',
      author: 'dharmx',
      tags: ['anime', 'sea'],
      resolution: { width: 3840, height: 2160 },
      path: path.join(folder, 'anime/beach.png'),
      thumbnail: path.join(folder, 'anime/beach.png'),
      installed: true,
    })
    // Without saved details, the name and the image's own header
    expect(wallpapers[1]).toMatchObject({
      title: 'hill',
      author: 'dharmx',
      resolution: { width: 1920, height: 1080 },
      tags: [],
    })
    expect(provider.status()).toEqual({ state: 'ready' })
  })

  it('makes the folder on first read, and sees a download land in it', async () => {
    const provider = makeProvider()
    expect(await provider.query()).toEqual([])
    await expect(fs.stat(folder)).resolves.toBeTruthy()

    await place('nature/.hill.png.part')
    await fs.rename(
      path.join(folder, 'nature/.hill.png.part'),
      path.join(folder, 'nature/hill.png'),
    )
    await vi.waitFor(() => expect(mockEmit).toHaveBeenCalledWith('wallpaper.getWallpapers'), {
      timeout: 3000,
    })
    expect((await provider.query()).map((wallpaper) => wallpaper.id)).toEqual(['nature/hill.png'])
  })

  it('is unavailable when the folder cannot be made', async () => {
    await fs.mkdir(root, { recursive: true })
    await fs.writeFile(path.join(root, 'downloads'), 'a file in the way')
    const provider = makeProvider()
    expect(await provider.query()).toEqual([])
    expect(provider.status().state).toBe('unavailable')
  })
})

describe('IndexCatalogProvider.mutate', () => {
  it('removes a download through its remote', async () => {
    expect(await makeProvider().mutate({ kind: 'remove', id: 'anime/b.png' })).toEqual({
      success: true,
    })
    expect(remote.mutate).toHaveBeenCalledWith({ kind: 'remove', id: 'anime/b.png' })
  })

  it('refuses folder actions', async () => {
    expect(await makeProvider().mutate({ kind: 'add-folder', path: '~/Pictures' })).toEqual({
      success: false,
      error: 'dharmx downloads into a folder the app manages; none can be added or removed',
    })
    expect(remote.mutate).not.toHaveBeenCalled()
  })
})

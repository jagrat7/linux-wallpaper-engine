import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

const { mockEmit } = vi.hoisted(() => ({ mockEmit: vi.fn() }))

vi.mock('../../invalidation', () => ({ invalidationService: { emit: mockEmit } }))
vi.mock('../../settings', () => ({ settingsService: {} }))

import { LocalProvider } from './local'
import { folderToAdd, isImageFile, normalizeFolder } from './local.utils'

// --- Fixture: folders of images on disk ------------------------------------

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lwe-local-'))
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }))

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

let folderCount = 0
/** A new folder holding `files`, each a path relative to it. */
const folderWith = (...files: string[]) => {
  const folder = path.join(tmp, `folder-${folderCount++}`)
  fs.mkdirSync(folder, { recursive: true })
  for (const file of files) {
    fs.mkdirSync(path.dirname(path.join(folder, file)), { recursive: true })
    fs.writeFileSync(path.join(folder, file), png())
  }
  return folder
}

/** A provider reading `folders`, with the list and the trash it writes to. */
const providerFor = (...folders: string[]) => {
  const list = { folders: [...folders] }
  const trash = vi.fn(async (file: string) => fs.rmSync(file))
  const provider = new LocalProvider(
    { read: () => list.folders, write: (next) => (list.folders = next) },
    trash,
  )
  return { provider, list, trash }
}

beforeEach(() => vi.clearAllMocks())

// --- Tests -----------------------------------------------------------------

describe('LocalProvider.query', () => {
  it('lists every image in the folders and below them, by its path', async () => {
    const folder = folderWith('sea.png', 'nested/hills.JPG', 'notes.txt', '.hidden/secret.png')
    const { provider } = providerFor(folder)

    const wallpapers = await provider.query()

    expect(wallpapers.map((wallpaper) => wallpaper.id).toSorted()).toEqual([
      path.join(folder, 'nested/hills.JPG'),
      path.join(folder, 'sea.png'),
    ])
    expect(wallpapers.find((wallpaper) => wallpaper.title === 'sea')).toMatchObject({
      id: path.join(folder, 'sea.png'),
      provider: 'local',
      kind: 'image',
      type: 'image',
      author: path.basename(folder),
      thumbnail: path.join(folder, 'sea.png'),
      path: path.join(folder, 'sea.png'),
      resolution: { width: 1920, height: 1080 },
      installed: true,
    })
  })

  it('lists an image once when two folders hold it', async () => {
    const parent = folderWith('child/one.png')
    const { provider } = providerFor(parent, path.join(parent, 'child'))

    expect(await provider.query()).toHaveLength(1)
  })

  it('remembers its scan until a fresh read', async () => {
    const folder = folderWith('a.png')
    const { provider } = providerFor(folder)
    const first = await provider.query()
    fs.writeFileSync(path.join(folder, 'b.png'), png())

    expect(await provider.query()).toBe(first)
    expect(await provider.query({ fresh: true })).toHaveLength(2)
  })
})

describe('LocalProvider.status', () => {
  it('is unavailable with no folders', () => {
    expect(providerFor().provider.status()).toEqual({
      state: 'unavailable',
      message: 'No folders added yet',
    })
  })

  it('names a folder it cannot read, and is unavailable when it can read none', async () => {
    const folder = folderWith('a.png')
    const gone = path.join(tmp, 'gone')
    const some = providerFor(folder, gone).provider
    const none = providerFor(gone).provider
    await Promise.all([some.query(), none.query()])

    expect(some.status()).toEqual({ state: 'ready', message: `Cannot read ${gone}` })
    expect(none.status()).toEqual({ state: 'unavailable', message: `Cannot read ${gone}` })
  })
})

describe('LocalProvider.mutate', () => {
  it('adds a folder, and announces the library changed', async () => {
    const folder = folderWith('a.png')
    const { provider, list } = providerFor()
    await provider.query()

    expect(await provider.mutate({ kind: 'add-folder', path: `${folder}/` })).toEqual({
      success: true,
    })
    expect(list.folders).toEqual([folder])
    expect(mockEmit).toHaveBeenCalledWith('wallpaper.getWallpapers')
    expect(await provider.query()).toHaveLength(1)
  })

  it('adds the folder a file is in', async () => {
    const folder = folderWith('a.png')
    const { provider, list } = providerFor()

    await provider.mutate({ kind: 'add-folder', path: path.join(folder, 'a.png') })

    expect(list.folders).toEqual([folder])
  })

  it('adds a folder already in the list only once', async () => {
    const folder = folderWith()
    const { provider, list } = providerFor(folder)

    expect(await provider.mutate({ kind: 'add-folder', path: folder })).toEqual({ success: true })
    expect(list.folders).toEqual([folder])
  })

  it('refuses a path that is not there or not absolute', async () => {
    const { provider, list } = providerFor()

    expect(
      await provider.mutate({ kind: 'add-folder', path: path.join(tmp, 'missing') }),
    ).toMatchObject({ success: false })
    expect(await provider.mutate({ kind: 'add-folder', path: 'Pictures' })).toMatchObject({
      success: false,
    })
    expect(list.folders).toEqual([])
  })

  it('removes a folder, which drops its images and leaves its files', async () => {
    const kept = folderWith('kept.png')
    const removed = folderWith('removed.png')
    const { provider, list } = providerFor(kept, removed)
    await provider.query()

    expect(await provider.mutate({ kind: 'remove-folder', path: removed })).toEqual({
      success: true,
    })
    expect(list.folders).toEqual([kept])
    expect((await provider.query()).map((wallpaper) => wallpaper.title)).toEqual(['kept'])
    expect(fs.existsSync(path.join(removed, 'removed.png'))).toBe(true)
    expect(mockEmit).toHaveBeenCalledWith('wallpaper.getWallpapers')
  })

  it('refuses to remove a folder that is not in the list', async () => {
    expect(
      await providerFor().provider.mutate({ kind: 'remove-folder', path: '/nowhere' }),
    ).toEqual({ success: false, error: '/nowhere is not one of the local folders' })
  })

  it('moves an image the scan found to the trash', async () => {
    const folder = folderWith('a.png', 'b.png')
    const { provider, trash } = providerFor(folder)
    const id = path.join(folder, 'a.png')

    expect(await provider.mutate({ kind: 'remove', id })).toEqual({ success: true })
    expect(trash).toHaveBeenCalledWith(id)
    expect((await provider.query()).map((wallpaper) => wallpaper.title)).toEqual(['b'])
  })

  it('never trashes a file outside its folders', async () => {
    const { provider, trash } = providerFor(folderWith('a.png'))
    const outside = path.join(folderWith('other.png'), 'other.png')

    expect(await provider.mutate({ kind: 'remove', id: outside })).toEqual({
      success: false,
      error: 'This image is not in a folder the app reads',
    })
    expect(trash).not.toHaveBeenCalled()
  })

  it('says why the trash failed', async () => {
    const folder = folderWith('a.png')
    const { provider, trash } = providerFor(folder)
    trash.mockRejectedValueOnce(new Error('No trash on this drive'))

    expect(await provider.mutate({ kind: 'remove', id: path.join(folder, 'a.png') })).toEqual({
      success: false,
      error: 'No trash on this drive',
    })
  })
})

describe('LocalProvider watching', () => {
  it('drops its scan and announces the library changed when a folder changes', async () => {
    const folder = folderWith('a.png')
    const { provider } = providerFor(folder)
    await provider.query()

    fs.writeFileSync(path.join(folder, 'b.png'), png())

    // Its remembered scan holds one image until the watcher drops it
    await vi.waitFor(async () => expect(await provider.query()).toHaveLength(2), {
      timeout: 3000,
    })
    expect(mockEmit).toHaveBeenCalledWith('wallpaper.getWallpapers')
  })
})

describe('local utils', () => {
  it('knows image files by extension, ignoring case', () => {
    expect(['a.jpg', 'b.JPEG', 'c.png', 'd.bmp', 'e.gif'].every(isImageFile)).toBe(true)
    expect(['a.webp', 'b.txt', 'png'].some(isImageFile)).toBe(false)
  })

  it('normalizes a folder to an absolute path without a trailing slash', () => {
    expect(normalizeFolder(' /a/b/../c/ ')).toBe('/a/c')
    expect(normalizeFolder('~/Pictures')).toBe(path.join(process.env.HOME ?? '', 'Pictures'))
  })

  it('adds a folder for a folder, and the folder a file is in for a file', async () => {
    const folder = folderWith('a.png')

    expect(await folderToAdd(folder)).toEqual({ folder })
    expect(await folderToAdd(path.join(folder, 'a.png'))).toEqual({ folder })
  })
})

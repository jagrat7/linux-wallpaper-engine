import * as fs from 'node:fs'
import * as path from 'node:path'
import fc from 'fast-check'
import { afterAll, describe, expect, it } from 'vite-plus/test'
import { IMAGE_FILE_EXTENSIONS } from '@wallpaperx/contracts/wallpaper'
import { anyTitle, params } from '#test/helpers/arbitraries'
import { createTestEnv } from '#test/helpers/test-env'
import { isImageFile } from '../../../utils/host'
import { folderToAdd, normalizeFolder, readFolders } from './local.utils'

// The local provider's pure steps. The machine gives `~` a HOME of its own and a
// folder to put files in.

const env = createTestEnv()
afterAll(() => env.dispose())

const PICTURES = path.join(env.home, 'Pictures')
fs.mkdirSync(path.join(PICTURES, 'nested'), { recursive: true })
fs.writeFileSync(path.join(PICTURES, 'sea.png'), '')
fs.writeFileSync(path.join(PICTURES, 'nested', 'hills.png'), '')
// Root reads any file, so only another user has one it cannot read
const isRoot = process.getuid?.() === 0
fs.writeFileSync(path.join(PICTURES, 'locked.png'), '', { mode: 0o000 })

/** A file or folder name without a slash. */
const segment = anyTitle.filter((name) => !name.includes('/') && !name.includes('\0'))

describe('isImageFile', () => {
  it('knows image files by extension, ignoring case', () => {
    expect(['a.jpg', 'b.JPEG', 'c.png', 'd.bmp', 'e.gif', 'f.WebP'].every(isImageFile)).toBe(true)
    expect(['a.svg', 'b.txt', 'png', '.png~', 'c.webp~'].some(isImageFile)).toBe(false)
  })

  it('takes any name with an image extension in any case, and only those', () => {
    fc.assert(
      fc.property(
        segment,
        fc.constantFrom(...IMAGE_FILE_EXTENSIONS, '.webp', '.txt', '.png~', '.jpg.txt'),
        fc.boolean(),
        (stem, extension, upper) => {
          const name = stem + (upper ? extension.toUpperCase() : extension)
          expect(isImageFile(name)).toBe(IMAGE_FILE_EXTENSIONS.some((known) => known === extension))
        },
      ),
      params(200),
    )
  })
})

describe('normalizeFolder', () => {
  it('gives an absolute path without a trailing slash, with `~` the HOME', () => {
    expect(normalizeFolder('/a/b/../c/')).toBe('/a/c')
    expect(normalizeFolder('/a/ends in a space /')).toBe('/a/ends in a space ')
    expect(normalizeFolder('~/Pictures/')).toBe(PICTURES)
    expect(normalizeFolder('~')).toBe(env.home)
  })

  it('is absolute, has no trailing slash and gives the same path again', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('/', '~/', '~'),
        fc.array(fc.oneof(segment, fc.constantFrom('.', '..', '')), { maxLength: 5 }),
        fc.constantFrom('', '/', ' '),
        (start, segments, end) => {
          const folder = normalizeFolder(start + segments.join('/') + end)
          expect(path.isAbsolute(folder)).toBe(true)
          expect(folder === '/' || !folder.endsWith('/')).toBe(true)
          expect(normalizeFolder(folder)).toBe(folder)
        },
      ),
      params(200),
    )
  })
})

describe('folderToAdd', () => {
  it('adds a folder for a folder, and the folder a file is in for a file', async () => {
    expect(await folderToAdd(PICTURES)).toEqual({ folder: PICTURES })
    expect(await folderToAdd('~/Pictures/nested/')).toEqual({
      folder: path.join(PICTURES, 'nested'),
    })
    expect(await folderToAdd(path.join(PICTURES, 'sea.png'))).toEqual({ folder: PICTURES })
  })

  it('refuses a relative path and a path with nothing there', async () => {
    expect(await folderToAdd('Pictures')).toEqual({
      error: 'Use a full path, such as ~/Pictures: Pictures',
    })
    expect(await folderToAdd(` ${PICTURES}`)).toEqual({
      error: `Use a full path, such as ~/Pictures:  ${PICTURES}`,
    })
    expect(await folderToAdd('~/missing')).toEqual({
      error: `Nothing is at ${path.join(env.home, 'missing')}`,
    })
  })
})

describe('readFolders', () => {
  it('lists an image under two added folders once, skips one the user cannot read, and names a folder it cannot read', async () => {
    const missing = path.join(env.home, 'gone')
    const { wallpapers, read, ...rest } = await readFolders([
      PICTURES,
      path.join(PICTURES, 'nested'),
      missing,
    ])

    expect(wallpapers.map(({ id }) => id).toSorted()).toEqual([
      ...(isRoot ? [path.join(PICTURES, 'locked.png')] : []),
      path.join(PICTURES, 'nested', 'hills.png'),
      path.join(PICTURES, 'sea.png'),
    ])
    expect(rest.missing).toEqual([missing])
    expect(read.toSorted()).toEqual([PICTURES, path.join(PICTURES, 'nested')])
  })
})

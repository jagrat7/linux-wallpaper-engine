import * as fs from 'node:fs'
import * as path from 'node:path'
import fc from 'fast-check'
import { afterAll, describe, expect, it } from 'vite-plus/test'
import { WALLHAVEN_META_FOLDER } from '@wallpaperx/contracts/wallhaven'
import { params } from '#test/helpers/arbitraries'
import { createTestEnv } from '#test/helpers/test-env'
import { readDownloads } from './wallhaven.utils'

// What the Wallhaven provider lists from the download folder, on real files in
// the test machine's HOME. A download landing through the remote, and the
// watcher, are in remotes/wallhaven/wallhaven.test.ts.

const env = createTestEnv()
afterAll(() => env.dispose())

let runs = 0
const freshFolder = () => {
  const folder = path.join(env.home, 'downloads', String(runs++))
  fs.mkdirSync(path.join(folder, WALLHAVEN_META_FOLDER), { recursive: true })
  return folder
}

/** A PNG header that says `width` x `height`, which is all the scan reads. */
const png = (width: number, height: number) => {
  const buffer = Buffer.alloc(33)
  buffer.writeUInt32BE(0x89504e47, 0)
  buffer.writeUInt32BE(0x0d0a1a0a, 4)
  buffer.writeUInt32BE(13, 8)
  buffer.write('IHDR', 12)
  buffer.writeUInt32BE(width, 16)
  buffer.writeUInt32BE(height, 20)
  return buffer
}

describe('readDownloads', () => {
  it('names a download by the tags and uploader saved beside it, with the file as its own thumbnail', async () => {
    const folder = freshFolder()
    const file = path.join(folder, 'wallhaven-9oe8yd.png')
    fs.writeFileSync(file, 'image')
    fs.writeFileSync(
      path.join(folder, WALLHAVEN_META_FOLDER, '9oe8yd.json'),
      JSON.stringify({
        id: '9oe8yd',
        url: 'https://wallhaven.cc/w/9oe8yd',
        uploader: 'jrmnt',
        purity: 'sfw',
        width: 3840,
        height: 1634,
        tags: ['Léa Pinto', 'Goat (movie)', 'digital art', 'movie poster'],
      }),
    )
    const [wallpaper] = await readDownloads(folder)
    expect(wallpaper).toEqual({
      id: '9oe8yd',
      provider: 'wallhaven',
      kind: 'image',
      type: 'image',
      title: 'Léa Pinto, Goat (movie), digital art',
      author: 'jrmnt',
      ageRating: 'g',
      thumbnail: file,
      resolution: { width: 3840, height: 1634, label: '3840 x 1634' },
      fileSize: 5,
      dateAdded: fs.statSync(file).mtimeMs,
      tags: ['Léa Pinto', 'Goat (movie)', 'digital art', 'movie poster'],
      installed: true,
      path: file,
    })
  })

  it('lists exactly the finished downloads, by id, whatever else is in the folder or its details say', async () => {
    const otherName = fc.constantFrom(
      'holiday.jpg',
      '.wallhaven-abc123.jpg.part',
      'wallhaven-abc123.webp',
      'wallhaven-.jpg',
      'wallhaven-ab_c.png',
      'wallhaven-abc123.jpg~',
    )
    const meta = fc.constantFrom('none', 'corrupt', 'wrong-shape', 'good')
    await fc.assert(
      fc.asyncProperty(
        fc.uniqueArray(
          fc.record({
            id: fc.stringMatching(/^[a-z0-9]{1,16}$/),
            extension: fc.constantFrom('jpg', 'jpeg', 'png', 'PNG'),
            meta,
          }),
          { maxLength: 6, selector: (entry) => entry.id },
        ),
        fc.uniqueArray(otherName, { maxLength: 4 }),
        async (downloads, others) => {
          const folder = freshFolder()
          for (const name of others) fs.writeFileSync(path.join(folder, name), 'x')
          // A folder named like a download is not one
          fs.mkdirSync(path.join(folder, 'wallhaven-zzzzzz.jpg'))
          for (const { id, extension, meta: details } of downloads) {
            fs.writeFileSync(path.join(folder, `wallhaven-${id}.${extension}`), png(800, 600))
            const metaFile = path.join(folder, WALLHAVEN_META_FOLDER, `${id}.json`)
            if (details === 'corrupt') fs.writeFileSync(metaFile, '{"id":')
            if (details === 'wrong-shape') fs.writeFileSync(metaFile, '{"tags":"nature"}')
            if (details === 'good') {
              fs.writeFileSync(
                metaFile,
                JSON.stringify({ id, url: '', width: 1920, height: 1080, tags: [] }),
              )
            }
          }

          const listed = await readDownloads(folder)
          expect(listed.map((wallpaper) => wallpaper.id).toSorted()).toEqual(
            downloads.map(({ id }) => id).toSorted(),
          )
          for (const wallpaper of listed) {
            const download = downloads.find(({ id }) => id === wallpaper.id)
            expect(wallpaper.title).toBe(`Wallhaven ${wallpaper.id}`)
            expect(wallpaper.author).toBe('Wallhaven')
            expect(wallpaper.thumbnail).toBe(wallpaper.path)
            // The details' size when they are readable, else the image's own header
            expect(wallpaper.resolution).toEqual(
              download?.meta === 'good'
                ? { width: 1920, height: 1080, label: '1920 x 1080' }
                : { width: 800, height: 600, label: '800 x 600' },
            )
          }
        },
      ),
      params(40),
    )
  })

  it('lists none when the folder is not there yet', async () => {
    expect(await readDownloads(path.join(env.home, 'missing'))).toEqual([])
  })
})

import * as fs from 'node:fs'
import * as path from 'node:path'
import fc from 'fast-check'
import { afterAll, describe, expect, it } from 'vite-plus/test'
import { INDEX_CATALOG_META_FOLDER } from '@wallpaperx/contracts/index-catalog'
import { params } from '#test/helpers/arbitraries'
import { createTestEnv } from '#test/helpers/test-env'
import { readCatalogDownloads } from './index-catalog.utils'

// What an index catalog's provider lists from its download folder, and which
// folders it read for the watcher, on real files in the test machine's HOME.
// Downloads landing through the remote, and the watcher itself, are in
// remotes/index-catalog/index-catalog.test.ts.

const env = createTestEnv()
afterAll(() => env.dispose())

let runs = 0
const freshFolder = () => path.join(env.home, 'downloads', String(runs++))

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

const visible = fc.constantFrom('anime', 'dark', 'blue', '日本 夜', 'a b', 'x.jpg')
const hidden = fc.constantFrom('.meta', '.cache', '.git')
const imageName = fc.constantFrom('a.png', 'b c.JPG', '夜.gif', 'd.jpeg', 'e.bmp', 'f.webp')
const otherName = fc.constantFrom('clip.mp4', 'f.svg', '.g.png.part', '.h.png', 'notes.txt')

/** A folder tree: each node is a file or a folder, by name, below the download folder. */
type Tree = { [name: string]: Tree | 'image' | 'other' }
const tree: fc.Arbitrary<Tree> = fc.letrec<{ tree: Tree }>((tie) => ({
  tree: fc
    .array(
      fc.oneof(
        { maxDepth: 4, depthIdentifier: 'tree' },
        fc.tuple(imageName, fc.constant<'image'>('image')),
        fc.tuple(otherName, fc.constant<'other'>('other')),
        fc.tuple(fc.oneof(visible, hidden), tie('tree')),
      ),
      { maxLength: 4, depthIdentifier: 'tree' },
    )
    .map((entries) => Object.fromEntries(entries)),
})).tree

/** Writes `node` under `folder`; answers the images and folders the scan should find. */
const write = (folder: string, node: Tree, under: string[] = [], seen = true) => {
  const images: string[] = []
  const folders: string[] = seen ? [folder] : []
  fs.mkdirSync(folder, { recursive: true })
  for (const [name, child] of Object.entries(node)) {
    const file = path.join(folder, name)
    const id = [...under, name].join('/')
    if (child === 'image') {
      fs.writeFileSync(file, png(640, 480))
      if (seen) images.push(id)
    } else if (child === 'other') {
      fs.writeFileSync(file, 'x')
    } else {
      const found = write(file, child, [...under, name], seen && !name.startsWith('.'))
      images.push(...found.images)
      folders.push(...found.folders)
    }
  }
  return { images, folders }
}

describe('readCatalogDownloads', () => {
  it('lists exactly the images outside hidden files and folders, and gives every folder it read to watch', async () => {
    await fc.assert(
      fc.asyncProperty(tree, async (node) => {
        const folder = freshFolder()
        const { images, folders } = write(folder, node)
        const { wallpapers, read } = await readCatalogDownloads(folder, 'dharmx', 'dharmx')
        expect(wallpapers.map(({ id }) => id).toSorted()).toEqual(images.toSorted())
        expect(read.toSorted()).toEqual(folders.toSorted())
        for (const wallpaper of wallpapers) {
          expect(wallpaper).toMatchObject({
            provider: 'dharmx',
            author: 'dharmx',
            kind: 'image',
            path: path.join(folder, wallpaper.id),
            thumbnail: path.join(folder, wallpaper.id),
            resolution: { width: 640, height: 480, label: '640 x 480' },
            tags: [],
          })
        }
      }),
      params(40),
    )
  })

  it('names a download by the details saved beside it, and by its file name when those are unreadable', async () => {
    const meta = fc.constantFrom('none', 'corrupt', 'wrong-shape', 'good')
    await fc.assert(
      fc.asyncProperty(meta, async (details) => {
        const folder = freshFolder()
        const id = 'nature/a hill.png'
        fs.mkdirSync(path.join(folder, 'nature'), { recursive: true })
        fs.writeFileSync(path.join(folder, id), png(800, 600))
        const metaFile = path.join(folder, INDEX_CATALOG_META_FOLDER, `${id}.json`)
        fs.mkdirSync(path.dirname(metaFile), { recursive: true })
        if (details === 'corrupt') fs.writeFileSync(metaFile, '{"title":')
        if (details === 'wrong-shape') fs.writeFileSync(metaFile, '{"title":3,"tags":"hill"}')
        if (details === 'good') {
          fs.writeFileSync(
            metaFile,
            JSON.stringify({
              title: 'A Hill at Dawn',
              category: 'nature',
              tags: ['hill', 'nature'],
              width: 3840,
              height: 2160,
            }),
          )
        }

        const { wallpapers } = await readCatalogDownloads(folder, 'bjarneo', 'bjarneo')
        expect(wallpapers).toHaveLength(1)
        expect(wallpapers[0]).toMatchObject(
          details === 'good'
            ? {
                id,
                title: 'A Hill at Dawn',
                tags: ['nature', 'hill'],
                resolution: { width: 3840, height: 2160, label: '3840 x 2160' },
              }
            : {
                id,
                title: 'a hill',
                tags: [],
                resolution: { width: 800, height: 600, label: '800 x 600' },
              },
        )
      }),
      params(8),
    )
  })

  it('reads an image whose path has 12 parts, and none deeper', async () => {
    const folder = freshFolder()
    const folders = Array.from({ length: 12 }, (_, index) => `f${index + 1}`)
    for (const depth of [11, 12]) {
      const dir = path.join(folder, ...folders.slice(0, depth))
      fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(path.join(dir, 'deep.png'), png(10, 10))
    }
    const { wallpapers, read } = await readCatalogDownloads(folder, 'dharmx', 'dharmx')
    expect(wallpapers.map(({ id }) => id)).toEqual([
      [...folders.slice(0, 11), 'deep.png'].join('/'),
    ])
    expect(read).toHaveLength(12)
  })

  it('lists none and reads no folder when the folder is not there yet', async () => {
    expect(await readCatalogDownloads(path.join(env.home, 'missing'), 'dharmx', 'dharmx')).toEqual({
      wallpapers: [],
      read: [],
    })
  })
})

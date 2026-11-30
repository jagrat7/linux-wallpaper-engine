import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

const { mockEmit, mockRemoteMutate } = vi.hoisted(() => ({
  mockEmit: vi.fn(),
  mockRemoteMutate: vi.fn(async () => ({ success: true })),
}))

vi.mock('../../invalidation', () => ({ invalidationService: { emit: mockEmit } }))
vi.mock('../../remotes/remote', () => ({ wallhavenRemote: { mutate: mockRemoteMutate } }))

import { WallhavenProvider } from './wallhaven'

describe('WallhavenProvider', () => {
  let root: string
  let folder: string

  beforeEach(async () => {
    vi.clearAllMocks()
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'wallhaven-provider-'))
    folder = path.join(root, 'downloads', 'wallhaven')
    await fs.mkdir(folder, { recursive: true })
  })

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true })
  })

  it('sees a finished download land in the folder and announces it', async () => {
    const provider = new WallhavenProvider(() => folder)
    expect(await provider.query()).toEqual([])
    expect(provider.status()).toEqual({ state: 'ready' })

    // A part file is not a wallpaper yet; the rename is what lands it
    await fs.writeFile(path.join(folder, '.wallhaven-abc123.jpg.part'), 'partial')
    await fs.rename(
      path.join(folder, '.wallhaven-abc123.jpg.part'),
      path.join(folder, 'wallhaven-abc123.jpg'),
    )

    await vi.waitFor(() => expect(mockEmit).toHaveBeenCalledWith('wallpaper.getWallpapers'), {
      timeout: 3000,
    })
    expect(await provider.query()).toMatchObject([
      { id: 'abc123', provider: 'wallhaven', kind: 'image', title: 'Wallhaven abc123' },
    ])
  })

  it('names a download by the tags and uploader saved beside it', async () => {
    await fs.mkdir(path.join(folder, '.meta'), { recursive: true })
    await fs.writeFile(path.join(folder, 'wallhaven-9oe8yd.png'), 'image')
    await fs.writeFile(
      path.join(folder, '.meta', '9oe8yd.json'),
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
    // Not a Wallhaven download: skipped
    await fs.writeFile(path.join(folder, 'holiday.jpg'), 'image')

    const file = path.join(folder, 'wallhaven-9oe8yd.png')
    expect(await new WallhavenProvider(() => folder).query()).toEqual([
      {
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
        dateAdded: expect.any(Number),
        tags: ['Léa Pinto', 'Goat (movie)', 'digital art', 'movie poster'],
        installed: true,
        path: file,
      },
    ])
  })

  it('takes a wallpaper out through the Wallhaven remote', async () => {
    const provider = new WallhavenProvider(() => folder)
    await provider.mutate({ kind: 'remove', id: 'abc123' })
    expect(mockRemoteMutate).toHaveBeenCalledWith({ kind: 'remove', id: 'abc123' })
  })
})

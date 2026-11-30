import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { DEFAULT_GIT_REPOSITORIES, type GitRepository } from '@wallpaperx/contracts/git'

const { mockEmit, mockRemoteMutate } = vi.hoisted(() => ({
  mockEmit: vi.fn(),
  mockRemoteMutate: vi.fn(async () => ({ success: true })),
}))

vi.mock('../../invalidation', () => ({ invalidationService: { emit: mockEmit } }))
vi.mock('../../remotes/remote', () => ({ gitRemote: { mutate: mockRemoteMutate } }))
vi.mock('../../settings', () => ({ settingsService: {} }))

import { GitProvider } from './git'
import { normalizeRepositorySlug } from './git.utils'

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

/** A provider reading `folder`, with the repository list it writes to. */
const providerWith = (repositories: readonly GitRepository[] = DEFAULT_GIT_REPOSITORIES) => {
  const list = { repositories: [...repositories] }
  const provider = new GitProvider(async () => folder, {
    read: () => list.repositories,
    write: (next) => (list.repositories = next),
  })
  return { provider, list }
}

const place = async (relative: string, contents: Buffer | string = png()) => {
  await fs.mkdir(path.dirname(path.join(folder, relative)), { recursive: true })
  await fs.writeFile(path.join(folder, relative), contents)
}

beforeEach(async () => {
  vi.clearAllMocks()
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'git-provider-'))
  folder = path.join(root, 'downloads', 'git')
})

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true })
})

describe('GitProvider.query', () => {
  it('lists each downloaded image by its repository and path, with the details saved beside it', async () => {
    await place('dharmx/walls/anime/beach.png')
    await place(
      '.meta/dharmx/walls/anime/beach.png.json',
      JSON.stringify({
        title: 'A beach',
        category: 'anime',
        tags: ['anime', 'sea'],
        width: 3840,
        height: 2160,
      }),
    )
    await place('bjarneo/wallpapers/dark/blue/1920x1080_sea.png')
    // Not finished, not an image, and not inside a repository
    await place('dharmx/walls/anime/.next.png.part')
    await place('dharmx/walls/animated/clip.mp4')
    await place('stray.png')

    const { provider } = providerWith()
    const wallpapers = (await provider.query()).toSorted((a, b) => a.id.localeCompare(b.id))
    expect(wallpapers.map((wallpaper) => wallpaper.id)).toEqual([
      'bjarneo/wallpapers/dark/blue/1920x1080_sea.png',
      'dharmx/walls/anime/beach.png',
    ])
    expect(wallpapers[1]).toMatchObject({
      provider: 'git',
      kind: 'image',
      type: 'image',
      title: 'A beach',
      author: 'dharmx/walls',
      tags: ['anime', 'sea'],
      resolution: { width: 3840, height: 2160 },
      path: path.join(folder, 'dharmx/walls/anime/beach.png'),
      thumbnail: path.join(folder, 'dharmx/walls/anime/beach.png'),
      installed: true,
    })
    // Without saved details, the name and the image's own header
    expect(wallpapers[0]).toMatchObject({
      title: '1920x1080_sea',
      author: 'bjarneo/wallpapers',
      resolution: { width: 1920, height: 1080 },
      tags: [],
    })
    expect(provider.status()).toEqual({ state: 'ready' })
  })

  it('makes the folder on first read, and sees a download land in it', async () => {
    const { provider } = providerWith()
    expect(await provider.query()).toEqual([])
    await expect(fs.stat(folder)).resolves.toBeTruthy()

    await place('dharmx/walls/nature/.hill.png.part')
    await fs.rename(
      path.join(folder, 'dharmx/walls/nature/.hill.png.part'),
      path.join(folder, 'dharmx/walls/nature/hill.png'),
    )
    await vi.waitFor(() => expect(mockEmit).toHaveBeenCalledWith('wallpaper.getWallpapers'), {
      timeout: 3000,
    })
    expect((await provider.query()).map((wallpaper) => wallpaper.id)).toEqual([
      'dharmx/walls/nature/hill.png',
    ])
  })

  it('is unavailable when the folder cannot be made', async () => {
    await fs.mkdir(root, { recursive: true })
    await fs.writeFile(path.join(root, 'downloads'), 'a file in the way')
    const { provider } = providerWith()
    expect(await provider.query()).toEqual([])
    expect(provider.status().state).toBe('unavailable')
  })
})

describe('GitProvider.mutate', () => {
  it('removes a download through the git remote', async () => {
    const { provider } = providerWith()
    expect(await provider.mutate({ kind: 'remove', id: 'dharmx/walls/a/b.png' })).toEqual({
      success: true,
    })
    expect(mockRemoteMutate).toHaveBeenCalledWith({ kind: 'remove', id: 'dharmx/walls/a/b.png' })
  })

  it('adds a repository by its slug or address, once', async () => {
    const { provider, list } = providerWith([])
    expect(
      await provider.mutate({
        kind: 'add-repository',
        slug: 'https://github.com/someone/walls.git',
      }),
    ).toEqual({ success: true })
    expect(await provider.mutate({ kind: 'add-repository', slug: 'Someone/Walls' })).toEqual({
      success: true,
    })
    expect(list.repositories).toEqual([{ slug: 'someone/walls' }])
    expect(mockEmit).toHaveBeenCalledWith('remote.controls')
    expect(mockEmit).toHaveBeenCalledWith('remote.status')
  })

  it('removes a repository and keeps the others', async () => {
    const { provider, list } = providerWith()
    expect(await provider.mutate({ kind: 'remove-repository', slug: 'dharmx/walls' })).toEqual({
      success: true,
    })
    expect(list.repositories.map((repository) => repository.slug)).toEqual(['bjarneo/wallpapers'])
    expect(await provider.mutate({ kind: 'remove-repository', slug: 'dharmx/walls' })).toEqual({
      success: false,
      error: 'dharmx/walls is not one of your git repositories',
    })
  })

  it('refuses a slug that is not one, and folder actions', async () => {
    const { provider, list } = providerWith([])
    expect(await provider.mutate({ kind: 'add-repository', slug: '../etc' })).toMatchObject({
      success: false,
    })
    expect(await provider.mutate({ kind: 'add-folder', path: '~/Pictures' })).toMatchObject({
      success: false,
    })
    expect(list.repositories).toEqual([])
  })
})

describe('normalizeRepositorySlug', () => {
  it.each([
    ['dharmx/walls', 'dharmx/walls'],
    [' dharmx/walls/ ', 'dharmx/walls'],
    ['https://github.com/bjarneo/wallpapers', 'bjarneo/wallpapers'],
    ['github.com/bjarneo/wallpapers.git', 'bjarneo/wallpapers'],
    ['https://gitlab.com/a/b', null],
    ['walls', null],
    ['a/b/c', null],
    ['../x', null],
  ])('%s → %s', (input, slug) => {
    expect(normalizeRepositorySlug(input)).toBe(slug)
  })
})

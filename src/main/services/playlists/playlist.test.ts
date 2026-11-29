import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { Effect } from 'effect'
import * as SqlClient from 'effect/sql/SqlClient'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { DEFAULT_PLAYLIST_SETTINGS, type PlaylistDraft } from '../../../shared/contracts/playlist'
import { appMigrations, databaseService } from '../database/database'
import { playlistService } from './playlist'

vi.mock('../settings', () => ({ settingsService: {} }))

const exec = <A extends object = Record<string, unknown>>(statement: string) =>
  databaseService.run(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      return yield* sql.unsafe<A>(statement)
    }),
  )

// Wallpapers the library saved, as a scan leaves them: on disk with a folder
const saveWallpapers = (...ids: string[]) =>
  exec(
    `INSERT INTO wallpapers (id, provider, provider_item_id, kind, path, on_disk) VALUES ${ids
      .map((id) => `('steam:${id}', 'steam', '${id}', 'wallpaper-engine', '/library/${id}', 1)`)
      .join(', ')}`,
  )

const draft = (overrides: Partial<PlaylistDraft> = {}): PlaylistDraft => ({
  name: 'Evenings',
  items: ['steam:1', 'steam:2'],
  settings: { ...DEFAULT_PLAYLIST_SETTINGS, delay: 30 },
  ...overrides,
})

// Creates `playlist` and resolves to its id
const create = async (playlist = draft()) => {
  const result = await playlistService.createPlaylist(playlist)
  expect(result.success).toBe(true)
  return result.id ?? ''
}

let tmpDir: string

beforeEach(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lwe-playlists-'))
  await databaseService.open({ filename: ':memory:', migrations: appMigrations(tmpDir) })
  await saveWallpapers('1', '2', '3')
})

afterEach(async () => {
  await databaseService.close()
  fs.rmSync(tmpDir, { recursive: true, force: true })
  vi.restoreAllMocks()
})

describe('playlistService', () => {
  it('creates a playlist with an id, its settings and its items in order', async () => {
    const id = await create(
      draft({
        items: ['steam:2', 'steam:1', 'steam:2'],
        settings: {
          ...DEFAULT_PLAYLIST_SETTINGS,
          delay: 90,
          timeunit: 'hours',
          order: 'random',
          overrides: { volume: 20, disableMouse: true },
        },
      }),
    )

    expect(await playlistService.getPlaylist({ id })).toEqual({
      id,
      name: 'Evenings',
      items: ['steam:2', 'steam:1', 'steam:2'],
      settings: {
        ...DEFAULT_PLAYLIST_SETTINGS,
        delay: 90,
        timeunit: 'hours',
        order: 'random',
        overrides: { volume: 20, disableMouse: true },
      },
      updatedAt: expect.any(Number),
    })
    expect(await playlistService.getPlaylist({ name: 'Evenings' })).toMatchObject({ id })
    expect(await playlistService.getPlaylists()).toHaveLength(1)
  })

  it('renames, reorders, adds and removes items, and changes settings, keeping its id', async () => {
    const id = await create()

    const result = await playlistService.updatePlaylist(
      id,
      draft({
        name: 'Nights',
        items: ['steam:3', 'steam:2'],
        settings: { ...DEFAULT_PLAYLIST_SETTINGS, delay: 5, updateonpause: true },
      }),
    )

    expect(result).toEqual({ success: true })
    expect(await playlistService.getPlaylist({ id })).toMatchObject({
      id,
      name: 'Nights',
      items: ['steam:3', 'steam:2'],
      settings: { delay: 5, updateonpause: true },
    })
    expect(await playlistService.getPlaylist({ name: 'Evenings' })).toBeNull()
  })

  it('deletes a playlist and its items', async () => {
    const id = await create()

    expect(await playlistService.deletePlaylist(id)).toEqual({ success: true })

    expect(await playlistService.getPlaylists()).toEqual([])
    expect(await exec('SELECT * FROM playlist_items')).toEqual([])
    expect(await playlistService.deletePlaylist(id)).toEqual({
      success: false,
      error: 'Playlist not found',
    })
  })

  it('keeps the place of an item whose files are gone, through an edit', async () => {
    const id = await create(draft({ items: ['steam:1', 'steam:2', 'steam:3'] }))
    await exec(`UPDATE wallpapers SET on_disk = 0 WHERE id = 'steam:2'`)

    expect((await playlistService.getPlaylist({ id }))?.items).toEqual([
      'steam:1',
      'steam:2',
      'steam:3',
    ])
    await playlistService.updatePlaylist(id, draft({ items: ['steam:2', 'steam:3'] }))
    expect((await playlistService.getPlaylist({ id }))?.items).toEqual(['steam:2', 'steam:3'])
  })

  it('refuses a name another playlist has', async () => {
    const first = await create()
    await create(draft({ name: 'Nights' }))

    const taken = { success: false, error: 'A playlist with this name already exists' }
    expect(await playlistService.createPlaylist(draft())).toEqual(taken)
    expect(await playlistService.updatePlaylist(first, draft({ name: 'Nights' }))).toEqual(taken)
    expect(await playlistService.getPlaylists()).toHaveLength(2)
  })

  it('refuses a wallpaper the library does not know, and changes nothing', async () => {
    const id = await create()

    expect(await playlistService.updatePlaylist(id, draft({ items: ['steam:9'] }))).toEqual({
      success: false,
      error: 'Wallpaper not in the library: steam:9',
    })
    expect((await playlistService.getPlaylist({ id }))?.items).toEqual(['steam:1', 'steam:2'])
  })

  it('refuses to update a playlist that is gone', async () => {
    expect(await playlistService.updatePlaylist('gone', draft())).toEqual({
      success: false,
      error: 'Playlist not found',
    })
  })

  it('records a start, shuffling a random playlist but not a sequential one', async () => {
    const items = Array.from({ length: 30 }, (_, index) => `steam:${index + 10}` as const)
    await saveWallpapers(...items.map((item) => item.slice('steam:'.length)))
    const sequential = await create(draft({ name: 'In order', items }))
    const random = await create(
      draft({
        name: 'Shuffled',
        items,
        settings: { ...DEFAULT_PLAYLIST_SETTINGS, order: 'random' },
      }),
    )

    await playlistService.stampLastApplied(sequential)
    await playlistService.stampLastApplied(random)

    const inOrder = await playlistService.getPlaylist({ id: sequential })
    expect(inOrder?.items).toEqual(items)
    expect(inOrder?.lastAppliedAt).toEqual(expect.any(Number))
    const shuffled = await playlistService.getPlaylist({ id: random })
    expect(shuffled?.items).not.toEqual(items)
    expect(shuffled?.items.toSorted()).toEqual(items.toSorted())
  })

  it('reads settings it does not know as the defaults, and overrides of the wrong type as none', async () => {
    const id = await create(
      draft({ settings: { ...DEFAULT_PLAYLIST_SETTINGS, overrides: { volume: 5 } } }),
    )
    await exec(
      `UPDATE playlists SET play_order = 'daytime', time_unit = 'weeks', overrides = '{"volume":"loud"}'`,
    )

    expect((await playlistService.getPlaylist({ id }))?.settings).toEqual(DEFAULT_PLAYLIST_SETTINGS)
  })

  it('finds no playlists and saves none when the database cannot be opened', async () => {
    await databaseService.close()
    await databaseService
      .open({ filename: '/nonexistent/folder/library.db' })
      .catch(() => undefined)
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})

    expect(await playlistService.getPlaylists()).toEqual([])
    expect(await playlistService.getPlaylist({ id: 'any' })).toBeNull()
    expect((await playlistService.createPlaylist(draft())).success).toBe(false)
    await playlistService.stampLastApplied('any')
    expect(error).toHaveBeenCalled()
  })
})

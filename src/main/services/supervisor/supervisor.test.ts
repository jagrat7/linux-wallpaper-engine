import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { Effect } from 'effect'
import * as SqlClient from 'effect/sql/SqlClient'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vite-plus/test'
import type { WallpaperKey } from '@wallpaperx/contracts/provider'
import type { ScreenItem } from '@wallpaperx/contracts/wallpaper'
import type { Database, DatabaseOptions } from '../database/database'
import type { StartResult } from '../renderers/renderer'

// ── A fake renderer: records every start and hands back controllable sessions ──

interface FakeSession {
  screens: string[]
  stop: Mock<() => Promise<void>>
  pause: Mock<() => Promise<boolean>>
  resume: Mock<() => Promise<boolean>>
  /** The backend dies by itself */
  die(): void
}

const { renderer, sessions, emitted } = vi.hoisted(() => {
  const started: FakeSession[] = []
  // Results for the next starts, in order; a start with none queued succeeds
  const results: StartResult[] = []
  const events: string[] = []
  const fake = {
    kinds: ['wallpaper-engine'] as const,
    results,
    start: vi.fn(
      async (request: {
        screens: string[]
        item: ScreenItem
        onExit(screens: readonly string[]): void
      }): Promise<StartResult> => {
        const result = results.shift()
        if (result) return result
        const session: FakeSession = {
          screens: [...request.screens],
          stop: vi.fn(async () => undefined),
          pause: vi.fn(async () => true),
          resume: vi.fn(async () => true),
          die: () => request.onExit(request.screens),
        }
        started.push(session)
        return { ok: true, sessions: [session] }
      },
    ),
    clear: vi.fn(async () => undefined),
    shutdown: vi.fn(),
  }
  return { renderer: fake, sessions: started, emitted: events }
})

vi.mock('../renderers/renderer', () => ({ RENDERERS: [renderer] }))
vi.mock('../invalidation', () => ({
  invalidationService: { emit: (key: string) => emitted.push(key) },
}))

// Wallpaper `id` is saved in the library at `/wp/<id>`
const wallpaper = (id: string): ScreenItem => ({
  kind: 'wallpaper-engine',
  wallpaperId: `steam:${id}`,
  options: { backgroundId: `/wp/${id}` },
})
const itemOn = (screen: string, id: string): ScreenItem => ({
  ...wallpaper(id),
  options: { backgroundId: `/wp/${id}`, screen },
})
const playlist = (id: string, first = 'p'): ScreenItem => ({
  ...wallpaper(first),
  playlistId: id,
})

// What a screen_state row holds, as the test seeds or reads it
interface Row {
  wallpaperId: WallpaperKey
  playlistId?: string
  options: Record<string, unknown>
  paused?: boolean
}

let tmpDir: string
let database: Database & { open(options: DatabaseOptions): Promise<void> }

const exec = <A extends object = Record<string, unknown>>(
  statement: string,
  params: unknown[] = [],
) =>
  database.run(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      return yield* sql.unsafe<A>(statement, params)
    }),
  )

/** The saved screens, by screen. */
const savedRows = async (): Promise<Record<string, Row>> =>
  Object.fromEntries(
    (
      await exec<{
        screen: string
        wallpaper_id: WallpaperKey
        playlist_id: string | null
        options: string
        paused: number
      }>('SELECT * FROM screen_state ORDER BY screen')
    ).map((row) => [
      row.screen,
      {
        wallpaperId: row.wallpaper_id,
        ...(row.playlist_id !== null && { playlistId: row.playlist_id }),
        options: JSON.parse(row.options),
        ...(row.paused === 1 && { paused: true }),
      },
    ]),
  )

/**
 * A fresh supervisor on a fresh database, holding wallpapers 1, 2, p and old,
 * playlist `mix`, and `stored` as the last run's saved screens. With `unopened`,
 * the database is left for the test to open, as main opens it after restore starts.
 */
const loadSupervisor = async (stored: Record<string, Row> = {}, unopened = false) => {
  vi.resetModules()
  const module = await import('../database/database')
  database = module.databaseService
  if (!unopened) {
    await database.open({ filename: ':memory:', migrations: module.appMigrations(tmpDir) })
    await exec(
      `INSERT INTO wallpapers (id, provider, provider_item_id, kind, path, on_disk) VALUES ${[
        '1',
        '2',
        'p',
        'old',
      ]
        .map((id) => `('steam:${id}', 'steam', '${id}', 'wallpaper-engine', '/wp/${id}', 1)`)
        .join(', ')}`,
    )
    await exec(`INSERT INTO playlists (id, name, delay, time_unit, mode, play_order, updated_at)
      VALUES ('mix', 'Mix', 1, 'minutes', 'timer', 'sequential', 0)`)
    for (const [screen, row] of Object.entries(stored)) {
      await exec(
        `INSERT INTO screen_state (screen, wallpaper_id, playlist_id, options, paused, updated_at)
         VALUES (?, ?, ?, ?, ?, 0)`,
        [
          screen,
          row.wallpaperId,
          row.playlistId ?? null,
          JSON.stringify(row.options),
          row.paused ? 1 : 0,
        ],
      )
    }
  }
  return (await import('./supervisor')).supervisorService
}

const live = (supervisor: { screens(): ReadonlyMap<string, { live: boolean }> }) =>
  [...supervisor.screens()].filter(([, state]) => state.live).map(([screen]) => screen)

beforeEach(() => {
  vi.clearAllMocks()
  sessions.length = 0
  renderer.results.length = 0
  emitted.length = 0
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lwe-supervisor-'))
})

afterEach(async () => {
  await database?.close()
  fs.rmSync(tmpDir, { recursive: true, force: true })
})

describe('show', () => {
  it('starts each placement as one start and saves the screens by id', async () => {
    const supervisor = await loadSupervisor()

    const result = await supervisor.dispatch({
      kind: 'show',
      placements: [
        { screens: ['eDP-1', 'HDMI-1'], item: wallpaper('1') },
        { screens: ['DP-2'], item: playlist('mix') },
      ],
    })

    expect(result).toEqual({ shown: ['eDP-1', 'HDMI-1', 'DP-2'], failed: [], pauseFailed: [] })
    expect(renderer.start).toHaveBeenCalledTimes(2)
    // Screens nothing was on are cleared with their new item, for a backend a crash left there
    expect(renderer.clear).toHaveBeenCalledWith({ screens: ['DP-2'], item: playlist('mix') })
    expect(live(supervisor)).toEqual(['eDP-1', 'HDMI-1', 'DP-2'])
    expect(await savedRows()).toEqual({
      'eDP-1': { wallpaperId: 'steam:1', options: { backgroundId: '/wp/1', screen: 'eDP-1' } },
      'HDMI-1': { wallpaperId: 'steam:1', options: { backgroundId: '/wp/1', screen: 'HDMI-1' } },
      'DP-2': {
        wallpaperId: 'steam:p',
        playlistId: 'mix',
        options: { backgroundId: '/wp/p', screen: 'DP-2' },
      },
    })
  })

  it('restarts the rest of a stopped session together, as one start, with its own item', async () => {
    const supervisor = await loadSupervisor()
    await supervisor.dispatch({
      kind: 'show',
      placements: [{ screens: ['eDP-1', 'HDMI-1', 'DP-2'], item: wallpaper('1') }],
    })
    const shared = sessions[0]
    renderer.clear.mockClear()

    await supervisor.dispatch({
      kind: 'show',
      placements: [{ screens: ['eDP-1'], item: wallpaper('2') }],
    })

    expect(shared.stop).toHaveBeenCalledOnce()
    expect(
      renderer.start.mock.calls.slice(1).map(([{ screens, item }]) => [screens, item]),
    ).toEqual([
      [
        ['HDMI-1', 'DP-2'],
        expect.objectContaining({ options: expect.objectContaining({ backgroundId: '/wp/1' }) }),
      ],
      [['eDP-1'], wallpaper('2')],
    ])
    expect(supervisor.screens().get('HDMI-1')?.item.options.backgroundId).toBe('/wp/1')
    expect(Object.keys(await savedRows())).toEqual(['DP-2', 'HDMI-1', 'eDP-1'])
    // A live screen is never cleared by command line: the session's own stop freed it
    expect(renderer.clear).not.toHaveBeenCalled()
  })

  it('pauses a new session on a screen marked paused, unless the placement says to play', async () => {
    const supervisor = await loadSupervisor()
    await supervisor.dispatch({
      kind: 'show',
      placements: [{ screens: ['eDP-1'], item: wallpaper('1') }],
    })
    await supervisor.dispatch({ kind: 'pause' })

    await supervisor.dispatch({
      kind: 'show',
      placements: [{ screens: ['eDP-1'], item: wallpaper('1') }],
    })
    expect(sessions[1].pause).toHaveBeenCalledOnce()
    expect(supervisor.screens().get('eDP-1')?.paused).toBe(true)

    await supervisor.dispatch({
      kind: 'show',
      placements: [{ screens: ['eDP-1'], item: wallpaper('2'), paused: false }],
    })
    expect(sessions[2].pause).not.toHaveBeenCalled()
    expect(supervisor.screens().get('eDP-1')?.paused).toBe(false)
    expect((await savedRows())['eDP-1'].paused).toBeUndefined()
  })

  it('reports a session that could not be paused again and marks it playing', async () => {
    const supervisor = await loadSupervisor({
      'eDP-1': { wallpaperId: 'steam:1', options: { backgroundId: '/wp/1' }, paused: true },
    })
    renderer.start.mockImplementationOnce(async ({ screens }) => {
      const session = { screens, stop: vi.fn(), pause: vi.fn(async () => false) }
      return { ok: true, sessions: [session] }
    })

    const result = await supervisor.dispatch({
      kind: 'show',
      placements: [{ screens: ['eDP-1'], item: wallpaper('1') }],
    })

    expect(result.pauseFailed).toEqual(['eDP-1'])
    expect(supervisor.screens().get('eDP-1')).toMatchObject({ paused: false, live: true })
  })

  it('clears a saved screen by what it saved and by what is placed, as a crash can leave either running', async () => {
    const supervisor = await loadSupervisor({
      default: { wallpaperId: 'steam:1', options: { backgroundId: '/wp/1' } },
    })

    await supervisor.dispatch({
      kind: 'show',
      placements: [{ screens: ['default'], item: wallpaper('2') }],
    })

    expect(renderer.clear).toHaveBeenNthCalledWith(1, {
      screens: ['default'],
      item: wallpaper('1'),
    })
    expect(renderer.clear).toHaveBeenNthCalledWith(2, {
      screens: ['default'],
      item: wallpaper('2'),
    })
    expect(renderer.clear).toHaveBeenCalledTimes(2)
  })

  it('forgets a screen whose start fails', async () => {
    const supervisor = await loadSupervisor()
    await supervisor.dispatch({
      kind: 'show',
      placements: [{ screens: ['eDP-1'], item: wallpaper('1') }],
    })
    renderer.results.push({ ok: false, reason: 'exited-early' })

    const result = await supervisor.dispatch({
      kind: 'show',
      placements: [{ screens: ['eDP-1'], item: wallpaper('2') }],
    })

    expect(result).toEqual({
      shown: [],
      failed: [{ screens: ['eDP-1'], reason: 'exited-early' }],
      pauseFailed: [],
    })
    expect(supervisor.screens().size).toBe(0)
    expect(await savedRows()).toEqual({})
  })

  it('keeps what a screen showed, saved and not live, when the backend is missing', async () => {
    const stored: Record<string, Row> = {
      'eDP-1': {
        wallpaperId: 'steam:1',
        options: { backgroundId: '/wp/1', screen: 'eDP-1' },
        paused: true,
      },
    }
    const supervisor = await loadSupervisor(stored)
    renderer.results.push({ ok: false, reason: 'missing-backend', message: 'not installed' })

    const result = await supervisor.dispatch({
      kind: 'show',
      placements: [{ screens: ['eDP-1', 'HDMI-1'], item: wallpaper('2') }],
    })

    expect(result.failed).toEqual([
      { screens: ['eDP-1', 'HDMI-1'], reason: 'missing-backend', message: 'not installed' },
    ])
    // HDMI-1 showed nothing before, so it stays empty
    expect([...supervisor.screens()]).toEqual([
      [
        'eDP-1',
        {
          item: itemOn('eDP-1', '1'),
          paused: true,
          live: false,
        },
      ],
    ])
    expect(await savedRows()).toEqual(stored)
  })

  it('with replace, stops, clears and forgets every screen that was not placed', async () => {
    const supervisor = await loadSupervisor({
      'DP-2': { wallpaperId: 'steam:old', options: { backgroundId: '/wp/old' } },
    })
    await supervisor.dispatch({
      kind: 'show',
      placements: [{ screens: ['eDP-1', 'HDMI-1'], item: wallpaper('1') }],
    })
    const shared = sessions[0]

    await supervisor.dispatch({
      kind: 'show',
      replace: true,
      placements: [{ screens: ['eDP-1'], item: wallpaper('1') }],
    })

    expect(shared.stop).toHaveBeenCalledOnce()
    // HDMI-1 was not placed, so it is not restarted as the rest of eDP-1's session
    expect(renderer.start).toHaveBeenCalledTimes(2)
    expect(renderer.clear).toHaveBeenCalledWith({
      screens: ['DP-2'],
      item: wallpaper('old'),
    })
    expect([...supervisor.screens().keys()]).toEqual(['eDP-1'])
  })

  it('with replace, keeps the screens it cleared when a start finds the backend missing', async () => {
    const stored: Record<string, Row> = {
      'eDP-1': { wallpaperId: 'steam:1', options: { backgroundId: '/wp/1', screen: 'eDP-1' } },
    }
    const supervisor = await loadSupervisor(stored)
    renderer.results.push({ ok: false, reason: 'missing-backend' })

    // Window mode turned on: the saved screen moves into the window
    await supervisor.dispatch({
      kind: 'show',
      replace: true,
      placements: [{ screens: ['default'], item: wallpaper('1') }],
    })

    expect([...supervisor.screens()]).toEqual([
      ['eDP-1', { item: itemOn('eDP-1', '1'), paused: false, live: false }],
    ])
    expect(await savedRows()).toEqual(stored)
  })

  it('clears a screen that is not live with what it showed before starting it', async () => {
    const supervisor = await loadSupervisor({
      'eDP-1': { wallpaperId: 'steam:1', playlistId: 'mix', options: { backgroundId: '/wp/1' } },
    })
    // Saved screens are read before the first command
    expect(supervisor.screens().size).toBe(0)
    await supervisor.dispatch({ kind: 'pause', screens: [] })
    expect(supervisor.screens().get('eDP-1')).toEqual({
      item: playlist('mix', '1'),
      paused: false,
      live: false,
    })

    await supervisor.dispatch({
      kind: 'show',
      placements: [{ screens: ['eDP-1'], item: playlist('mix', '1') }],
    })

    expect(renderer.clear).toHaveBeenCalledWith({
      screens: ['eDP-1'],
      item: playlist('mix', '1'),
    })
    expect(renderer.clear.mock.invocationCallOrder[0]).toBeLessThan(
      renderer.start.mock.invocationCallOrder[0],
    )
    expect(live(supervisor)).toEqual(['eDP-1'])
  })

  it('runs the function form of placements inside the queue, after the command before it', async () => {
    const supervisor = await loadSupervisor()
    const seen: string[][] = []

    const first = supervisor.dispatch({
      kind: 'show',
      placements: [{ screens: ['eDP-1'], item: wallpaper('1') }],
    })
    const second = supervisor.dispatch({
      kind: 'show',
      replace: true,
      placements: async (current) => {
        seen.push(live({ screens: () => current }))
        return [...current].map(([screen, { item }]) => ({ screens: [screen], item }))
      },
    })
    await Promise.all([first, second])

    expect(seen).toEqual([['eDP-1']])
    expect(sessions[0].stop).toHaveBeenCalledOnce()
    expect(live(supervisor)).toEqual(['eDP-1'])
  })
})

describe('stop', () => {
  it('forgets the screens, clears the ones not live and restarts the rest of their session', async () => {
    const supervisor = await loadSupervisor({
      'DP-2': { wallpaperId: 'steam:old', options: { backgroundId: '/wp/old' } },
    })
    await supervisor.dispatch({
      kind: 'show',
      placements: [{ screens: ['eDP-1', 'HDMI-1'], item: wallpaper('1') }],
    })

    renderer.clear.mockClear()

    const result = await supervisor.dispatch({ kind: 'stop', screens: ['eDP-1', 'DP-2', 'gone'] })

    expect(result).toEqual({ stopped: ['eDP-1', 'DP-2'] })
    expect(sessions[0].stop).toHaveBeenCalledOnce()
    expect(renderer.clear).toHaveBeenCalledExactlyOnceWith({
      screens: ['DP-2'],
      item: wallpaper('old'),
    })
    expect(renderer.start.mock.lastCall?.[0].screens).toEqual(['HDMI-1'])
    expect([...supervisor.screens().keys()]).toEqual(['HDMI-1'])
    expect(live(supervisor)).toEqual(['HDMI-1'])
  })

  it('names a screen asked for twice once, as stopping the window in window mode does', async () => {
    const supervisor = await loadSupervisor()
    await supervisor.dispatch({
      kind: 'show',
      placements: [{ screens: ['default'], item: wallpaper('1') }],
    })

    expect(await supervisor.dispatch({ kind: 'stop', screens: ['default', 'default'] })).toEqual({
      stopped: ['default'],
    })
    expect(await supervisor.dispatch({ kind: 'pause', screens: ['gone', 'gone'] })).toEqual({
      changed: [],
      failed: [],
    })
  })

  it('stops every screen when none are named', async () => {
    const supervisor = await loadSupervisor()
    await supervisor.dispatch({
      kind: 'show',
      placements: [
        { screens: ['eDP-1'], item: wallpaper('1') },
        { screens: ['HDMI-1'], item: wallpaper('2') },
      ],
    })

    expect(await supervisor.dispatch({ kind: 'stop' })).toEqual({ stopped: ['eDP-1', 'HDMI-1'] })
    expect(sessions.every((session) => session.stop.mock.calls.length === 1)).toBe(true)
    expect(supervisor.screens().size).toBe(0)
    expect(await savedRows()).toEqual({})
  })
})

describe('pause and resume', () => {
  it('flips screens sharing a session together and fails screens that are not live', async () => {
    const supervisor = await loadSupervisor({
      'DP-2': { wallpaperId: 'steam:old', options: { backgroundId: '/wp/old' } },
    })
    await supervisor.dispatch({
      kind: 'show',
      placements: [{ screens: ['eDP-1', 'HDMI-1'], item: wallpaper('1') }],
    })

    const paused = await supervisor.dispatch({ kind: 'pause', screens: ['eDP-1', 'DP-2'] })
    expect(paused).toEqual({ changed: ['eDP-1', 'HDMI-1'], failed: ['DP-2'] })
    expect(sessions[0].pause).toHaveBeenCalledOnce()
    const rows = await savedRows()
    expect([rows['eDP-1'].paused, rows['HDMI-1'].paused, rows['DP-2'].paused]).toEqual([
      true,
      true,
      undefined,
    ])

    // Already paused: nothing to do
    expect(await supervisor.dispatch({ kind: 'pause', screens: ['HDMI-1'] })).toEqual({
      changed: [],
      failed: [],
    })

    const resumed = await supervisor.dispatch({ kind: 'resume', screens: ['HDMI-1'] })
    expect(resumed).toEqual({ changed: ['eDP-1', 'HDMI-1'], failed: [] })
    expect(sessions[0].resume).toHaveBeenCalledOnce()
  })

  it('fails the screens of a session that could not be reached', async () => {
    const supervisor = await loadSupervisor()
    await supervisor.dispatch({
      kind: 'show',
      placements: [{ screens: ['eDP-1'], item: wallpaper('1') }],
    })
    sessions[0].pause.mockResolvedValueOnce(false)

    expect(await supervisor.dispatch({ kind: 'pause' })).toEqual({
      changed: [],
      failed: ['eDP-1'],
    })
    expect(supervisor.screens().get('eDP-1')?.paused).toBe(false)
  })
})

describe('a backend that dies by itself', () => {
  it('forgets its screens and announces wallpaper.stopped', async () => {
    const supervisor = await loadSupervisor()
    await supervisor.dispatch({
      kind: 'show',
      placements: [
        { screens: ['eDP-1', 'HDMI-1'], item: wallpaper('1') },
        { screens: ['DP-2'], item: wallpaper('2') },
      ],
    })

    sessions[0].die()

    expect([...supervisor.screens().keys()]).toEqual(['DP-2'])
    await vi.waitFor(async () => expect(Object.keys(await savedRows())).toEqual(['DP-2']))
    expect(emitted).toEqual(['wallpaper.stopped'])
  })

  it('leaves screens a newer session took over', async () => {
    const supervisor = await loadSupervisor()
    await supervisor.dispatch({
      kind: 'show',
      placements: [{ screens: ['eDP-1', 'HDMI-1'], item: wallpaper('1') }],
    })
    await supervisor.dispatch({
      kind: 'show',
      placements: [{ screens: ['eDP-1', 'HDMI-1'], item: wallpaper('2') }],
    })

    sessions[0].die()

    expect(live(supervisor)).toEqual(['eDP-1', 'HDMI-1'])
    expect(emitted).toEqual([])
  })
})

describe('shutdown', () => {
  it('stops every renderer, rejects new commands and keeps the saved screens', async () => {
    const supervisor = await loadSupervisor()
    await supervisor.dispatch({
      kind: 'show',
      placements: [{ screens: ['eDP-1'], item: wallpaper('1') }],
    })
    const before = await savedRows()

    supervisor.shutdown()
    sessions[0].die()

    expect(renderer.shutdown).toHaveBeenCalledOnce()
    await expect(supervisor.dispatch({ kind: 'stop' })).rejects.toThrow('The app is quitting')
    expect(await savedRows()).toEqual(before)
    expect(emitted).toEqual([])
  })

  it('never forgets a screen whose start the quit refused', async () => {
    const stored: Record<string, Row> = {
      'eDP-1': { wallpaperId: 'steam:1', options: { backgroundId: '/wp/1' } },
    }
    const supervisor = await loadSupervisor(stored)
    const gate = Promise.withResolvers<StartResult>()
    renderer.start.mockImplementationOnce(() => gate.promise)

    const restoring = supervisor.dispatch({
      kind: 'show',
      placements: [{ screens: ['eDP-1'], item: wallpaper('1') }],
    })
    const queued = supervisor.dispatch({ kind: 'stop' })
    await vi.waitFor(() => expect(renderer.start).toHaveBeenCalled())
    supervisor.shutdown()
    gate.resolve({ ok: false, reason: 'failed', message: 'The app is quitting' })

    expect((await restoring).failed).toHaveLength(1)
    await expect(queued).rejects.toThrow('The app is quitting')
    expect(supervisor.screens().has('eDP-1')).toBe(true)
    expect(await savedRows()).toEqual(stored)
  })
})

describe('saved screens', () => {
  it('round trips: what one run saves, the next reads back, paused and playlist screens too', async () => {
    const first = await loadSupervisor()
    await first.dispatch({
      kind: 'show',
      placements: [
        { screens: ['eDP-1'], item: wallpaper('1') },
        { screens: ['HDMI-1'], item: wallpaper('2') },
        { screens: ['DP-2'], item: playlist('mix') },
      ],
    })
    await first.dispatch({ kind: 'pause', screens: ['HDMI-1'] })
    const saved = await savedRows()
    await database.close()

    const next = await loadSupervisor(saved)
    await next.dispatch({ kind: 'pause', screens: [] })

    expect([...next.screens()]).toEqual([
      ['DP-2', { item: { ...itemOn('DP-2', 'p'), playlistId: 'mix' }, paused: false, live: false }],
      ['HDMI-1', { item: itemOn('HDMI-1', '2'), paused: true, live: false }],
      ['eDP-1', { item: itemOn('eDP-1', '1'), paused: false, live: false }],
    ])
  })

  it('restores a saved screen paused, from the folder the library saved last', async () => {
    const supervisor = await loadSupervisor({
      'eDP-1': {
        wallpaperId: 'steam:1',
        options: { backgroundId: '/moved/1', screen: 'eDP-1', fps: 30 },
        paused: true,
      },
    })

    const result = await supervisor.dispatch({
      kind: 'show',
      replace: true,
      placements: async (current) =>
        [...current].map(([screen, { item }]) => ({ screens: [screen], item })),
    })

    expect(result.shown).toEqual(['eDP-1'])
    expect(renderer.start.mock.calls[0][0].item).toEqual({
      ...itemOn('eDP-1', '1'),
      options: { backgroundId: '/wp/1', screen: 'eDP-1', fps: 30 },
    })
    expect(sessions[0].pause).toHaveBeenCalledOnce()
    expect(supervisor.screens().get('eDP-1')).toMatchObject({ paused: true, live: true })
  })

  it('saves a screen whose playlist was deleted with none, so it comes back on its wallpaper', async () => {
    const supervisor = await loadSupervisor()
    await supervisor.dispatch({
      kind: 'show',
      placements: [{ screens: ['eDP-1'], item: playlist('mix') }],
    })
    await exec(`DELETE FROM playlists WHERE id = 'mix'`)
    expect((await savedRows())['eDP-1'].playlistId).toBeUndefined()

    // It still plays the playlist, and a later save keeps it saved without one
    await supervisor.dispatch({ kind: 'pause', screens: ['eDP-1'] })
    expect(supervisor.screens().get('eDP-1')?.item.playlistId).toBe('mix')
    expect(await savedRows()).toEqual({
      'eDP-1': { wallpaperId: 'steam:p', options: itemOn('eDP-1', 'p').options, paused: true },
    })
  })

  it('keeps a renamed playlist on its screens, saved by id', async () => {
    const supervisor = await loadSupervisor()
    await supervisor.dispatch({
      kind: 'show',
      placements: [{ screens: ['eDP-1'], item: playlist('mix') }],
    })

    await exec(`UPDATE playlists SET name = 'Renamed' WHERE id = 'mix'`)
    await supervisor.dispatch({ kind: 'pause', screens: ['eDP-1'] })

    expect(renderer.start).toHaveBeenCalledOnce()
    expect((await savedRows())['eDP-1']).toMatchObject({ playlistId: 'mix', paused: true })
  })

  it('leaves out a screen whose wallpaper the library has no row for, and saves the rest', async () => {
    const supervisor = await loadSupervisor()

    const result = await supervisor.dispatch({
      kind: 'show',
      placements: [
        { screens: ['eDP-1'], item: wallpaper('1') },
        { screens: ['HDMI-1'], item: wallpaper('unknown') },
      ],
    })

    expect(result.shown).toEqual(['eDP-1', 'HDMI-1'])
    expect(live(supervisor)).toEqual(['eDP-1', 'HDMI-1'])
    expect(Object.keys(await savedRows())).toEqual(['eDP-1'])
  })

  it('still shows wallpapers when the database cannot be opened, remembering none', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const supervisor = await loadSupervisor({}, true)

    const showing = supervisor.dispatch({
      kind: 'show',
      placements: [{ screens: ['eDP-1'], item: wallpaper('1') }],
    })
    await database
      .open({ filename: ':memory:', migrations: { '0001_broken': Effect.fail(new Error('no')) } })
      .catch(() => undefined)
    const result = await showing
    await supervisor.dispatch({ kind: 'pause' })

    expect(result.shown).toEqual(['eDP-1'])
    expect(supervisor.screens().get('eDP-1')).toMatchObject({ paused: true, live: true })
    // Reading failed once; nothing is saved after that
    expect(error).toHaveBeenCalledOnce()
    expect(String(error.mock.calls[0][0])).toContain('Reading the saved screens failed')
    error.mockRestore()
  })
})

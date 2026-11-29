import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { Clock, Effect, Exit, Fiber, Scope } from 'effect'
import * as SqlClient from 'effect/sql/SqlClient'
import { TestClock } from 'effect/testing'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { DEFAULT_SETTINGS } from '../../../shared/contracts/app'
import type { WallpaperKey } from '../../../shared/contracts/provider'
import type { ScreenItem } from '../../../shared/contracts/wallpaper'
import type { StartResult } from '../renderers/renderer'
import type { Placement, ScreenState } from '../supervisor/supervisor'
import type { RotationCommand } from './rotation'

// ── A fake renderer: backends outlive the app that started them, as real ones do ──

interface FakeBackend {
  screens: string[]
  item: ScreenItem
  alive: boolean
  paused: boolean
}

const { renderer, backends, violations, gates, failures } = vi.hoisted(() => {
  const all: FakeBackend[] = []
  const broken: string[] = []
  // Starts that wait for the test, by wallpaper id, as a kill can land while one runs
  const held = new Map<string, Promise<void>>()
  // Starts that fail, by wallpaper id
  const failing = new Map<string, StartResult>()
  const liveOn = (screen: string) =>
    all.filter((backend) => backend.alive && backend.screens.includes(screen))
  const fake = {
    kinds: ['wallpaper-engine'] as const,
    start: vi.fn(
      async (request: {
        screens: string[]
        item: ScreenItem
        onExit(screens: readonly string[]): void
      }): Promise<StartResult> => {
        const failure = failing.get(request.item.wallpaperId)
        if (failure) return failure
        for (const screen of request.screens) {
          if (liveOn(screen).length > 0) {
            broken.push(`${screen} already had a backend when ${request.item.wallpaperId} started`)
          }
        }
        const backend: FakeBackend = {
          screens: [...request.screens],
          item: request.item,
          alive: true,
          paused: false,
        }
        all.push(backend)
        await held.get(request.item.wallpaperId)
        return {
          ok: true,
          sessions: [
            {
              screens: [...request.screens],
              stop: async () => {
                backend.alive = false
              },
              pause: async () => {
                backend.paused = true
                return backend.alive
              },
              resume: async () => {
                backend.paused = false
                return backend.alive
              },
            },
          ],
        }
      },
    ),
    // Kills, by screen, a backend an earlier run left
    // Kills, by command line, a backend an earlier run left: a real screen by its
    // --screen-root, the window by the wallpaper it shows, as the real renderer does
    clear: vi.fn(async ({ screens, item }: { screens: string[]; item: ScreenItem }) => {
      for (const screen of screens) {
        for (const backend of liveOn(screen)) {
          const found =
            screen !== 'default' || backend.item.options.backgroundId === item.options.backgroundId
          if (found) backend.alive = false
        }
      }
    }),
    shutdown: vi.fn(() => {
      for (const backend of all) backend.alive = false
    }),
  }
  return { renderer: fake, backends: all, violations: broken, gates: held, failures: failing }
})

vi.mock('../renderers/renderer', () => ({ RENDERERS: [renderer], WINDOW_SCREEN: 'default' }))
vi.mock('../invalidation', () => ({ invalidationService: { emit: () => undefined } }))
vi.mock('../settings', () => ({
  settingsService: { loadSettings: async () => DEFAULT_SETTINGS },
}))

// ── The app, launched and killed like the real one ─────────────────────────

const MINUTE = 60_000
let tmpDir: string
let dbFile: string
// Folders that are gone from disk
const missing = new Set<string>()
const rescan = vi.fn(async () => undefined)
// The app's settings, as the rotation reads them at each item
const settings = { ...DEFAULT_SETTINGS }

type App = Effect.Success<ReturnType<typeof boot>>

/**
 * One launch of the app: fresh modules on the same database file, as after a
 * restart. Backends started by an earlier launch are still running.
 */
const boot = (options: { brokenDatabase?: boolean } = {}) =>
  Effect.gen(function* () {
    const modules = yield* Effect.promise(async () => {
      vi.resetModules()
      const database = await import('../database/database')
      const opened = options.brokenDatabase
        ? database.databaseService
            .open({ filename: path.join(tmpDir, 'missing', 'folder', 'library.db') })
            .catch(() => undefined)
        : database.databaseService.open({
            filename: dbFile,
            migrations: database.appMigrations(tmpDir),
          })
      await opened
      return {
        database: database.databaseService,
        supervisor: (await import('../supervisor/supervisor')).supervisorService,
        playlists: (await import('../playlists/playlist')).playlistService,
        makeRotationService: (await import('./rotation')).makeRotationService,
      }
    })
    const scope = yield* Scope.make()
    const rotation = yield* Scope.provide(
      modules.makeRotationService({
        supervisor: modules.supervisor,
        database: modules.database,
        playlists: modules.playlists,
        settings: async () => ({ ...settings }),
        rescan,
        folderExists: async (folder) => !missing.has(folder),
        randomIndex: () => 0,
      }),
      scope,
    )
    const dispatch = (command: RotationCommand) => rotation.dispatch(command)
    return {
      ...modules,
      rotation,
      dispatch,
      /** The launch restore, placing every other screen on what it showed. */
      restore: () =>
        dispatch({
          kind: 'restore',
          others: async (current) =>
            [...current].map(([screen, { item }]): Placement => ({ screens: [screen], item })),
        }),
      /** SIGKILL: nothing more is written, and every backend keeps running. */
      kill: Effect.gen(function* () {
        yield* Scope.close(scope, Exit.void)
        yield* Effect.promise(() => modules.database.close())
      }),
      shows: (screen: string) => modules.supervisor.screens().get(screen),
    }
  })

const run = (program: Effect.Effect<void>) =>
  Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(TestClock.layer())))

/** Waits, in real time, until `check` holds: work after a timer fires goes through promises. */
const eventually = (label: string, check: () => boolean | Promise<boolean>) =>
  Effect.gen(function* () {
    for (let attempt = 0; attempt < 400; attempt++) {
      if (yield* Effect.promise(async () => check())) return
      yield* TestClock.withLive(Effect.sleep(5))
    }
    throw new Error(`Never happened: ${label}`)
  })

/** Lets every pending promise settle, in real time. */
const settle = TestClock.withLive(Effect.sleep(30))

const exec = <A extends object = Record<string, unknown>>(
  app: Pick<App, 'database'>,
  statement: string,
  params: unknown[] = [],
) =>
  Effect.promise(() =>
    app.database.run(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        return yield* sql.unsafe<A>(statement, params)
      }),
    ),
  )

interface Row {
  screen: string
  playlist_id: string
  revision: number
  sequence: string
  position: number
  phase: string
  due_at: number | null
  remaining_ms: number | null
  failures: number
}

const rowOf = (app: Pick<App, 'database'>, screen: string) =>
  Effect.map(
    exec<Row>(app, 'SELECT * FROM playlist_rotations WHERE screen = ?', [screen]),
    (rows) => rows[0],
  )

const savedScreen = (app: Pick<App, 'database'>, screen: string) =>
  Effect.map(
    exec<{ wallpaper_id: string; playlist_id: string | null; paused: number }>(
      app,
      'SELECT wallpaper_id, playlist_id, paused FROM screen_state WHERE screen = ?',
      [screen],
    ),
    (rows) => rows[0],
  )

/**
 * Wallpapers a, b, c, d, e at /wp/<id>; playlist `mix` plays a, b, c and
 * `pair` plays d, e, each every minute, in order.
 */
const seed = (app: Pick<App, 'database'>) =>
  Effect.gen(function* () {
    for (const id of ['a', 'b', 'c', 'd', 'e', 'w']) {
      yield* exec(
        app,
        `INSERT INTO wallpapers (id, provider, provider_item_id, kind, path, on_disk)
         VALUES (?, 'steam', ?, 'wallpaper-engine', ?, 1)`,
        [`steam:${id}`, id, `/wp/${id}`],
      )
    }
    yield* playlist(app, 'mix', ['a', 'b', 'c'])
    yield* playlist(app, 'pair', ['d', 'e'])
  })

const playlist = (
  app: Pick<App, 'database'>,
  id: string,
  items: string[],
  { order = 'sequential', delay = 1 }: { order?: string; delay?: number } = {},
) =>
  Effect.gen(function* () {
    yield* exec(app, 'DELETE FROM playlist_items WHERE playlist_id = ?', [id])
    yield* exec(
      app,
      `INSERT INTO playlists (id, name, delay, time_unit, mode, play_order, updated_at)
       VALUES (?, ?, ?, 'minutes', 'timer', ?, 0)
       ON CONFLICT (id) DO UPDATE SET delay = excluded.delay, play_order = excluded.play_order`,
      [id, id, delay, order],
    )
    for (const [position, item] of items.entries()) {
      yield* exec(
        app,
        'INSERT INTO playlist_items (playlist_id, position, wallpaper_id) VALUES (?, ?, ?)',
        [id, position, `steam:${item}`],
      )
    }
  })

const id = (key: string) => `steam:${key}` as WallpaperKey
const showing = (app: App, screen: string) => app.shows(screen)?.item.wallpaperId
const startsOf = (key: string) =>
  renderer.start.mock.calls.filter(([request]) => request.item.wallpaperId === id(key))
const liveBackends = (screen: string) =>
  backends.filter((backend) => backend.alive && backend.screens.includes(screen))

beforeEach(() => {
  vi.clearAllMocks()
  backends.length = 0
  violations.length = 0
  gates.clear()
  failures.clear()
  missing.clear()
  Object.assign(settings, DEFAULT_SETTINGS)
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lwe-rotation-'))
  dbFile = path.join(tmpDir, 'library.db')
})

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true })
  // Never more than one backend on a screen, in every case
  expect(violations).toEqual([])
})

// ── The row ────────────────────────────────────────────────────────────────

describe('changeRotation', () => {
  it('refuses scheduled work whose revision the row has moved past, and writes nothing', () =>
    run(
      Effect.gen(function* () {
        const app = yield* boot()
        yield* seed(app)
        yield* app.dispatch({ kind: 'start', screens: ['DP-1'], playlistId: 'mix' })
        const before = yield* rowOf(app, 'DP-1')
        const { changeRotation } = yield* Effect.promise(() => import('./rotation.sql'))

        const stale = yield* Effect.promise(() =>
          app.database.run(
            changeRotation(
              'DP-1',
              (row) => (row ? { ...row, position: 2 } : 'keep'),
              5,
              before.revision - 1,
            ),
          ),
        )

        expect(stale).toBe('stale')
        expect(yield* rowOf(app, 'DP-1')).toEqual(before)
      }),
    ))
})

// ── Starting, switching and stopping ───────────────────────────────────────

describe('start', () => {
  it('saves one rotation per screen, then shows its first item as a wallpaper of its own', () =>
    run(
      Effect.gen(function* () {
        const app = yield* boot()
        yield* seed(app)

        const result = yield* app.dispatch({
          kind: 'start',
          screens: ['DP-1', 'HDMI-1'],
          playlistId: 'mix',
        })

        expect(result).toEqual({ changed: ['DP-1', 'HDMI-1'], failed: [] })
        // One backend per screen, each a plain wallpaper start, never a playlist
        expect(renderer.start.mock.calls.map(([request]) => request.screens)).toEqual([
          ['DP-1'],
          ['HDMI-1'],
        ])
        expect(renderer.start.mock.calls[0][0].item).toMatchObject({
          wallpaperId: 'steam:a',
          playlistId: 'mix',
          options: { backgroundId: '/wp/a', screen: 'DP-1' },
        })
        expect(yield* rowOf(app, 'DP-1')).toMatchObject({
          playlist_id: 'mix',
          sequence: JSON.stringify([id('a'), id('b'), id('c')]),
          position: 0,
          phase: 'waiting',
          due_at: MINUTE,
          failures: 0,
        })
        expect(app.rotation.rotations().get('DP-1')).toEqual({
          screen: 'DP-1',
          playlistId: 'mix',
          wallpaperId: 'steam:a',
          phase: 'waiting',
          dueAt: MINUTE,
          remainingMs: null,
          position: 0,
          length: 3,
        })
        expect(yield* savedScreen(app, 'DP-1')).toEqual({
          wallpaper_id: 'steam:a',
          playlist_id: 'mix',
          paused: 0,
        })
      }),
    ))

  it('replaces another rotation on the screen in one command', () =>
    run(
      Effect.gen(function* () {
        const app = yield* boot()
        yield* seed(app)
        yield* app.dispatch({ kind: 'start', screens: ['DP-1'], playlistId: 'mix' })

        yield* app.dispatch({ kind: 'start', screens: ['DP-1'], playlistId: 'pair' })
        yield* TestClock.adjust(MINUTE)
        yield* eventually('pair switches', () => showing(app, 'DP-1') === 'steam:e')

        expect((yield* rowOf(app, 'DP-1')).playlist_id).toBe('pair')
        expect(liveBackends('DP-1')).toHaveLength(1)
      }),
    ))

  it.each([
    ['a playlist that is gone', 'gone', 'no-playlist'],
    ['an empty playlist', 'empty', 'empty-playlist'],
  ] as const)('refuses %s and touches nothing', (_case, playlistId, reason) =>
    run(
      Effect.gen(function* () {
        const app = yield* boot()
        yield* seed(app)
        yield* playlist(app, 'empty', [])

        const result = yield* app.dispatch({ kind: 'start', screens: ['DP-1'], playlistId })

        expect(result).toEqual({ changed: [], failed: [{ screen: 'DP-1', reason }] })
        expect(renderer.start).not.toHaveBeenCalled()
        expect(yield* rowOf(app, 'DP-1')).toBeUndefined()
      }),
    ),
  )

  it('undoes a start when the backend is missing, keeping what the screen showed', () =>
    run(
      Effect.gen(function* () {
        const app = yield* boot()
        yield* seed(app)
        failures.set(id('a'), { ok: false, reason: 'missing-backend', message: 'not installed' })

        const result = yield* app.dispatch({ kind: 'start', screens: ['DP-1'], playlistId: 'mix' })

        expect(result.failed).toEqual([
          { screen: 'DP-1', reason: 'missing-backend', message: 'not installed' },
        ])
        expect(yield* rowOf(app, 'DP-1')).toBeUndefined()
        expect(app.rotation.rotations().size).toBe(0)
      }),
    ))
})

describe('switching', () => {
  it('switches when the interval is up, in order, and wraps around', () =>
    run(
      Effect.gen(function* () {
        const app = yield* boot()
        yield* seed(app)
        yield* app.dispatch({ kind: 'start', screens: ['DP-1'], playlistId: 'mix' })

        yield* TestClock.adjust(MINUTE - 1)
        yield* settle
        expect(showing(app, 'DP-1')).toBe('steam:a')

        for (const next of ['b', 'c', 'a']) {
          yield* TestClock.adjust(next === 'b' ? 1 : MINUTE)
          yield* eventually(`shows ${next}`, () => showing(app, 'DP-1') === id(next))
        }
        // Saved first, then shown: the row names the item on screen and waits for the next
        expect(yield* rowOf(app, 'DP-1')).toMatchObject({
          position: 0,
          phase: 'waiting',
          due_at: 4 * MINUTE,
        })
        expect(liveBackends('DP-1')).toHaveLength(1)
      }),
    ))

  it('keeps each screen of a playlist in a rotation and a backend of its own', () =>
    run(
      Effect.gen(function* () {
        const app = yield* boot()
        yield* seed(app)
        yield* app.dispatch({ kind: 'start', screens: ['DP-1', 'HDMI-1'], playlistId: 'mix' })
        const [hdmi] = liveBackends('HDMI-1')

        yield* app.dispatch({ kind: 'next', screens: ['DP-1'] })

        expect(showing(app, 'DP-1')).toBe('steam:b')
        expect(showing(app, 'HDMI-1')).toBe('steam:a')
        // HDMI-1's backend was not restarted
        expect(liveBackends('HDMI-1')).toEqual([hdmi])
      }),
    ))

  it('does not restart the backend when the next item is the wallpaper already showing', () =>
    run(
      Effect.gen(function* () {
        const app = yield* boot()
        yield* seed(app)
        yield* playlist(app, 'one', ['a'])
        yield* app.dispatch({ kind: 'start', screens: ['DP-1'], playlistId: 'one' })

        yield* TestClock.adjust(MINUTE)
        yield* eventually('rearmed', async () => {
          const row = await Effect.runPromise(rowOf(app, 'DP-1'))
          return row.due_at === 2 * MINUTE
        })

        expect(renderer.start).toHaveBeenCalledOnce()
      }),
    ))

  it('restarts the wallpaper already showing when the playlist’s overrides changed', () =>
    run(
      Effect.gen(function* () {
        const app = yield* boot()
        yield* seed(app)
        yield* playlist(app, 'one', ['a'])
        yield* app.dispatch({ kind: 'start', screens: ['DP-1'], playlistId: 'one' })

        yield* exec(app, `UPDATE playlists SET overrides = '{"volume":20}' WHERE id = 'one'`)
        yield* app.dispatch({ kind: 'reload', playlistId: 'one' })
        yield* TestClock.adjust(MINUTE)
        yield* eventually('restarted', () => renderer.start.mock.calls.length === 2)

        expect(renderer.start.mock.calls[1][0].item.options.volume).toBe(20)
        expect(liveBackends('DP-1')).toHaveLength(1)
      }),
    ))

  it('restarts a sibling screen that shared a backend on what it showed, and saves that', () =>
    run(
      Effect.gen(function* () {
        const app = yield* boot()
        yield* seed(app)
        const wallpaper: ScreenItem = {
          kind: 'wallpaper-engine',
          wallpaperId: id('w'),
          options: { backgroundId: '/wp/w' },
        }
        yield* Effect.promise(() =>
          app.supervisor.dispatch({
            kind: 'show',
            placements: [{ screens: ['DP-1', 'HDMI-1'], item: wallpaper }],
          }),
        )

        yield* app.dispatch({ kind: 'start', screens: ['DP-1'], playlistId: 'mix' })
        yield* TestClock.adjust(MINUTE)
        yield* eventually('DP-1 switched', () => showing(app, 'DP-1') === 'steam:b')

        expect(showing(app, 'HDMI-1')).toBe('steam:w')
        expect(app.shows('HDMI-1')?.live).toBe(true)
        expect(app.shows('HDMI-1')?.item.playlistId).toBeUndefined()
        expect(yield* savedScreen(app, 'HDMI-1')).toEqual({
          wallpaper_id: 'steam:w',
          playlist_id: null,
          paused: 0,
        })
        expect(yield* savedScreen(app, 'DP-1')).toEqual({
          wallpaper_id: 'steam:b',
          playlist_id: 'mix',
          paused: 0,
        })

        // And after a restart, each screen comes back on what it really showed
        yield* app.kill
        const again = yield* boot()
        yield* again.restore()
        expect(showing(again, 'HDMI-1')).toBe('steam:w')
        expect(showing(again, 'DP-1')).toBe('steam:b')
      }),
    ))
})

describe('reapply', () => {
  it('keeps rotating when a deadline passes while a reapply restarts the screen', () =>
    run(
      Effect.gen(function* () {
        const app = yield* boot()
        yield* seed(app)
        yield* app.dispatch({ kind: 'start', screens: ['DP-1'], playlistId: 'mix' })
        yield* TestClock.adjust(MINUTE - 1_000)
        // The reapply's restart of a is held while the deadline passes
        const release = Promise.withResolvers<void>()
        gates.set(id('a'), release.promise)
        const reapplying = yield* Effect.forkChild(app.restore())
        yield* eventually('a restarting', () => renderer.start.mock.calls.length === 2)
        yield* TestClock.adjust(2_000)
        yield* settle
        gates.clear()
        release.resolve()
        yield* Fiber.join(reapplying)

        yield* eventually('switches to b', () => showing(app, 'DP-1') === 'steam:b')
        yield* eventually('b waits', async () => {
          const row = await Effect.runPromise(rowOf(app, 'DP-1'))
          return row?.phase === 'waiting'
        })
        yield* TestClock.adjust(MINUTE)
        yield* eventually('and on to c', () => showing(app, 'DP-1') === 'steam:c')
        expect(liveBackends('DP-1')).toHaveLength(1)
      }),
    ))

  it('restarts each rotating screen on its item and keeps it rotating, past an item gone since', () =>
    run(
      Effect.gen(function* () {
        const app = yield* boot()
        yield* seed(app)
        yield* app.dispatch({ kind: 'start', screens: ['DP-1', 'HDMI-1'], playlistId: 'mix' })
        yield* app.dispatch({ kind: 'next', screens: ['HDMI-1'] })
        missing.add('/wp/a')

        const result = yield* app.restore()

        expect(result.changed).toEqual(['DP-1', 'HDMI-1'])
        expect(showing(app, 'DP-1')).toBe('steam:b')
        expect(showing(app, 'HDMI-1')).toBe('steam:b')
        expect(liveBackends('DP-1')).toHaveLength(1)
        yield* TestClock.adjust(MINUTE)
        yield* eventually(
          'both rotate on',
          () => showing(app, 'DP-1') === 'steam:c' && showing(app, 'HDMI-1') === 'steam:c',
        )
      }),
    ))
})

describe('window mode', () => {
  it('ends the rotation in the window when window mode is turned off, so the window clears', () =>
    run(
      Effect.gen(function* () {
        settings.windowMode = true
        const app = yield* boot()
        yield* seed(app)
        yield* app.dispatch({ kind: 'start', screens: ['default'], playlistId: 'mix' })
        yield* app.dispatch({ kind: 'start', screens: ['DP-1'], playlistId: 'pair' })
        settings.windowMode = false

        // The reapply after the setting, placing no window out of window mode
        yield* app.dispatch({
          kind: 'restore',
          others: async (current) =>
            [...current]
              .filter(([screen]) => screen !== 'default')
              .map(([screen, { item }]): Placement => ({ screens: [screen], item })),
        })

        expect([...app.rotation.rotations().keys()]).toEqual(['DP-1'])
        expect(yield* rowOf(app, 'default')).toBeUndefined()
        expect(liveBackends('default')).toHaveLength(0)
        expect(showing(app, 'DP-1')).toBe('steam:d')
      }),
    ))
})

describe('stop', () => {
  it('ends rotation and leaves the current wallpaper showing', () =>
    run(
      Effect.gen(function* () {
        const app = yield* boot()
        yield* seed(app)
        yield* app.dispatch({ kind: 'start', screens: ['DP-1'], playlistId: 'mix' })
        yield* TestClock.adjust(MINUTE / 2)

        expect(yield* app.dispatch({ kind: 'stop', screens: ['DP-1', 'HDMI-1'] })).toEqual({
          changed: ['DP-1'],
          failed: [{ screen: 'HDMI-1', reason: 'not-rotating' }],
        })
        yield* TestClock.adjust(10 * MINUTE)
        yield* settle

        expect(showing(app, 'DP-1')).toBe('steam:a')
        expect(app.shows('DP-1')?.live).toBe(true)
        expect(renderer.start).toHaveBeenCalledOnce()
        expect(yield* rowOf(app, 'DP-1')).toBeUndefined()
        expect(app.rotation.rotations().size).toBe(0)
      }),
    ))
})

// ── Crashes: the prototype's cases ─────────────────────────────────────────

describe('after a crash', () => {
  it('a kill during the wait comes back on the same item and switches at the saved deadline', () =>
    run(
      Effect.gen(function* () {
        const app = yield* boot()
        yield* seed(app)
        yield* app.dispatch({ kind: 'start', screens: ['DP-1'], playlistId: 'mix' })
        yield* TestClock.adjust(MINUTE / 2)
        yield* app.kill
        yield* TestClock.adjust(10_000)

        const again = yield* boot()
        yield* again.restore()

        expect(showing(again, 'DP-1')).toBe('steam:a')
        // The backend the killed run left was cleared before the new one started
        expect(liveBackends('DP-1')).toHaveLength(1)
        yield* TestClock.adjust(20_000 - 1)
        yield* settle
        expect(showing(again, 'DP-1')).toBe('steam:a')
        yield* TestClock.adjust(1)
        yield* eventually('switches once', () => showing(again, 'DP-1') === 'steam:b')
        expect(renderer.start).toHaveBeenCalledTimes(3)
      }),
    ))

  it('a restart after the deadline switches once and replays none it missed', () =>
    run(
      Effect.gen(function* () {
        const app = yield* boot()
        yield* seed(app)
        yield* app.dispatch({ kind: 'start', screens: ['DP-1'], playlistId: 'mix' })
        yield* TestClock.adjust(10_000)
        yield* app.kill
        // Three deadlines pass while the app is down
        yield* TestClock.adjust(3 * MINUTE)

        const again = yield* boot()
        yield* again.restore()

        expect(showing(again, 'DP-1')).toBe('steam:b')
        expect(yield* rowOf(again, 'DP-1')).toMatchObject({
          position: 1,
          phase: 'waiting',
          due_at: 3 * MINUTE + 10_000 + MINUTE,
        })
        expect(renderer.start).toHaveBeenCalledTimes(2)
      }),
    ))

  it('a kill during the apply shows the saved item again, with the half-started backend cleared', () =>
    run(
      Effect.gen(function* () {
        const app = yield* boot()
        yield* seed(app)
        yield* app.dispatch({ kind: 'start', screens: ['DP-1'], playlistId: 'mix' })
        // b's start never answers before the kill
        gates.set(id('b'), new Promise(() => undefined))
        yield* TestClock.adjust(MINUTE)
        yield* eventually('b is starting', () => renderer.start.mock.calls.length === 2)
        expect(yield* rowOf(app, 'DP-1')).toMatchObject({ position: 1, phase: 'applying' })
        yield* app.kill
        gates.clear()

        const again = yield* boot()
        yield* again.restore()

        expect(showing(again, 'DP-1')).toBe('steam:b')
        expect(liveBackends('DP-1')).toHaveLength(1)
        expect(yield* rowOf(again, 'DP-1')).toMatchObject({
          position: 1,
          phase: 'waiting',
          due_at: 2 * MINUTE,
        })
      }),
    ))

  it('a kill during a switch in the window leaves one window, though the screen saved the old one', () =>
    run(
      Effect.gen(function* () {
        settings.windowMode = true
        const app = yield* boot()
        yield* seed(app)
        yield* app.dispatch({ kind: 'start', screens: ['default'], playlistId: 'mix' })
        // b's window opens, then the app dies before the screen is saved as b
        gates.set(id('b'), new Promise(() => undefined))
        yield* TestClock.adjust(MINUTE)
        yield* eventually('b is starting', () => renderer.start.mock.calls.length === 2)
        expect(yield* savedScreen(app, 'default')).toMatchObject({ wallpaper_id: 'steam:a' })
        yield* app.kill
        gates.clear()

        const again = yield* boot()
        yield* again.restore()

        expect(showing(again, 'default')).toBe('steam:b')
        expect(liveBackends('default')).toHaveLength(1)
      }),
    ))

  it('a playlist changed mid-switch wins: the switch in flight is never finished', () =>
    run(
      Effect.gen(function* () {
        const app = yield* boot()
        yield* seed(app)
        yield* app.dispatch({ kind: 'start', screens: ['DP-1'], playlistId: 'mix' })
        const release = Promise.withResolvers<void>()
        gates.set(id('b'), release.promise)
        yield* TestClock.adjust(MINUTE)
        yield* eventually('b is starting', () => renderer.start.mock.calls.length === 2)

        const changing = yield* Effect.forkChild(
          app.dispatch({ kind: 'start', screens: ['DP-1'], playlistId: 'pair' }),
        )
        yield* settle
        release.resolve()
        yield* eventually('pair shows', () => showing(app, 'DP-1') === 'steam:d')
        yield* Fiber.join(changing)

        const row = yield* rowOf(app, 'DP-1')
        expect(row).toMatchObject({ playlist_id: 'pair', position: 0, phase: 'waiting' })
        // Nothing of mix's switch lands after the change
        yield* TestClock.adjust(MINUTE - 1)
        yield* settle
        expect(yield* rowOf(app, 'DP-1')).toEqual(row)
        expect(showing(app, 'DP-1')).toBe('steam:d')
      }),
    ))

  it('a change, a kill, and the old deadline passing after the restart switch nothing back', () =>
    run(
      Effect.gen(function* () {
        const app = yield* boot()
        yield* seed(app)
        yield* app.dispatch({ kind: 'start', screens: ['DP-1'], playlistId: 'mix' })
        yield* TestClock.adjust(MINUTE / 2)
        yield* app.dispatch({ kind: 'start', screens: ['DP-1'], playlistId: 'pair' })
        yield* app.kill
        yield* TestClock.adjust(10_000)

        const again = yield* boot()
        yield* again.restore()
        expect(showing(again, 'DP-1')).toBe('steam:d')

        // mix's old deadline
        yield* TestClock.adjust(MINUTE / 2 - 10_000)
        yield* settle
        expect(showing(again, 'DP-1')).toBe('steam:d')
        // pair's own
        yield* TestClock.adjust(MINUTE / 2)
        yield* eventually('pair switches', () => showing(again, 'DP-1') === 'steam:e')
        // mix showed once, before the change, and never again
        expect(
          renderer.start.mock.calls.filter(([request]) => request.item.playlistId === 'mix'),
        ).toHaveLength(1)
      }),
    ))

  it('a paused rotation comes back paused, with its time left', () =>
    run(
      Effect.gen(function* () {
        const app = yield* boot()
        yield* seed(app)
        yield* app.dispatch({ kind: 'start', screens: ['DP-1'], playlistId: 'mix' })
        yield* TestClock.adjust(20_000)
        yield* app.dispatch({ kind: 'pause', screens: ['DP-1'] })
        yield* app.kill
        yield* TestClock.adjust(10 * MINUTE)

        const again = yield* boot()
        yield* again.restore()

        expect(again.shows('DP-1')).toMatchObject({ paused: true, live: true })
        expect(liveBackends('DP-1')[0].paused).toBe(true)
        yield* again.dispatch({ kind: 'resume', screens: ['DP-1'] })
        yield* TestClock.adjust(40_000)
        yield* eventually(
          'switches after the time left',
          () => showing(again, 'DP-1') === 'steam:b',
        )
      }),
    ))
})

describe('the upgrade from --playlist', () => {
  it("clears the old release's backend and starts rotating on the item the screen saved", () =>
    run(
      Effect.gen(function* () {
        const first = yield* boot()
        yield* seed(first)
        // The old release, killed while playing mix on DP-1: its screen is imported, no rotation
        yield* exec(
          first,
          `INSERT INTO screen_state (screen, wallpaper_id, playlist_id, options, paused, updated_at)
           VALUES ('DP-1', 'steam:b', 'mix', '{"backgroundId":"/wp/b","screen":"DP-1"}', 0, 0)`,
        )
        yield* first.kill
        backends.push({
          screens: ['DP-1'],
          item: { kind: 'wallpaper-engine', wallpaperId: id('b'), options: { backgroundId: '' } },
          alive: true,
          paused: false,
        })

        const app = yield* boot()
        yield* app.restore()

        expect(renderer.clear).toHaveBeenCalledWith(expect.objectContaining({ screens: ['DP-1'] }))
        expect(liveBackends('DP-1')).toHaveLength(1)
        expect(showing(app, 'DP-1')).toBe('steam:b')
        expect(yield* rowOf(app, 'DP-1')).toMatchObject({
          playlist_id: 'mix',
          position: 1,
          phase: 'waiting',
        })
        yield* TestClock.adjust(MINUTE)
        yield* eventually('rotates on', () => showing(app, 'DP-1') === 'steam:c')
      }),
    ))
})

// ── Controls ───────────────────────────────────────────────────────────────

describe('pause and resume', () => {
  it('pause freezes the backend and the clock; resume continues with the time left', () =>
    run(
      Effect.gen(function* () {
        const app = yield* boot()
        yield* seed(app)
        yield* app.dispatch({ kind: 'start', screens: ['DP-1'], playlistId: 'mix' })
        yield* TestClock.adjust(20_000)

        expect(yield* app.dispatch({ kind: 'pause' })).toEqual({ changed: ['DP-1'], failed: [] })
        expect(liveBackends('DP-1')[0].paused).toBe(true)
        expect(yield* rowOf(app, 'DP-1')).toMatchObject({
          phase: 'paused',
          due_at: null,
          remaining_ms: 40_000,
        })
        yield* TestClock.adjust(10 * MINUTE)
        yield* settle
        expect(showing(app, 'DP-1')).toBe('steam:a')

        expect(yield* app.dispatch({ kind: 'resume' })).toEqual({ changed: ['DP-1'], failed: [] })
        expect(liveBackends('DP-1')[0].paused).toBe(false)
        expect(app.rotation.rotations().get('DP-1')?.dueAt).toBe(10 * MINUTE + 20_000 + 40_000)
        yield* TestClock.adjust(40_000 - 1)
        yield* settle
        expect(showing(app, 'DP-1')).toBe('steam:a')
        yield* TestClock.adjust(1)
        yield* eventually('switches', () => showing(app, 'DP-1') === 'steam:b')
      }),
    ))
})

describe('next and previous', () => {
  it('switch at once and start a full interval; previous wraps to the end', () =>
    run(
      Effect.gen(function* () {
        const app = yield* boot()
        yield* seed(app)
        yield* app.dispatch({ kind: 'start', screens: ['DP-1'], playlistId: 'mix' })
        yield* TestClock.adjust(50_000)

        yield* app.dispatch({ kind: 'next' })
        expect(showing(app, 'DP-1')).toBe('steam:b')
        expect(app.rotation.rotations().get('DP-1')?.dueAt).toBe(50_000 + MINUTE)

        yield* app.dispatch({ kind: 'previous', screens: ['DP-1'] })
        yield* app.dispatch({ kind: 'previous', screens: ['DP-1'] })
        expect(showing(app, 'DP-1')).toBe('steam:c')

        // The old deadline does nothing
        yield* TestClock.adjust(10_000)
        yield* settle
        expect(showing(app, 'DP-1')).toBe('steam:c')
      }),
    ))

  it('keep a paused screen paused, on the new item, with a full interval left', () =>
    run(
      Effect.gen(function* () {
        const app = yield* boot()
        yield* seed(app)
        yield* app.dispatch({ kind: 'start', screens: ['DP-1'], playlistId: 'mix' })
        yield* app.dispatch({ kind: 'pause' })

        yield* app.dispatch({ kind: 'next' })

        expect(app.shows('DP-1')).toMatchObject({
          paused: true,
          item: { wallpaperId: 'steam:b' },
        })
        expect(liveBackends('DP-1')[0].paused).toBe(true)
        expect(yield* rowOf(app, 'DP-1')).toMatchObject({
          position: 1,
          phase: 'paused',
          remaining_ms: MINUTE,
        })
      }),
    ))

  it('finish a switch whose caller went away, and switch again on schedule', () =>
    run(
      Effect.gen(function* () {
        const app = yield* boot()
        yield* seed(app)
        yield* app.dispatch({ kind: 'start', screens: ['DP-1'], playlistId: 'mix' })
        const release = Promise.withResolvers<void>()
        gates.set(id('b'), release.promise)

        // The caller is interrupted while b starts, as when a window reload closes its RPC port
        const step = yield* Effect.forkChild(app.dispatch({ kind: 'next' }))
        yield* eventually('b is starting', () => renderer.start.mock.calls.length === 2)
        yield* Fiber.interrupt(step)
        release.resolve()

        yield* eventually(
          'the next switch is armed',
          () => app.rotation.rotations().get('DP-1')?.phase === 'waiting',
        )
        expect(showing(app, 'DP-1')).toBe('steam:b')
        yield* TestClock.adjust(MINUTE)
        yield* eventually('c shows on schedule', () => showing(app, 'DP-1') === 'steam:c')
      }),
    ))

  it('refuse a screen with no rotation', () =>
    run(
      Effect.gen(function* () {
        const app = yield* boot()
        yield* seed(app)

        expect(yield* app.dispatch({ kind: 'next', screens: ['DP-1'] })).toEqual({
          changed: [],
          failed: [{ screen: 'DP-1', reason: 'not-rotating' }],
        })
      }),
    ))
})

// ── Playlist changes ───────────────────────────────────────────────────────

describe('reload', () => {
  it('keeps the item showing when it is still in the edited playlist, and its deadline', () =>
    run(
      Effect.gen(function* () {
        const app = yield* boot()
        yield* seed(app)
        yield* app.dispatch({ kind: 'start', screens: ['DP-1'], playlistId: 'mix' })
        yield* app.dispatch({ kind: 'next' })
        const before = yield* rowOf(app, 'DP-1')

        yield* playlist(app, 'mix', ['c', 'b', 'd'])
        yield* app.dispatch({ kind: 'reload', playlistId: 'mix' })

        expect(renderer.start).toHaveBeenCalledTimes(2)
        expect(yield* rowOf(app, 'DP-1')).toMatchObject({
          sequence: JSON.stringify([id('c'), id('b'), id('d')]),
          position: 1,
          phase: 'waiting',
          due_at: before.due_at,
          revision: before.revision + 1,
        })
        yield* TestClock.adjust(MINUTE)
        yield* eventually('goes on in the new order', () => showing(app, 'DP-1') === 'steam:d')
      }),
    ))

  it('switches at once to the item that took the place of one that was removed', () =>
    run(
      Effect.gen(function* () {
        const app = yield* boot()
        yield* seed(app)
        yield* app.dispatch({ kind: 'start', screens: ['DP-1'], playlistId: 'mix' })
        yield* app.dispatch({ kind: 'next' })

        yield* playlist(app, 'mix', ['a', 'c'])
        yield* app.dispatch({ kind: 'reload', playlistId: 'mix' })

        expect(showing(app, 'DP-1')).toBe('steam:c')
        expect(yield* rowOf(app, 'DP-1')).toMatchObject({ position: 1, phase: 'waiting' })
      }),
    ))

  it('shortens the wait when the interval was shortened', () =>
    run(
      Effect.gen(function* () {
        const app = yield* boot()
        yield* seed(app)
        yield* app.dispatch({ kind: 'start', screens: ['DP-1'], playlistId: 'mix' })

        yield* playlist(app, 'mix', ['a', 'b', 'c'], { delay: 0.5 })
        yield* app.dispatch({ kind: 'reload', playlistId: 'mix' })
        yield* TestClock.adjust(30_000)

        yield* eventually('switches sooner', () => showing(app, 'DP-1') === 'steam:b')
      }),
    ))

  it('ends the rotations of a deleted playlist, leaving their screens on their wallpaper', () =>
    run(
      Effect.gen(function* () {
        const app = yield* boot()
        yield* seed(app)
        yield* app.dispatch({ kind: 'start', screens: ['DP-1', 'HDMI-1'], playlistId: 'mix' })
        yield* app.dispatch({ kind: 'start', screens: ['eDP-1'], playlistId: 'pair' })

        yield* exec(app, `DELETE FROM playlists WHERE id = 'mix'`)
        expect(yield* app.dispatch({ kind: 'reload', playlistId: 'mix' })).toEqual({
          changed: ['DP-1', 'HDMI-1'],
          failed: [],
        })
        yield* TestClock.adjust(MINUTE)
        yield* eventually('pair goes on', () => showing(app, 'eDP-1') === 'steam:e')

        expect([...app.rotation.rotations().keys()]).toEqual(['eDP-1'])
        expect(showing(app, 'DP-1')).toBe('steam:a')
        expect(app.shows('DP-1')?.live).toBe(true)
        expect(yield* savedScreen(app, 'DP-1')).toEqual({
          wallpaper_id: 'steam:a',
          playlist_id: null,
          paused: 0,
        })
      }),
    ))

  it('ends the rotations of a playlist edited to nothing', () =>
    run(
      Effect.gen(function* () {
        const app = yield* boot()
        yield* seed(app)
        yield* app.dispatch({ kind: 'start', screens: ['DP-1'], playlistId: 'mix' })

        yield* playlist(app, 'mix', [])
        yield* app.dispatch({ kind: 'reload', playlistId: 'mix' })

        expect(app.rotation.rotations().size).toBe(0)
        expect(yield* rowOf(app, 'DP-1')).toBeUndefined()
      }),
    ))
})

describe('shuffle', () => {
  it('plays a shuffled cycle, shuffles again when it wraps, and previous steps back across it', () =>
    run(
      Effect.gen(function* () {
        const app = yield* boot()
        yield* seed(app)
        yield* playlist(app, 'mix', ['a', 'b', 'c'], { order: 'random' })
        yield* app.dispatch({ kind: 'start', screens: ['DP-1'], playlistId: 'mix' })

        // With every random pick 0, Fisher–Yates turns a, b, c into b, c, a
        expect((yield* rowOf(app, 'DP-1')).sequence).toBe(
          JSON.stringify([id('b'), id('c'), id('a')]),
        )
        const seen = [showing(app, 'DP-1')]
        for (let step = 0; step < 3; step++) {
          yield* app.dispatch({ kind: 'next' })
          seen.push(showing(app, 'DP-1'))
        }

        expect(seen).toEqual(['steam:b', 'steam:c', 'steam:a', 'steam:c'])
        // The new cycle starts with the item shown last, so it is not repeated
        expect(yield* rowOf(app, 'DP-1')).toMatchObject({
          sequence: JSON.stringify([id('a'), id('c'), id('b')]),
          position: 1,
        })
        yield* app.dispatch({ kind: 'previous' })
        expect(showing(app, 'DP-1')).toBe('steam:a')
      }),
    ))
})

// ── Missing files and failed starts ────────────────────────────────────────

describe('missing files and retries', () => {
  it('tries every item once in a failure streak that crosses the shuffle boundary', () =>
    run(
      Effect.gen(function* () {
        const app = yield* boot()
        yield* seed(app)
        yield* playlist(app, 'mix', ['a', 'b', 'c'], { order: 'random' })
        // Shuffled to b, c, a; a shows last in the cycle
        yield* app.dispatch({ kind: 'start', screens: ['DP-1'], playlistId: 'mix' })
        yield* app.dispatch({ kind: 'next' })
        yield* app.dispatch({ kind: 'next' })
        expect(showing(app, 'DP-1')).toBe('steam:a')
        missing.add('/wp/b')
        missing.add('/wp/c')

        // The wrap reshuffles to a, c, b at c; the streak then tries b and comes back to a
        yield* TestClock.adjust(MINUTE)
        yield* eventually('comes back to a', async () => {
          const row = await Effect.runPromise(rowOf(app, 'DP-1'))
          return row?.phase === 'waiting'
        })

        expect(yield* rowOf(app, 'DP-1')).toMatchObject({ position: 0, failures: 0 })
        expect(app.rotation.rotations().get('DP-1')?.wallpaperId).toBe('steam:a')
      }),
    ))

  it('keeps waiting out a retry after a restart, rather than trying at once', () =>
    run(
      Effect.gen(function* () {
        const app = yield* boot()
        yield* seed(app)
        yield* app.dispatch({ kind: 'start', screens: ['DP-1'], playlistId: 'mix' })
        failures.set(id('b'), { ok: false, reason: 'exited-early' })
        yield* TestClock.adjust(MINUTE)
        yield* eventually('b failed', async () => {
          const row = await Effect.runPromise(rowOf(app, 'DP-1'))
          return row?.failures === 1
        })
        expect(yield* rowOf(app, 'DP-1')).toMatchObject({
          position: 2,
          phase: 'applying',
          due_at: MINUTE + 2_000,
        })
        yield* app.kill
        yield* TestClock.adjust(500)

        const again = yield* boot()
        yield* again.restore()
        expect(startsOf('c')).toHaveLength(0)
        yield* TestClock.adjust(1_499)
        yield* settle
        expect(startsOf('c')).toHaveLength(0)
        yield* TestClock.adjust(1)
        yield* eventually('c shows on time', () => showing(again, 'DP-1') === 'steam:c')
      }),
    ))

  it('steps back past an item that is not installed when going to the previous one', () =>
    run(
      Effect.gen(function* () {
        const app = yield* boot()
        yield* seed(app)
        yield* app.dispatch({ kind: 'start', screens: ['DP-1'], playlistId: 'mix' })
        yield* app.dispatch({ kind: 'next' })
        yield* app.dispatch({ kind: 'next' })
        expect(showing(app, 'DP-1')).toBe('steam:c')
        missing.add('/wp/b')

        yield* app.dispatch({ kind: 'previous' })

        expect(showing(app, 'DP-1')).toBe('steam:a')
      }),
    ))

  it('retries backwards after a failed start when going to the previous one', () =>
    run(
      Effect.gen(function* () {
        const app = yield* boot()
        yield* seed(app)
        yield* app.dispatch({ kind: 'start', screens: ['DP-1'], playlistId: 'mix' })
        yield* app.dispatch({ kind: 'next' })
        yield* app.dispatch({ kind: 'next' })
        failures.set(id('b'), { ok: false, reason: 'exited-early' })

        yield* app.dispatch({ kind: 'previous' })
        expect(yield* rowOf(app, 'DP-1')).toMatchObject({ position: 0, failures: 1 })
        yield* TestClock.adjust(2_000)

        yield* eventually('a shows', () => showing(app, 'DP-1') === 'steam:a')
      }),
    ))

  it('skips an item whose files are gone, after one library scan, and counts it', () =>
    run(
      Effect.gen(function* () {
        const app = yield* boot()
        yield* seed(app)
        missing.add('/wp/b')
        yield* app.dispatch({ kind: 'start', screens: ['DP-1'], playlistId: 'mix' })

        yield* TestClock.adjust(MINUTE)
        yield* eventually('skips to c', () => showing(app, 'DP-1') === 'steam:c')

        expect(rescan).toHaveBeenCalledOnce()
        expect(renderer.start.mock.calls.map(([request]) => request.item.wallpaperId)).toEqual([
          'steam:a',
          'steam:c',
        ])
        // A show that worked clears the count
        expect(yield* rowOf(app, 'DP-1')).toMatchObject({ position: 2, failures: 0 })
      }),
    ))

  it('ends the rotation after a full cycle of items that are not installed', () =>
    run(
      Effect.gen(function* () {
        const app = yield* boot()
        yield* seed(app)
        for (const item of ['a', 'b', 'c']) missing.add(`/wp/${item}`)

        const result = yield* app.dispatch({ kind: 'start', screens: ['DP-1'], playlistId: 'mix' })

        expect(result).toEqual({
          changed: [],
          failed: [{ screen: 'DP-1', reason: 'nothing-playable' }],
        })
        expect(renderer.start).not.toHaveBeenCalled()
        expect(yield* rowOf(app, 'DP-1')).toBeUndefined()
      }),
    ))

  it('retries the next item after a pause when a start fails, and ends after a full cycle', () =>
    run(
      Effect.gen(function* () {
        const app = yield* boot()
        yield* seed(app)
        yield* app.dispatch({ kind: 'start', screens: ['DP-1'], playlistId: 'mix' })
        for (const item of ['b', 'c', 'a']) {
          failures.set(id(item), { ok: false, reason: 'exited-early' })
        }

        yield* TestClock.adjust(MINUTE)
        yield* eventually('b failed', async () => {
          const row = await Effect.runPromise(rowOf(app, 'DP-1'))
          return row?.failures === 1
        })
        expect(yield* rowOf(app, 'DP-1')).toMatchObject({ position: 2, phase: 'applying' })
        // The first retry waits 2 s, the next 4 s
        yield* TestClock.adjust(2_000)
        yield* eventually('c failed', async () => {
          const row = await Effect.runPromise(rowOf(app, 'DP-1'))
          return row?.failures === 2
        })
        yield* TestClock.adjust(4_000)
        yield* eventually(
          'ends',
          async () => (await Effect.runPromise(rowOf(app, 'DP-1'))) === undefined,
        )
        expect(app.rotation.rotations().size).toBe(0)
      }),
    ))
})

// ── Suspend ────────────────────────────────────────────────────────────────

describe('wake', () => {
  it('switches once when the deadline passed during suspend, replaying none', () => {
    // Suspend moves the wall clock on while Node's timers stand still
    let suspended = 0
    return run(
      Effect.gen(function* () {
        const inner = yield* TestClock.testClockWith((testClock) => Effect.succeed(testClock))
        const wall: TestClock.TestClock = {
          ...inner,
          adjust: (duration) => inner.adjust(duration),
          setTime: (timestamp) => inner.setTime(timestamp),
          withLive: (effect) => inner.withLive(effect),
          currentTimeMillisUnsafe: () => inner.currentTimeMillisUnsafe() + suspended,
          currentTimeMillis: Effect.sync(() => inner.currentTimeMillisUnsafe() + suspended),
          currentTimeNanosUnsafe: () =>
            inner.currentTimeNanosUnsafe() + BigInt(suspended) * 1_000_000n,
          currentTimeNanos: Effect.sync(
            () => inner.currentTimeNanosUnsafe() + BigInt(suspended) * 1_000_000n,
          ),
          monotonicTimeNanosUnsafe: () => inner.monotonicTimeNanosUnsafe(),
          monotonicTimeNanos: inner.monotonicTimeNanos,
          sleep: (duration) => inner.sleep(duration),
        }
        yield* Effect.gen(function* () {
          const app = yield* boot()
          yield* seed(app)
          yield* app.dispatch({ kind: 'start', screens: ['DP-1'], playlistId: 'mix' })
          yield* TestClock.adjust(10_000)
          suspended = 5 * MINUTE

          expect(yield* app.dispatch({ kind: 'wake' })).toEqual({ changed: ['DP-1'], failed: [] })
          yield* eventually('switches once', () => showing(app, 'DP-1') === 'steam:b')
          yield* settle

          expect(renderer.start).toHaveBeenCalledTimes(2)
          expect(app.rotation.rotations().get('DP-1')?.dueAt).toBe(10_000 + 5 * MINUTE + MINUTE)
          // The timer from before the suspend was replaced, so it does not switch again
          yield* TestClock.adjust(50_000)
          yield* settle
          expect(showing(app, 'DP-1')).toBe('steam:b')
        }).pipe(Effect.provideService(Clock.Clock, wall))
      }),
    )
  })

  it('waits for the rest of the time when the deadline has not passed', () =>
    run(
      Effect.gen(function* () {
        const app = yield* boot()
        yield* seed(app)
        yield* app.dispatch({ kind: 'start', screens: ['DP-1'], playlistId: 'mix' })
        yield* TestClock.adjust(10_000)

        yield* app.dispatch({ kind: 'wake' })
        yield* TestClock.adjust(50_000 - 1)
        yield* settle
        expect(showing(app, 'DP-1')).toBe('steam:a')
        yield* TestClock.adjust(1)
        yield* eventually('switches', () => showing(app, 'DP-1') === 'steam:b')
        expect(renderer.start).toHaveBeenCalledTimes(2)
      }),
    ))
})

// ── Without a database ─────────────────────────────────────────────────────

describe('when the database cannot be opened', () => {
  it('still restores the other screens, and finds no playlist to start', () =>
    run(
      Effect.gen(function* () {
        const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
        const app = yield* boot({ brokenDatabase: true })

        const restored = yield* app.dispatch({
          kind: 'restore',
          others: async (current: ReadonlyMap<string, ScreenState>) =>
            current.size === 0
              ? [
                  {
                    screens: ['DP-1'],
                    item: {
                      kind: 'wallpaper-engine',
                      wallpaperId: id('w'),
                      options: { backgroundId: '/wp/w' },
                    },
                  },
                ]
              : [],
        })
        const started = yield* app.dispatch({
          kind: 'start',
          screens: ['DP-1'],
          playlistId: 'mix',
        })

        expect(restored.shown?.shown).toEqual(['DP-1'])
        expect(started.failed).toEqual([{ screen: 'DP-1', reason: 'no-playlist' }])
        error.mockRestore()
      }),
    ))
})

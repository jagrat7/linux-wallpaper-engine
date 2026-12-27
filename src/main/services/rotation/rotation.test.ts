import * as fs from 'node:fs'
import * as path from 'node:path'
import { Schema } from 'effect'
import fc from 'fast-check'
import { TestClock } from 'effect/testing'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vite-plus/test'
import {
  DEFAULT_DAY_NIGHT,
  DEFAULT_PLAYLIST_SETTINGS,
  type DayNight,
  type PlaylistDraft,
  type PlaylistSettings,
} from '@wallpaperx/contracts/playlist'
import type { WallpaperKey } from '@wallpaperx/contracts/provider'
import { WINDOW_SCREEN } from '@wallpaperx/contracts/wallpaper'
import { bootApp } from '#test/helpers/app'
import { params, timeout } from '#test/helpers/arbitraries'
import { processAlive, waitFor, writeFakeSwaybg } from '#test/helpers/fake-commands'
import { pacedClock } from '#test/helpers/paced-clock'
import { createTestEnv } from '#test/helpers/test-env'
import { DatabaseService } from '../database/database'
import { nextChange } from '../../../shared/utils/day-night'
import { SettingsService } from '../settings'
import { SystemThemeService } from '../system-theme/system-theme'
import { RotationService } from './rotation'

// Playlists on the real supervisor, renderers and SQLite, driven through the
// playlist and wallpaper routes as the UI drives them. An interval passes when
// the test moves the clock. What a screen shows is read from the live fake
// backends' argv, never from the services.

const IDS = ['401', '402', '403', '404', '405'].map((id) => `600000${id}`)
const env = createTestEnv({ wallpapers: IDS.map((id) => ({ id, title: `W${id.at(-1)}` })) })
const SCREENS = [env.screen('DP-1'), env.screen('HDMI-A-1')]
const [A, B] = SCREENS
const MINUTE = 60_000
const START = 1_800_000_000_000

const folderOf = (wallpaper: number) => env.steam.folderOf({ id: IDS[wallpaper] })
const keyOf = (wallpaper: number): WallpaperKey => `steam:${IDS[wallpaper]}`

/** A launch of the app at `at` on the clock, with the routes the UI calls. */
const launch = async (at: number) => {
  const clock = pacedClock(at)
  const app = await bootApp(env, { layer: clock.layer })
  const { inProcessCaller } = await import('../../rpc/client')
  const { PlaylistRpcs } = await import('../../../shared/rpc/playlist')
  const { SettingsRpcs } = await import('../../../shared/rpc/settings')
  const { WallpaperRpcs } = await import('../../../shared/rpc/wallpaper')
  const { PlaylistHandlers } = await import('../../rpc/routes/playlist')
  const { SettingsHandlers } = await import('../../rpc/routes/settings')
  const { WallpaperHandlers } = await import('../../rpc/routes/wallpaper')
  const rotation = app.service(RotationService)
  return {
    app,
    playlist: inProcessCaller(PlaylistRpcs, PlaylistHandlers, app.runtime),
    settings: inProcessCaller(SettingsRpcs, SettingsHandlers, app.runtime),
    wallpaper: inProcessCaller(WallpaperRpcs, WallpaperHandlers, app.runtime),
    /** What main does at launch. */
    restore: () => app.run(rotation.dispatch({ kind: 'restore' })),
    /** The machine sleeps for `ms`, then main hears it woke. */
    async suspend(ms: number) {
      clock.suspend(ms)
      await app.run(rotation.dispatch({ kind: 'wake' }))
    },
    advance: (ms: number) => app.run(TestClock.adjust(ms)),
    /** Ends the app as a SIGKILL would: its backends go on running, and nothing more is saved. */
    async crash() {
      await app.run(app.service(DatabaseService).close)
      await app.runtime.dispose()
    },
  }
}
type Launch = Awaited<ReturnType<typeof launch>>

let real: Launch

const killBackends = async () => {
  for (const { pid } of env.liveBackends()) process.kill(pid, 'SIGKILL')
  await waitFor(env.liveBackends, (live) => live.length === 0)
}

/** A fresh database and a library of every wallpaper, on disk. */
const freshLaunch = async () => {
  fs.rmSync(env.dbPath, { force: true })
  for (const [index, id] of IDS.entries()) {
    env.steam.remove({ id })
    env.steam.add({ id, title: `W${index + 1}` })
  }
  real = await launch(START)
  await real.app.run(real.app.service(SettingsService).resetSettings)
  await real.app.seedLibrary(
    IDS.map((id, index) => ({ id: `steam:${id}`, path: folderOf(index), title: `W${index + 1}` })),
  )
  await real.restore()
}

const quit = async () => {
  await real.app.quit()
  await waitFor(env.liveBackends, (live) => live.length === 0)
}

afterAll(() => env.dispose())

// ── What can be seen from outside ──────────────────────────────────────────

/** Waits up to 3 s for `read` to give `want`, and fails showing the difference when it does not. */
const eventually = async (read: () => unknown, want: unknown) => {
  const wanted = JSON.stringify(want)
  await waitFor(
    async () => JSON.stringify(await read()),
    (found) => found === wanted,
    {
      timeoutMs: 3000,
    },
  ).catch(() => {})
  expect(await read()).toEqual(want)
}

/** Each live backend's screens and the file it shows, from its argv, first screen first. */
const backends = () =>
  env
    .liveBackends()
    .map(({ args, stopped, pid }) => {
      const flag = args.includes('--image') ? '--image' : '--bg'
      const screens = args.flatMap((arg, index) =>
        ['--screen-root', '--output'].includes(args[index - 1]) ? arg : [],
      )
      return { screens, shows: args[args.indexOf(flag) + 1], paused: stopped, pid, args }
    })
    .toSorted((a, b) => (a.screens[0] < b.screens[0] ? -1 : 1))

const shownOnScreens = () =>
  backends()
    .flatMap(({ screens, shows: shown }) =>
      (screens.length > 0 ? screens : [WINDOW_SCREEN]).map((screen) => `${screen} ${shown}`),
    )
    .toSorted()

/** Expects each screen in `want`, and no other, to show that wallpaper, by number or by file. */
const shows = (want: Record<string, number | string>) =>
  eventually(
    shownOnScreens,
    Object.entries(want)
      .map(([screen, shown]) => `${screen} ${typeof shown === 'number' ? folderOf(shown) : shown}`)
      .toSorted(),
  )

interface Row {
  screen: string
  half: string
  phase: string
  position: number
  due_at: number | null
  remaining_ms: number | null
  sequence: string
  failures: number
}
const rows = () => real.app.sql<Row>('SELECT * FROM playlist_rotations ORDER BY screen')

const keysIn = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Array(Schema.String)))

/** The rows as the model writes them: what is left of the interval under one name. */
const rowsAsModel = async () =>
  (await rows()).map((row) => ({
    screen: row.screen,
    phase: row.phase,
    position: row.position,
    due: row.phase === 'paused' ? row.remaining_ms : row.due_at,
    sequence: keysIn(row.sequence),
  }))

/** The rotation rows once `ready` holds of them. */
const settledRows = async (ready: (found: readonly Row[]) => boolean) => {
  await waitFor(rows, ready, { timeoutMs: 3000 }).catch(() => {})
  return rows()
}
const waiting = (found: readonly Row[]) => found.every(({ phase }) => phase === 'waiting')

const draft = (
  items: readonly WallpaperKey[],
  settings: Partial<PlaylistSettings> = {},
  name = 'Mix',
): PlaylistDraft => ({
  name,
  items: [...items],
  settings: { ...DEFAULT_PLAYLIST_SETTINGS, delay: 10, ...settings },
})

const create = async (...given: Parameters<typeof draft>) => {
  const { id } = await real.playlist('playlist.create', draft(...given))
  return String(id)
}

/** An image in the library, by its path. */
const addImage = async (name: string) => {
  const image = path.join(env.home, 'Pictures', `${name}.png`)
  fs.mkdirSync(path.dirname(image), { recursive: true })
  fs.writeFileSync(image, 'png')
  await real.app.sql(
    `INSERT INTO wallpapers (id, provider, provider_item_id, kind, title, path, on_disk)
     VALUES (?, 'local', ?, 'image', ?, ?, 1)`,
    [`local:${image}`, image, name, image],
  )
  return image
}

/** The key of the item the one rotation is on, once it waits. */
const itemShown = async () => {
  const [{ sequence, position }] = await settledRows(waiting)
  return keysIn(sequence)[position]
}

/** A playlist of `wallpapers` playing on `screens`, on its first item. */
const playing = async (
  wallpapers: readonly number[],
  { screens = [A], ...settings }: Partial<PlaylistSettings> & { screens?: string[] } = {},
) => {
  const id = await create(wallpapers.map(keyOf), settings)
  for (const screen of screens) {
    expect(await real.playlist('playlist.start', { playlistId: id, screen })).toMatchObject({
      success: true,
    })
  }
  return id
}

// ── The model ──────────────────────────────────────────────────────────────
// Random commands against a toy version of the rules: a playlist screen shows
// its item until the interval is up, then the next one, and a user's command
// wins over the clock. Items differ from their neighbours, so every switch is seen.

const DELAY = 10 * MINUTE

interface Playing {
  playlist: string
  items: number[]
  position: number
  /** When the next switch is due, or the time left while paused. */
  due: number
}
type Screen = { wallpaper: number; paused: boolean; playing?: Playing }
interface Model {
  now: number
  playlists: { id: string; items: number[] }[]
  screens: Map<string, Screen>
}

const put = (model: Model, screen: string, state: Playing, paused: boolean) =>
  model.screens.set(screen, { wallpaper: state.items[state.position], paused, playing: state })

const step = (model: Model, screen: string, by: number) => {
  const shown = model.screens.get(screen)
  if (!shown?.playing) return
  const { items, position } = shown.playing
  put(
    model,
    screen,
    {
      ...shown.playing,
      position: (position + by + items.length) % items.length,
      due: shown.paused ? DELAY : model.now + DELAY,
    },
    shown.paused,
  )
}

/** Every playlist screen whose time is up at `model.now` switches once. */
const passTime = (model: Model) => {
  for (const [screen, { playing: state, paused }] of model.screens) {
    if (state && !paused && state.due <= model.now) step(model, screen, 1)
  }
}

const check = async (model: Model) => {
  await shows(Object.fromEntries([...model.screens].map(([s, { wallpaper }]) => [s, wallpaper])))
  const live = backends()
  for (const [screen, { paused, playing: state }] of model.screens) {
    const backend = live.find(({ screens }) => screens.includes(screen))
    expect({ screen, paused: backend?.paused }).toEqual({ screen, paused })
    // A switch on one screen must never restart another
    if (state) expect(backend?.screens).toEqual([screen])
  }

  const expected = [...model.screens]
    .flatMap(([screen, { playing: state, paused }]) =>
      state
        ? {
            screen,
            phase: paused ? 'paused' : 'waiting',
            position: state.position,
            due: state.due,
            sequence: state.items.map(keyOf),
          }
        : [],
    )
    .toSorted((a, b) => (a.screen < b.screen ? -1 : 1))
  await eventually(rowsAsModel, expected)

  const active = await real.playlist('playlist.active', undefined)
  expect(
    active.map(({ screen, wallpaperId, paused }) => ({ screen, wallpaperId, paused })),
  ).toEqual(
    [...real.app.service(RotationService).rotations().keys()].map((screen) => {
      const shown = model.screens.get(screen)
      return { screen, wallpaperId: keyOf(shown?.wallpaper ?? -1), paused: shown?.paused }
    }),
  )
}

type Command = fc.AsyncCommand<Model, null>
const command = (
  name: string,
  run: (model: Model) => Promise<unknown>,
  when: (model: Readonly<Model>) => boolean = () => true,
): Command => ({
  check: when,
  async run(model) {
    await run(model)
    await check(model)
  },
  toString: () => name,
})
const onScreens = (screen: string | undefined) => (screen ? [screen] : SCREENS)
const anyScreen = fc.option(fc.constantFrom(...SCREENS), { nil: undefined })

const start = fc.tuple(fc.nat(1), anyScreen).map(([pick, screen]) =>
  command(`start(#${pick}, ${screen ?? 'all'})`, async (model) => {
    const { id, items } = model.playlists[pick]
    expect(await real.playlist('playlist.start', { playlistId: id, screen })).toMatchObject({
      success: true,
    })
    for (const target of onScreens(screen)) {
      put(model, target, { playlist: id, items, position: 0, due: model.now + DELAY }, false)
    }
  }),
)
const commands: fc.Arbitrary<Command>[] = [
  start,
  fc.constantFrom(0.4, 1, 1.3).map((intervals) =>
    command(`wait(${intervals})`, async (model) => {
      model.now += intervals * DELAY
      await real.advance(intervals * DELAY)
      passTime(model)
    }),
  ),
  fc.tuple(fc.constantFrom('next', 'previous'), anyScreen).map(([direction, screen]) =>
    command(
      `${direction}(${screen ?? 'all'})`,
      async (model) => {
        const screens = screen ? [screen] : undefined
        await real.playlist('playlist.step', { direction, screens })
        for (const target of onScreens(screen)) step(model, target, direction === 'next' ? 1 : -1)
      },
      (model) => [...model.screens.values()].some((shown) => shown.playing),
    ),
  ),
  fc.tuple(fc.boolean(), anyScreen).map(([paused, screen]) =>
    command(`${paused ? 'pause' : 'resume'}(${screen ?? 'all'})`, async (model) => {
      await real.wallpaper(paused ? 'wallpaper.pause' : 'wallpaper.resume', { screen })
      for (const target of onScreens(screen)) {
        const shown = model.screens.get(target)
        if (!shown || shown.paused === paused) continue
        shown.paused = paused
        // The time left when it paused, and that long again from when it resumes
        if (shown.playing) {
          shown.playing = {
            ...shown.playing,
            due: paused ? shown.playing.due - model.now : model.now + shown.playing.due,
          }
        }
      }
    }),
  ),
  fc.tuple(fc.nat(IDS.length - 1), fc.constantFrom(...SCREENS)).map(([wallpaper, screen]) =>
    command(`apply(${wallpaper}, ${screen})`, async (model) => {
      const backgroundId = folderOf(wallpaper)
      await real.wallpaper('wallpaper.setWallpaper', { backgroundId, screen })
      model.screens.set(screen, { wallpaper, paused: false })
    }),
  ),
  anyScreen.map((screen) =>
    command(`stop(${screen ?? 'all'})`, async (model) => {
      await real.wallpaper('wallpaper.stopWalpaper', { screen })
      for (const target of onScreens(screen)) model.screens.delete(target)
    }),
  ),
  fc.nat(1).map((pick) =>
    command(`stopPlaylist(#${pick})`, async (model) => {
      const playlistId = model.playlists[pick].id
      await real.playlist('playlist.stop', { playlistId })
      for (const [screen, shown] of model.screens) {
        if (shown.playing?.playlist === playlistId) model.screens.delete(screen)
      }
    }),
  ),
  fc.tuple(fc.nat(1), fc.shuffledSubarray([...IDS.keys()], { minLength: 2 })).map(([pick, items]) =>
    command(`edit(#${pick}, ${items.join('')})`, async (model) => {
      const playlist = model.playlists[pick]
      await real.playlist('playlist.update', {
        id: playlist.id,
        playlist: draft(items.map(keyOf), {}, `Playlist ${pick}`),
      })
      playlist.items = items
      for (const [screen, { playing: state, paused, wallpaper }] of model.screens) {
        if (state?.playlist !== playlist.id) continue
        const kept = items.indexOf(wallpaper)
        put(
          model,
          screen,
          {
            ...state,
            items,
            // The item showing stays; the one that took a removed item's place shows at once
            position: kept === -1 ? Math.min(state.position, items.length - 1) : kept,
            due: kept !== -1 ? state.due : paused ? DELAY : model.now + DELAY,
          },
          paused,
        )
      }
    }),
  ),
  fc.constant(
    command('toggleSound', async () => {
      const { silent } = await real.settings('settings.get')
      await real.settings('settings.update', { silent: !silent })
      await waitFor(backends, (live) =>
        live.every(({ args }) => args.includes('--silent') === !silent),
      )
    }),
  ),
  // Weighed up by repeating: what a crash or a quit leaves is what this is for
  ...[0, 1].map(() =>
    fc.tuple(fc.boolean(), fc.constantFrom(0, 0.5, 3.5)).map(([crash, intervals]) =>
      command(`${crash ? 'crash' : 'quit'}(back after ${intervals})`, async (model) => {
        if (crash) await real.crash()
        else await quit()
        const left = env.liveBackends().map(({ pid }) => pid)
        expect(left).toHaveLength(crash ? left.length : 0)
        model.now += intervals * DELAY
        real = await launch(model.now)
        await real.restore()
        // However many intervals passed, each screen switches once
        passTime(model)
        await waitFor(
          () => left.filter(processAlive),
          (alive) => alive.length === 0,
        )
      }),
    ),
  ),
]

it(
  'plays, waits, switches and survives crashes as a model of the rules says',
  async () => {
    await fc.assert(
      fc.asyncProperty(
        start,
        fc.commands(commands, { maxCommands: 10, size: 'max' }),
        async (first, cmds) => {
          await freshLaunch()
          try {
            const playlists: Model['playlists'] = []
            for (const [index, items] of [
              [0, 1, 2],
              [3, 1, 4, 0],
            ].entries()) {
              const id = await create(items.map(keyOf), {}, `Playlist ${index}`)
              playlists.push({ id, items })
            }
            const sequence = function* () {
              yield first
              yield* cmds
            }
            await fc.asyncModelRun(
              () => ({ model: { now: START, playlists, screens: new Map() }, real: null }),
              sequence(),
            )
          } finally {
            await real.app.quit()
            await killBackends()
          }
        },
      ),
      params(8),
    )
  },
  timeout(90_000),
)

// ── Named cases ────────────────────────────────────────────────────────────

describe('a playlist', () => {
  beforeEach(freshLaunch)
  afterEach(async () => {
    await real.app.quit()
    await killBackends()
  })

  it('says why it cannot start, and leaves the screen as it was', async () => {
    await real.wallpaper('wallpaper.setWallpaper', { backgroundId: folderOf(4), screen: A })
    const refused = async (playlistId: string) => {
      const result = await real.playlist('playlist.start', { playlistId, screen: A })
      expect(result.success).toBe(false)
      return result
    }
    expect((await refused('gone')).error).toBe('Playlist not found')
    expect((await refused(await create([], {}, 'Empty'))).error).toBe('Playlist has no wallpapers')

    fs.rmSync(folderOf(3), { recursive: true })
    expect((await refused(await create([keyOf(3)], {}, 'Gone'))).error).toBe(
      'None of the playlist’s wallpapers are installed',
    )
    await shows({ [A]: 4 })
    expect(await rows()).toEqual([])
  })

  it('offers to install a missing backend, and does not start later by itself', async () => {
    const binary = path.join(env.bin.binDir, 'linux-wallpaperengine')
    const id = await create([0, 1].map(keyOf))
    fs.renameSync(binary, `${binary}.away`)
    try {
      expect(await real.playlist('playlist.start', { playlistId: id, screen: A })).toMatchObject({
        success: false,
        missingBackend: true,
      })
      expect(await rows()).toEqual([])
    } finally {
      fs.renameSync(`${binary}.away`, binary)
    }
  })

  it('says which kind of wallpaper has no backend, so the right one is offered', async () => {
    for (const program of ['swaybg', 'awww', 'awww-daemon']) {
      fs.rmSync(path.join(env.bin.binDir, program), { force: true })
    }
    const image = await addImage('Dunes')
    const id = await create([`local:${image}`])
    expect(await real.playlist('playlist.start', { playlistId: id, screen: A })).toMatchObject({
      success: false,
      missingBackend: true,
      wallpaperKind: 'image',
    })
  })

  // Regression: #178 review, a rotation that gave up kept its row through a manual apply
  it('stays ended once a wallpaper is applied over it, after it gave up on a missing backend', async () => {
    const binary = path.join(env.bin.binDir, 'linux-wallpaperengine')
    await playing([0])
    await quit()
    fs.renameSync(binary, `${binary}.away`)
    real = await launch(START)
    await real.restore()
    fs.renameSync(`${binary}.away`, binary)
    // It runs no more, and its row waits for a launch that finds the backend
    expect(real.app.service(RotationService).rotations().size).toBe(0)
    expect(await rows()).toMatchObject([{ screen: A }])

    // The app looks for the program again after a few seconds
    await real.advance(MINUTE)
    await real.wallpaper('wallpaper.setWallpaper', { backgroundId: folderOf(4), screen: A })
    await shows({ [A]: 4 })
    await quit()
    real = await launch(START + 2 * MINUTE)
    await real.restore()
    await shows({ [A]: 4 })
    expect(await rows()).toEqual([])
  })

  it('mixes Wallpaper Engine wallpapers and images, each drawn by its own renderer', async () => {
    writeFakeSwaybg(env.bin)
    const image = await addImage('Dunes')
    const id = await create([keyOf(0), `local:${image}`], { overrides: { scaling: 'fit' } })
    await real.playlist('playlist.start', { playlistId: id, screen: A })
    await shows({ [A]: 0 })
    expect(backends()[0].args).toEqual(expect.arrayContaining(['--scaling', 'fit']))

    await real.advance(10 * MINUTE)
    await shows({ [A]: image })
    // The playlist's overrides reach the image renderer too
    expect(backends()[0].args).toEqual(expect.arrayContaining(['--mode', 'fit']))
    expect(await real.playlist('playlist.active', undefined)).toEqual([
      expect.objectContaining({ title: 'Dunes', wallpaperId: `local:${image}` }),
    ])

    await settledRows(waiting)
    await real.advance(10 * MINUTE)
    await shows({ [A]: 0 })
  })

  it('does not restart a wallpaper it already shows, unless the playlist’s overrides changed', async () => {
    const id = await playing([0])
    await shows({ [A]: 0 })
    const [{ pid }] = backends()
    await settledRows(waiting)
    await real.advance(10 * MINUTE)
    const due = START + 20 * MINUTE
    expect(await settledRows(([row]) => row.due_at === due)).toMatchObject([{ due_at: due }])
    expect(backends()[0].pid).toBe(pid)

    const quieter = draft([keyOf(0)], { overrides: { volume: 5 } })
    await real.playlist('playlist.update', { id, playlist: quieter })
    expect(backends()[0].pid).toBe(pid)
    await real.advance(10 * MINUTE)
    await waitFor(backends, ([backend]) => backend !== undefined && backend.pid !== pid)
    expect(backends()[0].args).toEqual(expect.arrayContaining(['--volume', '5']))
  })

  it('shows the saved item, with one backend, after a kill between saving a switch and showing it', async () => {
    await playing([0, 1, 2])
    await shows({ [A]: 0 })
    await real.crash()
    // The switch to the second item was saved, and its backend started, but the screen was not saved yet
    real = await launch(START)
    await real.app.sql(
      `UPDATE playlist_rotations SET position = 1, phase = 'applying', due_at = NULL`,
    )
    env.spawn(`linux-wallpaperengine --screen-root ${A} --bg ${folderOf(1)}`)
    await real.restore()
    await shows({ [A]: 1 })
    expect(await settledRows(waiting)).toMatchObject([{ position: 1, due_at: START + 10 * MINUTE }])
  })

  it('shortens the wait when its interval is shortened, and ends when it is deleted', async () => {
    const id = await playing([0, 1], { screens: SCREENS })
    await real.playlist('playlist.update', { id, playlist: draft([0, 1].map(keyOf), { delay: 1 }) })
    expect((await settledRows(waiting)).map(({ due_at }) => due_at)).toEqual([
      START + MINUTE,
      START + MINUTE,
    ])

    await real.playlist('playlist.delete', { id })
    expect(await rows()).toEqual([])
    await real.advance(5 * MINUTE)
    await shows({ [A]: 0, [B]: 0 })
  })

  it('shuffles every item once a cycle, never repeats across the wrap, and steps back over it', async () => {
    await playing([0, 1, 2, 3, 4], { order: 'random' })
    const seen: string[] = []
    for (let index = 0; index < 11; index++) {
      seen.push(await itemShown())
      await real.playlist('playlist.step', { direction: 'next' })
    }
    const all = IDS.map((id) => `steam:${id}`).toSorted()
    expect(seen.slice(0, 5).toSorted()).toEqual(all)
    // The last item of a cycle leads the next, so each later cycle adds the four others
    expect(seen.slice(4, 9).toSorted()).toEqual(all)
    for (const [index, id] of seen.entries()) expect(id).not.toBe(seen[index + 1])

    await real.playlist('playlist.step', { direction: 'previous' })
    expect(await itemShown()).toBe(seen.at(-1))
  })

  it('skips items whose files are gone, both ways, and ends when none is left', async () => {
    await playing([0, 1, 2])
    fs.rmSync(folderOf(1), { recursive: true })
    await real.playlist('playlist.step', { direction: 'next' })
    await shows({ [A]: 2 })
    await real.playlist('playlist.step', { direction: 'previous' })
    await shows({ [A]: 0 })
    expect(await settledRows(waiting)).toMatchObject([{ position: 0, failures: 0 }])

    for (const wallpaper of [0, 2]) fs.rmSync(folderOf(wallpaper), { recursive: true })
    expect(await real.playlist('playlist.step', { direction: 'next' })).toEqual({
      success: false,
      error: 'None of the playlist’s wallpapers are installed',
    })
    expect(await rows()).toEqual([])
  })

  it('tries the next item after a pause when one cannot start, over a relaunch too', async () => {
    await playing([0, 1, 2])
    for (const broken of [1, 2]) fs.writeFileSync(path.join(folderOf(broken), 'backend-exits'), '')
    await real.advance(10 * MINUTE)
    // The second item died, so the third is next, 2 s later
    const at = START + 10 * MINUTE
    const retry = await settledRows(([row]) => row?.failures === 1)
    expect(retry).toMatchObject([{ phase: 'applying', position: 2, due_at: at + 2_000 }])

    await quit()
    real = await launch(at + 500)
    await real.restore()
    expect(await rows()).toEqual(retry)
    await real.advance(1_500)
    const second = await settledRows(([row]) => row?.failures === 2)
    expect(second).toMatchObject([{ position: 0, due_at: at + 2_000 + 4_000 }])
    await real.advance(4_000)
    await shows({ [A]: 0 })
    expect(await settledRows(waiting)).toMatchObject([{ position: 0, failures: 0 }])
  })

  it('ends after a full cycle of items that cannot start', async () => {
    await playing([0, 1])
    for (const broken of [0, 1]) fs.writeFileSync(path.join(folderOf(broken), 'backend-exits'), '')
    await real.advance(10 * MINUTE)
    await settledRows(([row]) => row?.failures === 1)
    await real.advance(2_000)
    expect(await settledRows((found) => found.length === 0)).toEqual([])
    await shows({})
  })

  it('plays in the window in window mode, on the first screen’s item, and ends when the window goes', async () => {
    await playing([0, 1], { screens: SCREENS })
    await real.playlist('playlist.step', { direction: 'next', screens: [A] })
    await shows({ [A]: 1, [B]: 0 })
    const first = [...real.app.service(RotationService).rotations().keys()]
    expect(first).toEqual([A, B])

    await real.settings('settings.update', { windowMode: true })
    await shows({ [WINDOW_SCREEN]: 1 })
    expect(await settledRows(waiting)).toMatchObject([{ screen: WINDOW_SCREEN, position: 1 }])
    await real.advance(10 * MINUTE)
    await shows({ [WINDOW_SCREEN]: 0 })

    // A crash between the start and its save leaves a window only its new wallpaper names
    await settledRows(waiting)
    await real.crash()
    real = await launch(START + 10 * MINUTE)
    await real.app.sql(
      `UPDATE playlist_rotations SET position = 1, phase = 'applying', due_at = NULL`,
    )
    env.spawn(`linux-wallpaperengine --bg ${folderOf(1)}`)
    await real.restore()
    await shows({ [WINDOW_SCREEN]: 1 })

    await real.settings('settings.update', { windowMode: false })
    await shows({})
    expect(await rows()).toEqual([])
  })

  it('takes over a screen a release before native playlists left playing one', async () => {
    const id = await create([0, 1, 2].map(keyOf))
    const at = START + MINUTE
    await quit()
    real = await launch(at)
    await real.app.sql(
      `INSERT INTO screen_state (screen, wallpaper_id, playlist_id, paused, updated_at)
       VALUES (?, ?, ?, 0, 0)`,
      [A, keyOf(1), id],
    )
    const old = env.spawn(`linux-wallpaperengine --screen-root ${A} --playlist Mix`)
    await real.restore()
    await shows({ [A]: 1 })
    expect(processAlive(old)).toBe(false)
    expect(await settledRows(waiting)).toMatchObject([
      { screen: A, position: 1, due_at: at + 10 * MINUTE },
    ])
  })

  it('waits out the rest of its interval after a suspend, and switches once when it is over', async () => {
    await playing([0, 1, 2])
    await settledRows(waiting)
    await real.suspend(4 * MINUTE)
    await real.advance(5 * MINUTE)
    await shows({ [A]: 0 })
    await real.advance(MINUTE)
    await shows({ [A]: 1 })

    await settledRows(waiting)
    await real.suspend(35 * MINUTE)
    await shows({ [A]: 2 })
    expect(await settledRows(waiting)).toMatchObject([
      { position: 2, due_at: START + (10 + 35 + 10) * MINUTE },
    ])
  })

  it('goes on switching when the caller of a command goes away', async () => {
    await playing([0, 1, 2])
    const { runtime } = real.app
    const caller = runtime.runFork(real.app.service(RotationService).dispatch({ kind: 'next' }))
    caller.interruptUnsafe()
    await shows({ [A]: 1 })
    expect(await settledRows(waiting)).toMatchObject([{ position: 1 }])
    await real.advance(10 * MINUTE)
    await shows({ [A]: 2 })
  })
})

describe('a day and night playlist', () => {
  beforeEach(freshLaunch)
  afterEach(async () => {
    await real.app.quit()
    await killBackends()
  })

  // The minute of the day `minutes` after the start, on whatever clock this machine has
  const minuteAt = (minutes: number) => {
    const date = new Date(START + minutes * MINUTE)
    return date.getHours() * 60 + date.getMinutes()
  }
  // Night from 25 to 55 minutes after the start
  const TIMES = { sunset: minuteAt(25), sunrise: minuteAt(55) }

  const split = (
    day: readonly number[],
    night: readonly number[],
    dayNight: Partial<DayNight> = {},
  ): PlaylistDraft => ({
    ...draft(day.map(keyOf)),
    dayNight: { ...DEFAULT_DAY_NIGHT, ...TIMES, ...dayNight, items: night.map(keyOf) },
  })
  const play = async (playlist: PlaylistDraft) => {
    const id = String((await real.playlist('playlist.create', playlist)).id)
    const started = await real.playlist('playlist.start', { playlistId: id, screen: A })
    return { id, started }
  }
  const after = async (minutes: number, wallpaper: number) => {
    await settledRows(waiting)
    await real.advance(minutes * MINUTE)
    await shows({ [A]: wallpaper })
  }
  const half = async () => (await real.playlist('playlist.active', undefined))[0]?.half

  it('saves both lists, and refuses a night wallpaper the library does not know', async () => {
    const saved = split([0, 1], [1, 2], { source: 'sun', location: { latitude: 1, longitude: 2 } })
    const { id } = await play(saved)
    expect(await real.playlist('playlist.get', { id })).toMatchObject(saved)
    const unknown = { ...saved, name: 'Other' }
    unknown.dayNight = { ...DEFAULT_DAY_NIGHT, items: ['steam:1'] }
    expect(await real.playlist('playlist.create', unknown)).toMatchObject({ success: false })
  })

  it('changes lists on the minute, and each goes on where it left off', async () => {
    await play(split([0, 1, 2], [3, 4]))
    await shows({ [A]: 0 })
    await after(10, 1)
    expect(await half()).toBe('day')
    await after(14, 2)
    await after(1, 3)
    expect(await half()).toBe('night')
    await after(10, 4)
    await after(19, 3)
    // Morning: the day had shown 0, 1 and 2, so it begins again
    await after(1, 0)
    expect(await half()).toBe('day')
    // The next evening the night goes on after 3, which it showed last
    await settledRows(waiting)
    await real.suspend((24 * 60 - 30) * MINUTE)
    await shows({ [A]: 4 })
  })

  it('comes back on the right list after the app was closed over sunset', async () => {
    await play(split([0, 1, 2], [3, 4]))
    await settledRows(waiting)
    await quit()
    real = await launch(START + 30 * MINUTE)
    await real.restore()
    await shows({ [A]: 3 })
    await settledRows(waiting)
    await quit()
    real = await launch(START + 60 * MINUTE)
    await real.restore()
    await shows({ [A]: 1 })
  })

  it('follows the sun over the place it is given', async () => {
    const location = { latitude: 0, longitude: 0 }
    const sun = { ...DEFAULT_DAY_NIGHT, source: 'sun', location } as const
    const sunset = nextChange(sun, location, START) ?? 0
    await play({ ...split([0], [3], sun) })
    await after((sunset - START) / MINUTE - 1, 0)
    await after(1, 3)
  })

  it('follows the desktop between a light and a dark theme', async () => {
    let scheme: 'light' | 'dark' = 'light'
    let changed = () => {}
    real.app.service(SystemThemeService).configurePlatform({
      readScheme: () => scheme,
      subscribe: (onChange) => {
        changed = onChange
        return () => {}
      },
    })
    const switchTo = async (next: typeof scheme, wallpaper: number) => {
      await settledRows(waiting)
      scheme = next
      changed()
      await shows({ [A]: wallpaper })
    }
    await play(split([0, 1], [3, 4], { source: 'theme' }))
    await shows({ [A]: 0 })
    await switchTo('dark', 3)
    await after(10, 4)
    await switchTo('light', 1)
  })

  it('stays paused on its item through sunset, and changes lists when it is resumed', async () => {
    const playlist = split([0, 1], [3, 4])
    const { id } = await play(playlist)
    await settledRows(waiting)
    await real.wallpaper('wallpaper.pause', { screen: A })
    await real.advance(30 * MINUTE)
    expect(await rows()).toMatchObject([{ phase: 'paused', position: 0 }])
    await shows({ [A]: 0 })
    // Not even an edit moves it
    await real.playlist('playlist.update', { id, playlist: { ...playlist, name: 'Renamed' } })
    expect(await rows()).toMatchObject([{ phase: 'paused', position: 0, half: 'day' }])
    await shows({ [A]: 0 })
    await real.wallpaper('wallpaper.resume', { screen: A })
    await shows({ [A]: 3 })
  })

  it('keeps the day going when nothing of the night is installed, and says so when it cannot start', async () => {
    env.steam.remove({ id: IDS[3] })
    const { id } = await play(split([0, 1], [3]))
    await after(24, 1)
    await settledRows(waiting)
    await real.advance(MINUTE)
    await eventually(async () => (await rows())[0]?.half, 'night')
    await shows({ [A]: 1 })
    await eventually(
      async () =>
        (await real.playlist('playlist.active', undefined)).map((shown) => [
          shown.half,
          shown.wallpaperId,
        ]),
      [['day', keyOf(1)]],
    )
    expect(await real.playlist('playlist.start', { playlistId: id, screen: B })).toMatchObject({
      success: false,
    })
    await after(30, 0)
  })

  it('comes back on the day’s wallpaper when the app is opened at night with nothing of it installed', async () => {
    env.steam.remove({ id: IDS[3] })
    await play(split([0, 1], [3]))
    await settledRows(waiting)
    await real.advance(25 * MINUTE)
    await eventually(async () => (await settledRows(waiting))[0]?.half, 'night')
    await shows({ [A]: 0 })
    await quit()
    real = await launch(START + 30 * MINUTE)
    await real.restore()
    await shows({ [A]: 0 })
    // Commands still get through
    await real.wallpaper('wallpaper.setWallpaper', { backgroundId: folderOf(4), screen: B })
    await shows({ [A]: 0, [B]: 4 })
    await real.advance(25 * MINUTE)
    await shows({ [A]: 1, [B]: 4 })
  })

  it('brings the day’s wallpaper back when the night’s cannot start', async () => {
    fs.writeFileSync(path.join(folderOf(3), 'backend-exits'), '')
    await play(split([0, 1], [3]))
    await settledRows(waiting)
    await real.advance(25 * MINUTE)
    await eventually(async () => (await settledRows(waiting))[0]?.half, 'night')
    await shows({ [A]: 0 })
    await eventually(half, 'day')
    await after(30, 1)
  })

  it('brings the day’s wallpaper back when one of the night’s cannot start and the other is not installed', async () => {
    fs.writeFileSync(path.join(folderOf(3), 'backend-exits'), '')
    env.steam.remove({ id: IDS[4] })
    await play(split([0, 1], [3, 4]))
    await settledRows(waiting)
    await real.advance(25 * MINUTE)
    // The next one is tried after a pause
    await waitFor(rows, ([row]) => row.half === 'night' && row.failures === 1)
    await real.advance(2000)
    await eventually(async () => (await settledRows(waiting))[0]?.half, 'night')
    await shows({ [A]: 0 })
    await eventually(half, 'day')
    await after(30, 1)
  })

  it('takes up an edit: a split taken away at night goes on with the day’s wallpapers', async () => {
    const playlist = split([0, 1], [3, 1])
    const { id } = await play(playlist)
    await after(25, 3)
    await settledRows(waiting)
    const { dayNight: _gone, ...plain } = playlist
    await real.playlist('playlist.update', { id, playlist: plain })
    await shows({ [A]: 0 })
    expect(await half()).toBeUndefined()
    await after(40, 1)
  })
})

it('keeps the other screens when the saved rotations cannot be read', async () => {
  await freshLaunch()
  await real.wallpaper('wallpaper.setWallpaper', { backgroundId: folderOf(3), screen: A })
  await quit()
  real = await launch(START)
  await real.app.sql('DROP TABLE playlist_rotations')
  await real.restore()
  await shows({ [A]: 3 })
  await quit()
})

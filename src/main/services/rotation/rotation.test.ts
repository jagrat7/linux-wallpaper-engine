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
  type PlaylistItem,
  type PlaylistSettings,
  type PlaylistWhen,
} from '@wallpaperx/contracts/playlist'
import type { WallpaperKey } from '@wallpaperx/contracts/provider'
import { nextChange } from '@wallpaperx/playlist/day-night'
import { WINDOW_SCREEN } from '@wallpaperx/contracts/wallpaper'
import { bootApp } from '#test/helpers/app'
import { params, timeout } from '#test/helpers/arbitraries'
import { processAlive, waitFor, writeFakeSwaybg } from '#test/helpers/fake-commands'
import { addOmarchyTheme, setOmarchyTheme, writeImage } from '#test/helpers/omarchy'
import { pacedClock } from '#test/helpers/paced-clock'
import { createTestEnv } from '#test/helpers/test-env'
import { ProviderService } from '../providers/provider'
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
  const { inProcessCaller } = await import('#test/helpers/rpc')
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

/** Leaves what a SIGKILL of the app would: the saved rows, and its backends still running. Answers their pids. */
const crash = async () => {
  const lines = backends().map(({ args }) =>
    [args.includes('--image') ? 'swaybg' : 'lovely', ...args].join(' '),
  )
  await quit()
  return lines.map((line) => env.spawn(line))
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

/** Whether each live backend is paused, first screen first. */
const pausedOnes = () => backends().map(({ paused }) => paused)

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
  items: readonly (WallpaperKey | PlaylistItem)[],
  settings: Partial<PlaylistSettings> = {},
  name = 'Mix',
): PlaylistDraft => ({
  name,
  items: items.map((item) => (typeof item === 'string' ? { kind: 'wallpaper', id: item } : item)),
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

/** A playlist of two images the program that draws them dies on. */
const createFailing = async () => {
  writeFakeSwaybg(env.bin)
  const images = [await addImage('exit-early-1'), await addImage('exit-early-2')]
  return create(
    images.map((image): WallpaperKey => `local:${image}`),
    {},
    'Images',
  )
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
        const fresh = items.findIndex((item) => !state.items.includes(item))
        const replaced = fresh === -1 ? Math.min(state.position, items.length - 1) : fresh
        put(
          model,
          screen,
          {
            ...state,
            items,
            // The item showing stays. When it was removed, the first new one shows at once,
            // or else the one that took its place
            position: kept === -1 ? replaced : kept,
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
    fc.tuple(fc.boolean(), fc.constantFrom(0, 0.5, 3.5)).map(([crashes, intervals]) =>
      command(`${crashes ? 'crash' : 'quit'}(back after ${intervals})`, async (model) => {
        const left = crashes ? await crash() : []
        if (!crashes) await quit()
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
    const binary = path.join(env.bin.binDir, 'lovely')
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

  it('goes on with what each screen played when it cannot start there, paused or not', async () => {
    const image = await addImage('Dunes')
    const id = await create([`local:${image}`], {}, 'Images')
    await playing([0, 1], { screens: SCREENS })
    await real.wallpaper('wallpaper.pause', { screen: B })
    await real.advance(4 * MINUTE)

    // The program that draws the image dies at once here, and then is not there at all
    expect(await real.playlist('playlist.start', { playlistId: id })).toMatchObject({
      success: false,
    })
    await shows({ [A]: 0, [B]: 0 })
    await eventually(pausedOnes, [false, true])
    for (const program of ['swaybg', 'awww', 'awww-daemon']) {
      fs.rmSync(path.join(env.bin.binDir, program), { force: true })
    }
    await real.advance(MINUTE)
    expect(await real.playlist('playlist.start', { playlistId: id })).toMatchObject({
      success: false,
      missingBackend: true,
    })
    await shows({ [A]: 0, [B]: 0 })
    await eventually(pausedOnes, [false, true])
    await real.advance(5 * MINUTE)
    await shows({ [A]: 1, [B]: 0 })
    expect(await settledRows(([a]) => a.phase === 'waiting')).toMatchObject([
      { screen: A, position: 1 },
      { screen: B, position: 0, phase: 'paused' },
    ])
  })

  // Regressions: #272 review, only a start whose first try was its last gave the
  // screen back, and a change of the volume between two tries lost what it had
  it.each([
    ['', {}],
    [', over a change of the settings', { volume: 30 }],
  ])('goes on with what each screen had once every item has failed%s', async (_, change) => {
    const id = await createFailing()
    await playing([0, 1])
    await real.wallpaper('wallpaper.setWallpaper', { backgroundId: folderOf(3), screen: B })
    await shows({ [A]: 0, [B]: 3 })
    await real.playlist('playlist.start', { playlistId: id })
    await settledRows((found) => found.every(({ failures }) => failures === 1))
    await real.settings('settings.update', change)
    await real.advance(2_000)
    await shows({ [A]: 0, [B]: 3 })
    expect(await settledRows(waiting)).toMatchObject([{ screen: A, position: 0 }])
    await real.advance(10 * MINUTE)
    await shows({ [A]: 1, [B]: 3 })
  })

  // Regression: #272 review, the wallpaper was put back only after the start had answered
  it('has saved the wallpaper it put back by the time a start answers', async () => {
    writeFakeSwaybg(env.bin)
    const image: WallpaperKey = `local:${await addImage('exit-early')}`
    const id = await create([image], {}, 'Image')
    await real.wallpaper('wallpaper.setWallpaper', { backgroundId: folderOf(3), screen: A })
    expect(await real.playlist('playlist.start', { playlistId: id, screen: A })).toMatchObject({
      success: false,
    })
    await quit()
    real = await launch(START)
    await real.restore()
    await shows({ [A]: 3 })
  })

  it.each([
    ['', false],
    [', also when paused', true],
  ])('takes what a failing playlist replaced along into the window%s', async (_, paused) => {
    const id = await createFailing()
    await playing([0, 1])
    await real.playlist('playlist.start', { playlistId: id, screen: A })
    await settledRows(([row]) => row.failures === 1)
    if (paused) await real.wallpaper('wallpaper.pause', { screen: A })
    await real.settings('settings.update', { windowMode: true })
    await real.advance(2_000)
    await shows({ [WINDOW_SCREEN]: 0 })
    expect(await settledRows(waiting)).toMatchObject([{ screen: WINDOW_SCREEN, position: 0 }])
    await real.advance(10 * MINUTE)
    await shows({ [WINDOW_SCREEN]: 1 })
  })

  it('leaves the window alone for a playlist of images, and skips the images of a mixed one', async () => {
    writeFakeSwaybg(env.bin)
    const dunes: WallpaperKey = `local:${await addImage('Dunes')}`
    const mesa: WallpaperKey = `local:${await addImage('Mesa')}`
    await real.settings('settings.update', { windowMode: true })
    await real.wallpaper('wallpaper.setWallpaper', { backgroundId: folderOf(3) })
    await shows({ [WINDOW_SCREEN]: 3 })
    const [{ pid }] = backends()
    const images = await create([dunes, mesa], {}, 'Images')
    expect(await real.playlist('playlist.start', { playlistId: images })).toEqual({
      success: false,
      error: 'Still images cannot be shown in window mode',
    })
    expect(backends()[0].pid).toBe(pid)

    const mixed = await create([dunes, keyOf(0), mesa, keyOf(1)], {}, 'Mixed')
    expect(await real.playlist('playlist.start', { playlistId: mixed })).toMatchObject({
      success: true,
    })
    await shows({ [WINDOW_SCREEN]: 0 })
    await settledRows(waiting)
    await real.advance(10 * MINUTE)
    await shows({ [WINDOW_SCREEN]: 1 })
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
    const binary = path.join(env.bin.binDir, 'lovely')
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
    await crash()
    // The switch to the second item was saved, and its backend started, but the screen was not saved yet
    real = await launch(START)
    await real.app.sql(
      `UPDATE playlist_rotations SET position = 1, phase = 'applying', due_at = NULL`,
    )
    env.spawn(`lovely --screen-root ${A} --bg ${folderOf(1)}`)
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

  it('plays on with the item on the screen when no other can start', async () => {
    await playing([0, 1])
    for (const broken of [0, 1]) fs.writeFileSync(path.join(folderOf(broken), 'backend-exits'), '')
    await real.advance(10 * MINUTE)
    await settledRows(([row]) => row?.failures === 1)
    await shows({ [A]: 0 })
    await real.advance(2_000)
    // Round again to the one that never stopped
    expect(await settledRows(waiting)).toMatchObject([{ position: 0, failures: 0 }])
    await shows({ [A]: 0 })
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
    await crash()
    real = await launch(START + 10 * MINUTE)
    await real.app.sql(
      `UPDATE playlist_rotations SET position = 1, phase = 'applying', due_at = NULL`,
    )
    env.spawn(`lovely --bg ${folderOf(1)}`)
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

// ── Following the desktop's theme ──────────────────────────────────────────
// Omarchy's themes in the test HOME, switched as `omarchy theme set` does, while
// a playlist plays. The images are drawn by the fake swaybg.

const startOn = async (screen: string, ...given: Parameters<typeof draft>) => {
  const playlistId = await create(...given)
  return real.playlist('playlist.start', { playlistId, screen })
}

/** Waits until the first playlist stands for `count` wallpapers. */
const plays = (count: number) =>
  waitFor(
    () => real.playlist('playlist.list', undefined),
    ([playlist]) => playlist.wallpapers.length === count,
  )

/** A playlist that starts by itself with the themes `startWhen` names. */
const triggered = async (startWhen: PlaylistWhen, ...given: Parameters<typeof draft>) => {
  const { id } = await real.playlist('playlist.create', { ...draft(...given), startWhen })
  return String(id)
}
/** Switches the theme, and waits until the triggers have seen it. */
const switchTheme = async (name: string) => {
  await waitFor(
    () => real.app.sql('SELECT name FROM seen_theme'),
    (rowsNow) => rowsNow.length === 1,
  )
  setOmarchyTheme(env, name)
  await waitFor(
    () => real.app.sql<{ name: string }>('SELECT name FROM seen_theme'),
    ([seen]) => seen.name === name,
  )
}

/** Has the app look again without a switch: the one playlist playing takes up a new wallpaper of `theme`. */
const lookAgain = async (theme: string, file: string) => {
  addOmarchyTheme(env, theme, [file])
  await settledRows((found) => found.length === 1 && found[0].sequence.includes(file))
}

describe('a playlist that follows the desktop’s theme', () => {
  const EVERFOREST = ['1-tree-tops.png', '2-lake.png']
  const GRUVBOX = ['1-dunes.png', '2-canyon.png', '3-mesa.png']
  const paths = new Map<string, string>()
  const at = (theme: string, index: number) => paths.get(`${theme}/${index}`) ?? 'missing'
  const THEME: PlaylistItem = { kind: 'theme' }

  beforeEach(async () => {
    writeFakeSwaybg(env.bin)
    fs.rmSync(path.join(env.home, '.config/omarchy'), { recursive: true, force: true })
    for (const [theme, files] of Object.entries({ everforest: EVERFOREST, gruvbox: GRUVBOX })) {
      for (const [index, file] of addOmarchyTheme(env, theme, files).entries()) {
        paths.set(`${theme}/${index}`, file)
      }
    }
    setOmarchyTheme(env, 'everforest')
    env.setPortal({ scheme: 'dark' })
    await freshLaunch()
  })
  afterEach(async () => {
    await real.app.quit()
    await killBackends()
  })

  it('plays the user’s picks and the theme’s wallpapers, and shows the new theme’s at once on a switch', async () => {
    expect(await startOn(A, [keyOf(0), THEME])).toMatchObject({ success: true })
    await shows({ [A]: 0 })
    await settledRows(waiting)
    await real.advance(10 * MINUTE)
    await shows({ [A]: at('everforest', 0) })

    setOmarchyTheme(env, 'gruvbox')
    await shows({ [A]: at('gruvbox', 0) })
    const keys = ['steam:600000401', ...GRUVBOX.map((file) => `theme:gruvbox/${file}`)]
    const [row] = await settledRows(waiting)
    expect(keysIn(row.sequence)).toEqual(keys)
    // The switch starts a full interval
    expect(row).toMatchObject({ position: 1, due_at: START + 20 * MINUTE })
    const [{ wallpapers }] = await real.playlist('playlist.list', undefined)
    expect(wallpapers).toEqual(keys)
  })

  it('leaves a pick showing through a switch, with its time, and plays the new theme after it', async () => {
    await startOn(A, [keyOf(0), THEME])
    await real.advance(4 * MINUTE)
    const [{ pid }] = backends()
    setOmarchyTheme(env, 'gruvbox')
    const [row] = await settledRows(([found]) => found.sequence.includes('gruvbox'))
    expect(row).toMatchObject({ position: 0, phase: 'waiting', due_at: START + 10 * MINUTE })
    expect(backends()[0].pid).toBe(pid)
    await real.advance(6 * MINUTE)
    await shows({ [A]: at('gruvbox', 0) })
  })

  it('plays an item only with the themes it is for, by name and by scheme', async () => {
    const items: PlaylistItem[] = [
      { kind: 'wallpaper', id: keyOf(0), when: { themes: ['everforest'] } },
      { kind: 'wallpaper', id: keyOf(1), when: { themes: ['gruvbox', 'nord'] } },
      { kind: 'wallpaper', id: keyOf(2), when: { scheme: 'light' } },
      { kind: 'wallpaper', id: keyOf(3) },
    ]
    await startOn(A, items)
    await shows({ [A]: 0 })
    setOmarchyTheme(env, 'gruvbox')
    await shows({ [A]: 1 })
    const [dark] = await settledRows(waiting)
    expect(keysIn(dark.sequence)).toEqual([keyOf(1), keyOf(3)])

    // A light scheme alone, as a desktop without named themes has it, is followed too
    env.setPortal({ scheme: 'light' })
    setOmarchyTheme(env, 'latte')
    await shows({ [A]: 2 })
    const [light] = await settledRows(waiting)
    expect(keysIn(light.sequence)).toEqual([keyOf(2), keyOf(3)])
  })

  it('keeps what it shows while nothing in it plays with the theme, and goes on when something does', async () => {
    const items: PlaylistItem[] = [
      { kind: 'wallpaper', id: keyOf(0), when: { themes: ['everforest'] } },
      { kind: 'wallpaper', id: keyOf(1), when: { themes: ['everforest'] } },
    ]
    await startOn(A, items)
    await shows({ [A]: 0 })
    await settledRows(waiting)
    setOmarchyTheme(env, 'gruvbox')
    await plays(0)
    await real.advance(10 * MINUTE)
    const later = START + 20 * MINUTE
    expect(await settledRows(([row]) => row.due_at === later)).toMatchObject([{ position: 0 }])
    await shows({ [A]: 0 })
    expect(await real.playlist('playlist.step', { direction: 'next' })).toEqual({
      success: false,
      error: 'Nothing in this playlist plays with your desktop’s current theme',
    })
    // Nor does one start
    expect(await startOn(B, items, {}, 'Other')).toMatchObject({ success: false })

    setOmarchyTheme(env, 'everforest')
    await plays(2)
    await real.advance(10 * MINUTE)
    await shows({ [A]: 1 })
  })

  it('takes up at launch a theme that changed while the app was closed', async () => {
    await startOn(A, [THEME, keyOf(0)])
    await shows({ [A]: at('everforest', 0) })
    await settledRows(waiting)
    await quit()
    setOmarchyTheme(env, 'gruvbox')
    real = await launch(START + MINUTE)
    await real.restore()
    await shows({ [A]: at('gruvbox', 0) })
    expect(await settledRows(waiting)).toMatchObject([{ position: 0, due_at: START + 11 * MINUTE }])
  })

  it('takes up a theme no scan has seen, after a launch where nothing else reads the library', async () => {
    const source = path.join(env.configDir, 'wallpaperx', 'theme.json')
    const switchTo = (name: string) => {
      fs.mkdirSync(path.dirname(source), { recursive: true })
      fs.writeFileSync(source, JSON.stringify({ name, wallpapers: [`~/walls/${name}`] }))
      return writeImage(path.join(env.home, 'walls', name, '1.png'))
    }
    try {
      const dawn = switchTo('dawn')
      await waitFor(
        () => real.wallpaper('wallpaper.getWallpapers', undefined),
        ({ wallpapers }) => wallpapers.some(({ path: file }) => file === dawn),
      )
      const id = await create([THEME, { kind: 'wallpaper', id: 'theme:dawn/1.png' }])
      await real.playlist('playlist.start', { playlistId: id, screen: A })
      await shows({ [A]: dawn })
      await settledRows(waiting)
      await quit()

      const dusk = switchTo('dusk')
      real = await launch(START + MINUTE)
      await real.restore()
      // The pick of Dawn's plays on beside Dusk's own
      const [row] = await settledRows(([found]) => found.sequence.includes('dusk'))
      expect(keysIn(row.sequence)).toEqual(['theme:dusk/1.png', 'theme:dawn/1.png'])
      await shows({ [A]: dawn })
      await settledRows(waiting)
      await real.playlist('playlist.step', { direction: 'next' })
      await shows({ [A]: dusk })
    } finally {
      fs.rmSync(path.dirname(source), { recursive: true, force: true })
    }
  })

  // Regression: #272 review, an image two themes share was applied as the other theme's
  it('applies the wallpaper the user chose when two themes share its image', async () => {
    const [shared] = addOmarchyTheme(env, 'everforest', ['shared.png'])
    await waitFor(
      () => real.wallpaper('wallpaper.getWallpapers', undefined),
      ({ wallpapers }) => wallpapers.some(({ path: file }) => file === shared),
    )
    await real.app.sql(
      `INSERT INTO wallpapers (id, provider, provider_item_id, kind, title, path, on_disk)
       VALUES ('theme:dusk/shared.png', 'theme', 'dusk/shared.png', 'image', 'Shared', ?, 1)`,
      [shared],
    )
    const choices = [
      { id: 'theme:everforest/shared.png', scaling: 'fit' },
      { id: 'theme:dusk/shared.png', scaling: 'stretch' },
    ] as const
    for (const { id, scaling } of choices) {
      await real.wallpaper('wallpaper.saveOverrides', { id, overrides: { scaling } })
    }
    for (const { id, scaling } of choices) {
      await real.wallpaper('wallpaper.setWallpaper', { backgroundId: shared, id, screen: A })
      await waitFor(backends, ([backend]) => backend?.args.includes(scaling) ?? false)
      expect(await real.wallpaper('wallpaper.getActiveWallpaper', undefined)).toEqual([
        expect.objectContaining({ wallpaperId: id }),
      ])
    }
  })

  it('never plays a theme’s wallpaper twice when the user picked it too', async () => {
    const lake: WallpaperKey = `theme:everforest/${EVERFOREST[1]}`
    await startOn(A, [THEME])
    await real.playlist('playlist.stop', {})
    await startOn(A, [THEME, keyOf(0), lake], {}, 'Picked')
    const [row] = await settledRows(waiting)
    expect(keysIn(row.sequence)).toEqual([`theme:everforest/${EVERFOREST[0]}`, keyOf(0), lake])
  })

  // ── Started by a switch ──────────────────────────────────────────────────

  it('starts on every screen when a theme is applied, with the user’s picks and the theme’s, and not before', async () => {
    const id = await triggered({}, [THEME, keyOf(0)])
    await real.wallpaper('wallpaper.setWallpaper', { backgroundId: folderOf(3), screen: A })
    await shows({ [A]: 3 })

    await switchTheme('gruvbox')
    await shows({ [A]: at('gruvbox', 0), [B]: at('gruvbox', 0) })
    const [row] = await settledRows(waiting)
    expect(keysIn(row.sequence)).toEqual([
      ...GRUVBOX.map((file) => `theme:gruvbox/${file}`),
      keyOf(0),
    ])
    expect(await real.playlist('playlist.active', undefined)).toMatchObject([{ id }, { id }])
    const [{ lastAppliedAt }] = await real.playlist('playlist.list', undefined)
    expect(lastAppliedAt).toBeGreaterThanOrEqual(START)

    // The user's own choice stands until the next switch
    await real.wallpaper('wallpaper.setWallpaper', { backgroundId: folderOf(3), screen: A })
    await real.playlist('playlist.stop', { screen: B })
    await shows({ [A]: 3 })
    await switchTheme('everforest')
    await shows({ [A]: at('everforest', 0), [B]: at('everforest', 0) })
  })

  it('starts the playlist that names the theme most closely, then the one edited last', async () => {
    await triggered({}, [keyOf(0)], {}, 'Any')
    await triggered({ scheme: 'dark' }, [keyOf(1)], {}, 'Dark')
    await triggered({ themes: ['gruvbox'] }, [keyOf(2)], {}, 'Gruvbox')
    // Match as closely, but stand for nothing on this theme, or for a wallpaper that is gone
    fs.rmSync(folderOf(4), { recursive: true })
    await triggered({ themes: ['gruvbox'] }, [keyOf(4)], {}, 'Gone')
    await triggered(
      { themes: ['gruvbox'] },
      [{ kind: 'wallpaper', id: keyOf(4), when: { themes: ['nord'] } }],
      {},
      'Empty',
    )
    await switchTheme('gruvbox')
    await shows({ [A]: 2, [B]: 2 })
    await switchTheme('everforest')
    await shows({ [A]: 1, [B]: 1 })
    env.setPortal({ scheme: 'light' })
    await switchTheme('latte')
    await shows({ [A]: 0, [B]: 0 })

    await real.advance(MINUTE)
    await triggered({ themes: ['gruvbox'] }, [keyOf(3)], {}, 'Newer')
    await switchTheme('gruvbox')
    await shows({ [A]: 3, [B]: 3 })
  })

  it('does not start when the library changes, nor for the first theme the app ever sees', async () => {
    await triggered({}, [keyOf(0)], {}, 'Triggered')
    await switchTheme('gruvbox')
    await shows({ [A]: 0, [B]: 0 })
    await real.playlist('playlist.stop', {})
    await startOn(A, [THEME], {}, 'Mine')
    await lookAgain('gruvbox', '4-butte.png')
    await shows({ [A]: at('gruvbox', 0) })
    await real.app.sql('DELETE FROM seen_theme')
    await lookAgain('gruvbox', '5-gulch.png')
    expect(await real.app.sql('SELECT name FROM seen_theme')).toEqual([{ name: 'gruvbox' }])
    await shows({ [A]: at('gruvbox', 0) })
  })

  // Regression: #272 review, a trigger with nothing installed ended the playlist that played
  it('leaves each screen its playlist or wallpaper when the playlist a theme starts cannot play', async () => {
    await playing([0, 1])
    await real.wallpaper('wallpaper.setWallpaper', { backgroundId: folderOf(3), screen: B })
    fs.rmSync(folderOf(4), { recursive: true })
    await triggered({}, [keyOf(4)], {}, 'Gone')
    await switchTheme('gruvbox')
    await shows({ [A]: 0, [B]: 3 })

    // Nor when the program that shows it is missing
    fs.rmSync(path.join(env.bin.binDir, 'swaybg'))
    await triggered({}, [THEME], {}, 'Images')
    await switchTheme('everforest')
    await shows({ [A]: 0, [B]: 3 })
    await settledRows(waiting)
    await real.advance(10 * MINUTE)
    await shows({ [A]: 1, [B]: 3 })
  })

  it('passes over a playlist of images in window mode', async () => {
    await real.settings('settings.update', { windowMode: true })
    await real.wallpaper('wallpaper.setWallpaper', { backgroundId: folderOf(3) })
    await triggered({ themes: ['gruvbox', 'everforest'] }, [THEME], {}, 'Images')
    await switchTheme('gruvbox')
    await shows({ [WINDOW_SCREEN]: 3 })
    await triggered({}, [keyOf(0)], {}, 'Any')
    await switchTheme('everforest')
    await shows({ [WINDOW_SCREEN]: 0 })
  })

  it('leaves a playlist that plays already on the screens it plays on, and paused', async () => {
    const playlistId = await triggered({}, [keyOf(0), THEME])
    await real.playlist('playlist.start', { playlistId, screen: A })
    await real.wallpaper('wallpaper.setWallpaper', { backgroundId: folderOf(3), screen: B })
    await real.wallpaper('wallpaper.pause', { screen: A })
    await switchTheme('gruvbox')
    await settledRows(([row]) => row.sequence.includes('gruvbox'))
    await shows({ [A]: 0, [B]: 3 })
    expect(await rows()).toMatchObject([{ screen: A, phase: 'paused' }])
  })

  it('starts once at launch for a theme applied while the app was closed, and never for the same one', async () => {
    await switchTheme('everforest')
    await triggered({ themes: ['gruvbox'] }, [THEME])
    await quit()
    setOmarchyTheme(env, 'gruvbox')
    real = await launch(START + MINUTE)
    await real.restore()
    await shows({ [A]: at('gruvbox', 0), [B]: at('gruvbox', 0) })
    await settledRows(waiting)
    await real.playlist('playlist.stop', {})
    await shows({})
    await quit()

    real = await launch(START + 2 * MINUTE)
    await real.restore()
    // A switch it has no trigger for shows the launch has been seen to
    await switchTheme('nord')
    await shows({})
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
  const TIMES = { source: 'times', sunset: minuteAt(25), sunrise: minuteAt(55) } as const

  const split = (
    day: readonly number[],
    night: readonly number[],
    dayNight: Partial<DayNight> = {},
  ): PlaylistDraft => ({
    ...draft(day.map(keyOf)),
    dayNight: { ...DEFAULT_DAY_NIGHT, ...TIMES, ...dayNight, items: draft(night.map(keyOf)).items },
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
    const saved = split([0, 1], [1, 2], { source: 'sun' })
    const { id } = await play(saved)
    expect(await real.playlist('playlist.get', { id })).toMatchObject(saved)
    const unknown = { ...saved, name: 'Other' }
    unknown.dayNight = { ...DEFAULT_DAY_NIGHT, items: draft(['steam:1']).items }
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

  it("follows the sun over the user's city, and takes up another one while it plays", async () => {
    const city = { latitude: 0, longitude: 0, city: 'Null Island' }
    await real.settings('settings.update', { city })
    const sun = { ...DEFAULT_DAY_NIGHT, source: 'sun' } as const
    const sunset = nextChange(sun, city, START) ?? 0
    await play({ ...split([0], [3], sun) })
    await after((sunset - START) / MINUTE - 1, 0)
    await after(1, 3)
    // A quarter of the way round to the west the sun is still up
    await settledRows(waiting)
    await real.settings('settings.update', { city: { ...city, longitude: -90, city: 'West' } })
    await shows({ [A]: 0 })
  })

  it('follows the desktop between a light and a dark theme', async () => {
    env.setPortal()
    let scheme: 'light' | 'dark' = 'light'
    let changed: (() => void) | undefined
    await real.app.run(
      real.app.service(SystemThemeService).configurePlatform({
        readScheme: () => scheme,
        subscribe: (onChange) => {
          changed = onChange
          return () => {}
        },
      }),
    )
    const switchTo = async (next: typeof scheme, wallpaper: number) => {
      await settledRows(waiting)
      scheme = next
      changed?.()
      await shows({ [A]: wallpaper })
    }
    await play(split([0, 1], [3, 4], { source: 'theme' }))
    await shows({ [A]: 0 })
    await waitFor(
      () => changed !== undefined,
      (listening) => listening,
    )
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

  it('plays the day on through the night while nothing of the night is installed', async () => {
    env.steam.remove({ id: IDS[3] })
    const { id } = await play(split([0, 1], [3]))
    await after(24, 1)
    await after(1, 1)
    expect(await half()).toBe('day')
    expect(await real.playlist('playlist.start', { playlistId: id, screen: B })).toMatchObject({
      success: true,
    })
    await shows({ [A]: 1, [B]: 0 })
    await real.playlist('playlist.stop', { screen: B })
    // The day keeps its pace: sunset was no switch
    await after(8, 1)
    await after(1, 0)

    // Opened at night, too, and commands still get through
    await settledRows(waiting)
    await quit()
    real = await launch(START + 36 * MINUTE)
    await real.restore()
    await shows({ [A]: 0 })
    await real.wallpaper('wallpaper.setWallpaper', { backgroundId: folderOf(4), screen: B })
    await shows({ [A]: 0, [B]: 4 })

    env.steam.add({ id: IDS[3], title: 'W4' })
    await real.app.run(real.app.service(ProviderService).refreshLibrary())
    await real.app.run(real.app.service(ProviderService).readLibrary({ settled: true }))
    await shows({ [A]: 3, [B]: 4 })
    expect(await half()).toBe('night')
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

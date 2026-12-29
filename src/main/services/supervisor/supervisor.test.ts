import * as fs from 'node:fs'
import { Effect } from 'effect'
import fc from 'fast-check'
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'
import { WINDOW_SCREEN, type ScreenItem } from '@wallpaperx/contracts/wallpaper'
import type { WallpaperKey } from '@wallpaperx/contracts/provider'
import { bootApp, onInvalidate, type TestApp } from '#test/helpers/app'
import { params, timeout } from '#test/helpers/arbitraries'
import { processAlive, waitFor } from '#test/helpers/fake-commands'
import { createTestEnv } from '#test/helpers/test-env'
import { SettingsService } from '../settings'
import { SupervisorService } from './supervisor'

// The supervisor and the Wallpaper Engine renderer, driven by random command
// sequences against a model of which backend draws which screens. After every
// command the supervisor's screens, the live fake backends (their exact argv and
// whether SIGSTOP holds them), the saved `screen_state` rows and a set of decoy
// processes are all checked against the model.

const WALLPAPERS = ['301000001', '301000002', '301000003']
const env = createTestEnv({ wallpapers: WALLPAPERS.map((id) => ({ id })) })
// `.` must be escaped in the clear pattern, or DP.1's would reach the DPx1 decoy
const SCREENS = [env.screen('DP.1'), env.screen('HDMI-A-1'), env.screen('eDP-1')]
const folderOf = (wallpaper: number) => env.steam.folderOf({ id: WALLPAPERS[wallpaper] })
const keyOf = (wallpaper: number): WallpaperKey => `steam:${WALLPAPERS[wallpaper]}`

// Processes the app must never kill, whatever it is told. Started afresh for each
// run, so a counterexample names the command that killed one
const DECOYS = [
  // Another backend on a screen whose name the DP.1 pattern matches if `.` is not escaped
  `linux-wallpaperengine --screen-root ${env.screen('DPx1')} --bg ${folderOf(0)}`,
  // Another backend on a screen whose name starts with a managed screen's
  `linux-wallpaperengine --screen-root ${env.screen('HDMI-A-10')} --bg ${folderOf(1)}`,
  // A windowed backend of another instance, playing a wallpaper the app shows too
  `linux-wallpaperengine --bg ${folderOf(2)}`,
  // A program that names every managed screen but is no backend
  `screen-notes ${SCREENS.map((screen) => `--screen-root ${screen}`).join(' ')}`,
]
let decoys: { name: string; pid: number }[] = []

const respawnDecoys = () => {
  for (const { pid } of decoys) {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {
      /* the app killed it, which the run reported */
    }
  }
  decoys = DECOYS.map((name) => ({ name, pid: env.spawn(name) }))
}

afterAll(() => env.dispose())

// ── The model ──────────────────────────────────────────────────────────────

/** One backend as the model expects it: which screens it draws and how. */
interface Session {
  screens: string[]
  wallpaper: number
  silent: boolean
  paused: boolean
}

interface Model {
  sessions: Session[]
  /** The sound setting, which every backend reads when it starts. */
  silent: boolean
}

const sessionOf = (model: Model, screen: string) =>
  model.sessions.find((session) => session.screens.includes(screen))

const knownScreens = (model: Model) => model.sessions.flatMap((session) => session.screens)

/**
 * What a restart leaves: every screen started again with the sound setting as
 * it is now. Screens showing the same wallpaper with the same pause share one
 * backend; each screen keeps its pause.
 */
const restartModel = (model: Model) => {
  const groups = new Map<string, Session>()
  for (const session of model.sessions) {
    for (const screen of session.screens) {
      const key = `${session.wallpaper}/${session.paused}`
      const group = groups.get(key)
      if (group) group.screens.push(screen)
      else groups.set(key, { ...session, screens: [screen], silent: model.silent })
    }
  }
  model.sessions = [...groups.values()]
}

/** Stops the sessions drawing on `screens`; the rest of each restarts as one, keeping its pause. */
const release = (model: Model, screens: readonly string[]) => {
  const targets = new Set(screens)
  const touched = model.sessions.filter((session) => session.screens.some((s) => targets.has(s)))
  model.sessions = model.sessions.filter((session) => !touched.includes(session))
  for (const session of touched) {
    const left = session.screens.filter((screen) => !targets.has(screen))
    if (left.length > 0) model.sessions.push({ ...session, screens: left })
  }
}

// ── The real system ────────────────────────────────────────────────────────

interface Real {
  app: TestApp
  supervisor: SupervisorService['Service']
  /** How often `wallpaper.stopped` was announced. */
  stopped: number
}

const item = (wallpaper: number): ScreenItem => ({
  kind: 'wallpaper-engine',
  wallpaperId: keyOf(wallpaper),
})

/** Launches the app on the database file, counting `wallpaper.stopped` into `real`. */
const launch = async (real: Pick<Real, 'stopped'>): Promise<Real> => {
  const app = await bootApp(env)
  const launched = Object.assign(real, { app, supervisor: app.service(SupervisorService) })
  onInvalidate(app.runtime, (key) => {
    if (key === 'wallpaper.stopped' && launched.app === app) launched.stopped++
  })
  return launched
}

// ── Checking the real system against the model ─────────────────────────────

const describeSession = ({ screens, wallpaper, silent, paused }: Session) =>
  JSON.stringify({ screens: screens.toSorted(), wallpaper, silent, paused })

/** The sessions the live fake backends make up, read from their argv and /proc state. */
const liveSessions = () =>
  env.liveBackends().map(({ args, stopped }) => {
    const screens = args.flatMap((arg, index) => (args[index - 1] === '--screen-root' ? arg : []))
    const bg = args[args.indexOf('--bg') + 1]
    expect(args).toContain('--assets-dir')
    expect(args[args.indexOf('--assets-dir') + 1]).toBe(env.steam.assetsDir)
    return describeSession({
      screens,
      wallpaper: WALLPAPERS.findIndex((_, index) => folderOf(index) === bg),
      silent: args.includes('--silent'),
      paused: stopped,
    })
  })

const savedRows = (app: TestApp) =>
  app.sql<{ screen: string; wallpaper_id: string; paused: number }>(
    'SELECT screen, wallpaper_id, paused FROM screen_state ORDER BY screen',
  )

const expectedRows = (model: Model) =>
  model.sessions
    .flatMap((session) =>
      session.screens.map((screen) => ({
        screen,
        wallpaperId: keyOf(session.wallpaper),
        paused: session.paused,
      })),
    )
    .toSorted((a, b) => (a.screen < b.screen ? -1 : 1))

const checkAgainst = async (model: Model, real: Real) => {
  // What the supervisor reports
  const screens = [...real.supervisor.screens()]
    .map(([screen, state]) => ({
      screen,
      wallpaperId: state.item.wallpaperId,
      paused: state.paused,
      live: state.live,
    }))
    .toSorted((a, b) => (a.screen < b.screen ? -1 : 1))
  expect(screens).toEqual(expectedRows(model).map((row) => ({ ...row, live: true })))

  // Exactly the model's backends run, each with its screens, wallpaper, sound and pause. A
  // backend on a loaded machine can still be writing its argv, so give it a moment
  const sessions = model.sessions.map(describeSession).toSorted()
  const sameSessions = (live: string[]) => JSON.stringify(live) === JSON.stringify(sessions)
  const live = await waitFor(() => liveSessions().toSorted(), sameSessions, {
    timeoutMs: 1000,
  }).catch(() => liveSessions().toSorted())
  expect(live).toEqual(sessions)

  // Every decoy is alive
  for (const decoy of decoys)
    expect({ decoy: decoy.name, alive: processAlive(decoy.pid) }).toEqual({
      decoy: decoy.name,
      alive: true,
    })

  // The saved screens match, for the next launch (a backend's own death saves without waiting)
  const want = expectedRows(model)
  const read = async () =>
    (await savedRows(real.app)).map((row) => ({
      screen: row.screen,
      wallpaperId: row.wallpaper_id,
      paused: row.paused === 1,
    }))
  await waitFor(read, (rows) => JSON.stringify(rows) === JSON.stringify(want), { timeoutMs: 1000 })
}

// ── Commands ───────────────────────────────────────────────────────────────

type Command = fc.AsyncCommand<Model, Real>

class Apply implements Command {
  constructor(
    readonly screens: string[],
    readonly wallpaper: number,
    readonly shared: boolean,
  ) {}
  check = () => true
  async run(model: Model, real: Real) {
    const placements = this.shared
      ? [{ screens: this.screens, item: item(this.wallpaper), paused: false }]
      : this.screens.map((screen) => ({
          screens: [screen],
          item: item(this.wallpaper),
          paused: false,
        }))
    const result = await real.app.run(real.supervisor.dispatch({ kind: 'show', placements }))

    release(model, this.screens)
    const next = { wallpaper: this.wallpaper, silent: model.silent, paused: false }
    if (this.shared) model.sessions.push({ screens: [...this.screens], ...next })
    else for (const screen of this.screens) model.sessions.push({ screens: [screen], ...next })

    expect(result).toEqual({ shown: this.screens, failed: [], pauseFailed: [] })
    await checkAgainst(model, real)
  }
  toString = () =>
    `apply(${this.screens.join('+')}, w${this.wallpaper}, ${this.shared ? 'shared' : 'separate'})`
}

/** Mute or unmute: save the sound setting, then start every screen again, as the settings route does. */
class ToggleSound implements Command {
  check = (model: Readonly<Model>) => model.sessions.length > 0
  async run(model: Model, real: Real) {
    const settingsService = real.app.service(SettingsService)
    model.silent = !model.silent
    await real.app.run(settingsService.saveSettings({ silent: model.silent }))
    const result = await real.app.run(real.supervisor.dispatch({ kind: 'restart' }))

    const screens = knownScreens(model)
    restartModel(model)
    expect({ ...result, shown: result.shown.toSorted() }).toEqual({
      shown: screens.toSorted(),
      failed: [],
      pauseFailed: [],
    })
    await checkAgainst(model, real)
  }
  toString = () => 'toggleSound'
}

class SetPaused implements Command {
  constructor(
    readonly paused: boolean,
    readonly screens: string[] | undefined,
  ) {}
  check = () => true
  async run(model: Model, real: Real) {
    const result = await real.app.run(
      real.supervisor.dispatch({
        kind: this.paused ? 'pause' : 'resume',
        screens: this.screens,
      }),
    )

    const known = new Set(knownScreens(model))
    const targets = (this.screens ?? [...known]).filter((screen) => known.has(screen))
    const changed: string[] = []
    for (const screen of targets) {
      const session = sessionOf(model, screen)
      if (!session || session.paused === this.paused) continue
      session.paused = this.paused
      changed.push(...session.screens)
    }

    expect({ changed: result.changed.toSorted(), failed: result.failed }).toEqual({
      changed: changed.toSorted(),
      failed: [],
    })
    await checkAgainst(model, real)
  }
  toString = () => `${this.paused ? 'pause' : 'resume'}(${this.screens?.join('+') ?? 'all'})`
}

class Stop implements Command {
  constructor(readonly screens: string[] | undefined) {}
  check = () => true
  async run(model: Model, real: Real) {
    const result = await real.app.run(
      real.supervisor.dispatch({ kind: 'stop', screens: this.screens }),
    )

    const known = new Set(knownScreens(model))
    const stopped = [...new Set(this.screens ?? known)].filter((screen) => known.has(screen))
    release(model, stopped)

    expect(result.stopped.toSorted()).toEqual(stopped.toSorted())
    await checkAgainst(model, real)
  }
  toString = () => `stop(${this.screens?.join('+') ?? 'all'})`
}

/** A backend dies by itself: SIGKILL from outside the app. Its screens are forgotten and announced. */
class BackendDies implements Command {
  constructor(readonly pick: number) {}
  check = (model: Readonly<Model>) => model.sessions.length > 0
  async run(model: Model, real: Real) {
    const session = model.sessions[this.pick % model.sessions.length]
    const victim = env
      .liveBackends()
      .find(({ args }) => args.includes('--screen-root') && args.includes(session.screens[0]))
    expect(victim).toBeDefined()
    const announced = real.stopped
    process.kill(victim?.pid ?? -1, 'SIGKILL')

    model.sessions = model.sessions.filter((other) => other !== session)
    await waitFor(
      () => [...real.supervisor.screens().keys()],
      (screens) => !screens.some((screen) => session.screens.includes(screen)),
    )
    expect(real.stopped).toBe(announced + 1)
    await checkAgainst(model, real)
  }
  toString = () => `backendDies(#${this.pick})`
}

/**
 * Quit and launch again, then restart as main does: every saved screen comes
 * back, paused if it was. With `leftovers`, backends a crashed run left on
 * some saved screens are running first; restore must kill those, and only those.
 */
class Relaunch implements Command {
  constructor(readonly leftovers: boolean[]) {}
  check = () => true
  async run(model: Model, real: Real) {
    await real.app.quit()
    // The backends got SIGTERM; give each a moment to exit
    await waitFor(env.liveBackends, (left) => left.length === 0)

    const saved = knownScreens(model)
    const left = saved.filter((_, index) => this.leftovers[index % this.leftovers.length])
    const pids = left.map((screen) =>
      env.spawn(`linux-wallpaperengine --screen-root ${screen} --bg ${env.root}/crashed-run`),
    )

    await launch(real)

    const result = await real.app.run(real.supervisor.dispatch({ kind: 'restart' }))

    restartModel(model)
    expect({ shown: result.shown.toSorted(), failed: result.failed }).toEqual({
      shown: saved.toSorted(),
      failed: [],
    })
    // The restart cleared each leftover with pkill -9, which returns once the signal is sent
    await waitFor(
      () => pids.filter(processAlive),
      (alive) => alive.length === 0,
    )
    await checkAgainst(model, real)
  }
  toString = () => `relaunch(leftovers: ${this.leftovers.map(Number).join('')})`
}

// ── The property ───────────────────────────────────────────────────────────

const someScreens = fc.subarray(SCREENS, { minLength: 1 })
const target = fc.option(fc.subarray(SCREENS), { nil: undefined })
const wallpaper = fc.nat(WALLPAPERS.length - 1)

const apply = fc
  .tuple(someScreens, wallpaper, fc.boolean())
  .map(([screens, w, shared]) => new Apply(screens, w, shared))
const toggleSound = fc.constant(new ToggleSound())
const setPaused = fc
  .tuple(fc.boolean(), target)
  .map(([paused, screens]) => new SetPaused(paused, screens))

// Repeated entries weigh a command up; relaunch is the slowest, so it comes least
const commands = [
  apply,
  apply,
  toggleSound,
  toggleSound,
  setPaused,
  setPaused,
  setPaused,
  target.map((screens) => new Stop(screens)),
  fc.nat(5).map((pick) => new BackendDies(pick)),
  fc.array(fc.boolean(), { minLength: 1, maxLength: 3 }).map((left) => new Relaunch(left)),
]

it(
  'keeps screens, backends, pauses and saved rows in step with the model, and never kills a decoy',
  async () => {
    let real: Real | undefined
    await fc.assert(
      // Every run starts from an apply, so the commands after it have screens to act on
      fc.asyncProperty(
        apply,
        fc.commands(commands, { maxCommands: 10, size: 'max' }),
        async (first, cmds) => {
          if (real) await real.app.quit()
          fs.rmSync(env.dbPath, { force: true })
          respawnDecoys()
          const launched = await launch({ stopped: 0 })
          await launched.app.run(launched.app.service(SettingsService).resetSettings)
          real = launched
          await launched.app.seedLibrary(
            WALLPAPERS.map((id, index) => ({ id: `steam:${id}`, path: folderOf(index) })),
          )
          const sequence = function* () {
            yield first
            yield* cmds
          }
          await fc.asyncModelRun(
            () => ({ model: { sessions: [], silent: false }, real: launched }),
            sequence(),
          )
        },
      ),
      params(5),
    )
    await real?.app.quit()
    // The backends got SIGTERM; give each a moment to exit
    await waitFor(env.liveBackends, (left) => left.length === 0)
  },
  timeout(30_000),
)

// ── Which screens a command means ──────────────────────────────────────────
// A placement that names no screens goes on every connected screen, and window
// mode puts everything into one window. Read from the supervisor, the live fake
// backends' argv and the connected monitors.

const loadServices = (of: TestApp) => ({
  supervisor: of.service(SupervisorService),
  settings: of.service(SettingsService),
})

/** Each live backend's screens and wallpaper, from its argv. */
const backends = () =>
  env
    .liveBackends()
    .map(({ args, stopped }) => ({
      screens: args.flatMap((arg, index) => (args[index - 1] === '--screen-root' ? arg : [])),
      wallpaper: WALLPAPERS.findIndex(
        (_, index) => folderOf(index) === args[args.indexOf('--bg') + 1],
      ),
      paused: stopped,
    }))
    .toSorted((a, b) => a.wallpaper - b.wallpaper)

const settle = (want: unknown) =>
  waitFor(backends, (live) => JSON.stringify(live) === JSON.stringify(want), {
    timeoutMs: 1000,
  }).catch(() => backends())

describe('which screens a command means', () => {
  const MONITORS = ['DP-1', 'DP-2', 'HDMI-A-1'].map((name) => env.screen(name))
  let app: TestApp
  let services: ReturnType<typeof loadServices>

  beforeAll(async () => {
    fs.rmSync(env.dbPath, { force: true })
    app = await bootApp(env)
    await app.seedLibrary(
      WALLPAPERS.map((id, index) => ({ id: `steam:${id}`, path: folderOf(index) })),
    )
    services = loadServices(app)
    await app.run(services.settings.resetSettings)
  })
  afterAll(() => app.quit())

  const reset = async () => {
    await app.run(services.supervisor.dispatch({ kind: 'stop' }))
    await app.run(services.settings.saveSettings({ windowMode: false }))
    expect(env.liveBackends()).toEqual([])
  }

  it(
    'shows a placement that names no screens on every connected screen, as one backend',
    async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.subarray(MONITORS, { minLength: 1 }),
          fc.nat(1),
          async (connected, shown) => {
            await reset()
            env.setMonitors(
              connected.map((name, index) => ({
                name,
                width: 1920,
                height: 1080,
                x: index * 1920,
              })),
            )

            const result = await app.run(
              services.supervisor.dispatch({
                kind: 'show',
                placements: [{ item: item(shown) }],
              }),
            )

            expect(result).toEqual({ shown: connected, failed: [], pauseFailed: [] })
            expect(await settle([{ screens: connected, wallpaper: shown, paused: false }])).toEqual(
              [{ screens: connected, wallpaper: shown, paused: false }],
            )
            expect([...services.supervisor.screens().keys()].toSorted()).toEqual(
              connected.toSorted(),
            )
          },
        ),
        params(8),
      )
      await reset()
    },
    timeout(20_000),
  )

  it('starts the wallpaper asked for after what it leaves of the old one, which X11 needs', async () => {
    await reset()
    const [one, two] = MONITORS
    const show = (screens: string[], wallpaper: number) =>
      app.run(
        services.supervisor.dispatch({
          kind: 'show',
          placements: [{ screens, item: item(wallpaper) }],
        }),
      )
    await show([one, two], 0)
    await show([one], 1)
    const want = [
      { screens: [two], wallpaper: 0, paused: false },
      { screens: [one], wallpaper: 1, paused: false },
    ]
    expect(await settle(want)).toEqual(want)
    const startedAt = (screen: string) => {
      const pid = env.liveBackends().find(({ args }) => args.includes(screen))?.pid
      // Field 22 of its stat, counted after the name
      return Number(fs.readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1].split(' ')[19])
    }
    expect(startedAt(one)).toBeGreaterThan(startedAt(two))
    await reset()
  })

  it(
    'moves every screen into the one window when window mode turns on, and clears it when it turns off',
    async () => {
      env.setMonitors(
        MONITORS.map((name, index) => ({ name, width: 1920, height: 1080, x: index * 1920 })),
      )
      await fc.assert(
        fc.asyncProperty(
          fc.uniqueArray(
            fc.record({
              screen: fc.constantFrom(...MONITORS),
              wallpaper: fc.nat(1),
              paused: fc.boolean(),
            }),
            { minLength: 1, maxLength: 3, selector: (shown) => shown.screen },
          ),
          fc.subarray(MONITORS, { minLength: 1 }),
          async (shown, named) => {
            await reset()
            for (const { screen, wallpaper: shownWallpaper, paused } of shown) {
              await app.run(
                services.supervisor.dispatch({
                  kind: 'show',
                  placements: [{ screens: [screen], item: item(shownWallpaper) }],
                }),
              )
              if (paused)
                await app.run(services.supervisor.dispatch({ kind: 'pause', screens: [screen] }))
            }

            // On: the window shows what the first screen showed, paused if that was
            await app.run(services.settings.saveSettings({ windowMode: true }))
            const on = await app.run(services.supervisor.dispatch({ kind: 'restart' }))
            const first = shown[0]
            expect(on).toEqual({ shown: [WINDOW_SCREEN], failed: [], pauseFailed: [] })
            const window = [{ screens: [], wallpaper: first.wallpaper, paused: first.paused }]
            expect(await settle(window)).toEqual(window)
            expect([...services.supervisor.screens().keys()]).toEqual([WINDOW_SCREEN])

            // A show in window mode goes into the window, whichever screens it names
            const other = 1 - first.wallpaper
            const moved = await app.run(
              services.supervisor.dispatch({
                kind: 'show',
                placements: [{ screens: named, item: item(other), paused: false }],
              }),
            )
            expect(moved.shown).toEqual([WINDOW_SCREEN])
            const replaced = [{ screens: [], wallpaper: other, paused: false }]
            expect(await settle(replaced)).toEqual(replaced)

            // Off: nothing draws on a real screen, so the window goes and nothing comes back
            await app.run(services.settings.saveSettings({ windowMode: false }))
            const off = await app.run(services.supervisor.dispatch({ kind: 'restart' }))
            expect(off).toEqual({ shown: [], failed: [], pauseFailed: [] })
            expect(await settle([])).toEqual([])
            expect([...services.supervisor.screens().keys()]).toEqual([])
          },
        ),
        params(8),
      )
      await reset()
    },
    timeout(30_000),
  )

  it(
    'stops the window in window mode when any screen is named',
    async () => {
      await fc.assert(
        fc.asyncProperty(fc.subarray(MONITORS, { minLength: 1 }), async (named) => {
          await reset()
          await app.run(services.settings.saveSettings({ windowMode: true }))
          await app.run(
            services.supervisor.dispatch({ kind: 'show', placements: [{ item: item(0) }] }),
          )
          expect(await settle([{ screens: [], wallpaper: 0, paused: false }])).toHaveLength(1)

          const { stopped } = await app.run(
            services.supervisor.dispatch({ kind: 'stop', screens: named }),
          )
          expect(stopped).toEqual([WINDOW_SCREEN])
          expect(await settle([])).toEqual([])
        }),
        params(5),
      )
      await reset()
    },
    timeout(20_000),
  )
})

// ── Quitting ───────────────────────────────────────────────────────────────
// Quitting, which disposes the runtime, interrupts the command that runs and the
// ones waiting for it. Each fails as quitting, and none of them changes the
// screens or the saved rows.

describe('quitting', () => {
  it('cuts the running command short, never runs the waiting ones, and keeps the saved screens', async () => {
    fs.rmSync(env.dbPath, { force: true })
    const app = await bootApp(env)
    await app.seedLibrary(
      WALLPAPERS.map((id, index) => ({ id: `steam:${id}`, path: folderOf(index) })),
    )
    await app.run(app.service(SettingsService).resetSettings)
    const supervisor = app.service(SupervisorService)
    const [screen] = SCREENS
    await app.run(
      supervisor.dispatch({ kind: 'show', placements: [{ screens: [screen], item: item(0) }] }),
    )
    await waitFor(env.liveBackends, (live) => live.length === 1)

    // A restart that waits inside the queue until the test lets it go, and a stop behind it.
    // Their callers run off the runtime, which interrupts its own fibers when it is disposed
    const inside = Promise.withResolvers<void>()
    const gate = Promise.withResolvers<void>()
    const running = Effect.runPromise(
      supervisor.dispatch({
        kind: 'restart',
        instead: () =>
          Effect.promise(async () => {
            inside.resolve()
            await gate.promise
            return [{ screens: [screen], item: item(1) }]
          }),
      }),
    )
    const waiting = Effect.runPromise(supervisor.dispatch({ kind: 'stop' }))
    await inside.promise
    const quitting = app.quit()
    gate.resolve()

    await expect(running).rejects.toThrow('The app is quitting')
    await expect(waiting).rejects.toThrow('The app is quitting')
    await quitting
    // Quitting killed the backend, and the screen stays saved for the next launch
    await waitFor(env.liveBackends, (live) => live.length === 0)
    const relaunched = await bootApp(env)
    expect(await savedRows(relaunched)).toEqual([{ screen, wallpaper_id: keyOf(0), paused: 0 }])
    await relaunched.quit()
  })
})

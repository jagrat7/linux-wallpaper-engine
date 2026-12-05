import * as fs from 'node:fs'
import fc from 'fast-check'
import { afterAll, expect, it } from 'vite-plus/test'
import type { ScreenItem } from '@wallpaperx/contracts/wallpaper'
import type { WallpaperKey } from '@wallpaperx/contracts/provider'
import { bootApp, type TestApp } from '#test/helpers/app'
import { params, timeout } from '#test/helpers/arbitraries'
import { processAlive, waitFor } from '#test/helpers/fake-commands'
import { createTestEnv } from '#test/helpers/test-env'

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
}

const sessionOf = (model: Model, screen: string) =>
  model.sessions.find((session) => session.screens.includes(screen))

const knownScreens = (model: Model) => model.sessions.flatMap((session) => session.screens)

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

const loadSupervisor = async (app: TestApp) => (await app.load('supervisor')).supervisorService

interface Real {
  app: TestApp
  supervisor: Awaited<ReturnType<typeof loadSupervisor>>
  /** How often `wallpaper.stopped` was announced. */
  stopped: number
}

const item = (wallpaper: number, silent: boolean): ScreenItem => ({
  kind: 'wallpaper-engine',
  wallpaperId: keyOf(wallpaper),
  options: { backgroundId: folderOf(wallpaper), silent },
})

/** Launches the app on the database file, counting `wallpaper.stopped` into `real`. */
const launch = async (real: Pick<Real, 'stopped'>): Promise<Real> => {
  const app = await bootApp(env)
  const launched = Object.assign(real, { app, supervisor: await loadSupervisor(app) })
  const { invalidationService } = await app.load('invalidation')
  invalidationService.subscribe((key) => {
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

const silentIn = (options: unknown) =>
  typeof options === 'object' && options !== null && 'silent' in options && options.silent === true

const savedRows = (app: TestApp) =>
  app.sql<{ screen: string; wallpaper_id: string; options: string; paused: number }>(
    'SELECT screen, wallpaper_id, options, paused FROM screen_state ORDER BY screen',
  )

const expectedRows = (model: Model) =>
  model.sessions
    .flatMap((session) =>
      session.screens.map((screen) => ({
        screen,
        wallpaperId: keyOf(session.wallpaper),
        silent: session.silent,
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
      silent: state.item.options.silent ?? false,
      paused: state.paused,
      live: state.live,
      named: state.item.options.screen,
    }))
    .toSorted((a, b) => (a.screen < b.screen ? -1 : 1))
  expect(screens).toEqual(
    expectedRows(model).map((row) => ({ ...row, live: true, named: row.screen })),
  )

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
  const want = expectedRows(model).map(({ screen, wallpaperId, silent, paused }) => ({
    screen,
    wallpaperId,
    silent,
    paused,
  }))
  const read = async () =>
    (await savedRows(real.app)).map((row) => ({
      screen: row.screen,
      wallpaperId: row.wallpaper_id,
      silent: silentIn(JSON.parse(row.options)),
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
    readonly silent: boolean,
  ) {}
  check = () => true
  async run(model: Model, real: Real) {
    const placements = this.shared
      ? [{ screens: this.screens, item: item(this.wallpaper, this.silent), paused: false }]
      : this.screens.map((screen) => ({
          screens: [screen],
          item: item(this.wallpaper, this.silent),
          paused: false,
        }))
    const result = await real.supervisor.dispatch({ kind: 'show', placements })

    release(model, this.screens)
    const next = { wallpaper: this.wallpaper, silent: this.silent, paused: false }
    if (this.shared) model.sessions.push({ screens: [...this.screens], ...next })
    else for (const screen of this.screens) model.sessions.push({ screens: [screen], ...next })

    expect(result).toEqual({ shown: this.screens, failed: [], pauseFailed: [] })
    await checkAgainst(model, real)
  }
  toString = () =>
    `apply(${this.screens.join('+')}, w${this.wallpaper}, ${this.shared ? 'shared' : 'separate'}${this.silent ? ', silent' : ''})`
}

/** Mute or unmute: show the screen's backend again with sound flipped, keeping its pause, as reapply does. */
class ToggleSound implements Command {
  constructor(readonly pick: number) {}
  check = (model: Readonly<Model>) => model.sessions.length > 0
  async run(model: Model, real: Real) {
    const session = model.sessions[this.pick % model.sessions.length]
    const screens = [...session.screens]
    const result = await real.supervisor.dispatch({
      kind: 'show',
      placements: [{ screens, item: item(session.wallpaper, !session.silent) }],
    })

    release(model, screens)
    model.sessions.push({ ...session, screens, silent: !session.silent })

    expect(result).toEqual({ shown: screens, failed: [], pauseFailed: [] })
    await checkAgainst(model, real)
  }
  toString = () => `toggleSound(#${this.pick})`
}

class SetPaused implements Command {
  constructor(
    readonly paused: boolean,
    readonly screens: string[] | undefined,
  ) {}
  check = () => true
  async run(model: Model, real: Real) {
    const result = await real.supervisor.dispatch({
      kind: this.paused ? 'pause' : 'resume',
      screens: this.screens,
    })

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
    const result = await real.supervisor.dispatch({ kind: 'stop', screens: this.screens })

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
 * Quit and launch again, then restore: every saved screen comes back on its own
 * backend, paused if it was. With `leftovers`, backends a crashed run left on
 * some saved screens are running first; restore must kill those, and only those.
 */
class Relaunch implements Command {
  constructor(readonly leftovers: boolean[]) {}
  check = () => true
  async run(model: Model, real: Real) {
    await real.app.quit()
    expect(env.liveBackends()).toEqual([])

    const saved = knownScreens(model)
    const left = saved.filter((_, index) => this.leftovers[index % this.leftovers.length])
    const pids = left.map((screen) =>
      env.spawn(`linux-wallpaperengine --screen-root ${screen} --bg ${env.root}/crashed-run`),
    )

    await launch(real)

    const result = await real.supervisor.dispatch({
      kind: 'show',
      replace: true,
      placements: async (current) =>
        [...current].map(([screen, state]) => ({ screens: [screen], item: state.item })),
    })

    model.sessions = model.sessions.flatMap((session) =>
      session.screens.map((screen) => ({ ...session, screens: [screen] })),
    )
    expect({ shown: result.shown.toSorted(), failed: result.failed }).toEqual({
      shown: saved.toSorted(),
      failed: [],
    })
    for (const pid of pids) expect(processAlive(pid)).toBe(false)
    await checkAgainst(model, real)
  }
  toString = () => `relaunch(leftovers: ${this.leftovers.map(Number).join('')})`
}

// ── The property ───────────────────────────────────────────────────────────

const someScreens = fc.subarray(SCREENS, { minLength: 1 })
const target = fc.option(fc.subarray(SCREENS), { nil: undefined })
const wallpaper = fc.nat(WALLPAPERS.length - 1)

const apply = fc
  .tuple(someScreens, wallpaper, fc.boolean(), fc.boolean())
  .map(([screens, w, shared, silent]) => new Apply(screens, w, shared, silent))
const toggleSound = fc.nat(5).map((pick) => new ToggleSound(pick))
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
          real = launched
          await launched.app.seedLibrary(
            WALLPAPERS.map((id, index) => ({ id: `steam:${id}`, path: folderOf(index) })),
          )
          const sequence = function* () {
            yield first
            yield* cmds
          }
          await fc.asyncModelRun(() => ({ model: { sessions: [] }, real: launched }), sequence())
        },
      ),
      params(5),
    )
    await real?.app.quit()
    expect(env.liveBackends()).toEqual([])
  },
  timeout(30_000),
)

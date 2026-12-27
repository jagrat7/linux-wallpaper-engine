import * as fs from 'node:fs'
import * as path from 'node:path'
import fc from 'fast-check'
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'
import { DEFAULT_SETTINGS } from '@wallpaperx/contracts/app'
import { IMAGE_HOST_PROGRAM } from '@wallpaperx/contracts/provider'
import { WINDOW_SCREEN, type ScreenItem } from '@wallpaperx/contracts/wallpaper'
import { bootApp, onInvalidate, type TestApp } from '#test/helpers/app'
import { params, timeout } from '#test/helpers/arbitraries'
import {
  HOST_PROGRAM_HELP,
  processAlive,
  waitFor,
  writeFakeSwaybg,
} from '#test/helpers/fake-commands'
import { createTestEnv } from '#test/helpers/test-env'
import { SettingsService } from '../../settings'
import { SupervisorService } from '../../supervisor/supervisor'
import { RendererService } from '../renderer'

// Still images on screen (ADR 0010): the supervisor with both renderers, the
// Wallpaper Engine one and swaybg, one process per screen. The fake swaybg records
// its argv as the fake `linux-wallpaperengine` does, so `env.liveHostPrograms()` lists
// both, told apart by their command line. Screens are this run's own
// (`env.screen`), and decoys this run starts check that nothing else is killed:
// the compositor's own swaybg on a managed screen, swaybgs on lookalike screens,
// and an image whose name a pattern that is not escaped would match.

const WALLPAPERS = ['401000001', '401000002']
const env = createTestEnv({ wallpapers: WALLPAPERS.map((id) => ({ id })) })
writeFakeSwaybg(env.bin)
const SWAYBG = path.join(env.bin.binDir, 'swaybg')

// `.` in DP.1 and `+()` in an image name must be escaped in the clear pattern
const SCREENS = [env.screen('DP.1'), env.screen('HDMI-A-1'), env.screen('eDP-1')]
const PICTURES = path.join(env.home, 'Pictures')
const IMAGE_FILES = ['sea.png', 'a b+(1).jpg', 'ünïcode.webp', 'exit-early.png'].map((name) =>
  path.join(PICTURES, name),
)
fs.mkdirSync(PICTURES, { recursive: true })
for (const file of IMAGE_FILES) fs.writeFileSync(file, 'not really an image')

/** What a screen can show: two Wallpaper Engine projects, then three still images. */
const ITEMS: ScreenItem[] = [
  ...WALLPAPERS.map((id): ScreenItem => ({ kind: 'wallpaper-engine', wallpaperId: `steam:${id}` })),
  ...['sea', 'odd', 'unicode'].map((id): ScreenItem => ({
    kind: 'image',
    wallpaperId: `local:${id}`,
  })),
]
const EXIT_EARLY: ScreenItem = { kind: 'image', wallpaperId: 'local:exit-early' }
const SHOWN_ITEMS = [0, 1, 2, 3, 4] as const
const isImage = (item: number) => ITEMS[item].kind === 'image'
const targetOf = (item: number) =>
  isImage(item)
    ? IMAGE_FILES[item - WALLPAPERS.length]
    : env.steam.folderOf({ id: WALLPAPERS[item] })

const seed = async (app: TestApp) => {
  await app.seedLibrary(
    WALLPAPERS.map((id) => ({ id: `steam:${id}`, path: env.steam.folderOf({ id }) })),
  )
  for (const [index, id] of ['sea', 'odd', 'unicode', 'exit-early'].entries()) {
    await app.sql(
      `INSERT INTO wallpapers (id, provider, provider_item_id, kind, title, path, on_disk)
       VALUES (?, 'local', ?, 'image', ?, ?, 1)
       ON CONFLICT (id) DO UPDATE SET path = excluded.path`,
      [`local:${id}`, id, id, IMAGE_FILES[index]],
    )
  }
}

const DECOYS = [
  // The compositor's own background on a managed screen, as Sway runs it
  `swaybg --output ${SCREENS[0]} --image ${env.root}/own-background.png --mode fill`,
  // The same images on screens whose names an unescaped or unanchored pattern would reach
  `swaybg --output ${env.screen('DPx1')} --image ${IMAGE_FILES[0]} --mode fill`,
  `swaybg --output ${env.screen('HDMI-A-10')} --image ${IMAGE_FILES[1]} --mode fill`,
  // An image whose name `a b+(1).jpg` matches as a regular expression, on a managed screen
  `swaybg --output ${SCREENS[1]} --image ${PICTURES}/a bb1.jpg --mode fill`,
  // A swaybg on every screen, with no --output
  `swaybg --image ${IMAGE_FILES[0]} --mode fill`,
  `linux-wallpaperengine --screen-root ${env.screen('DPx1')} --bg ${targetOf(0)}`,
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

// The live fakes, each as the screens it draws, what it shows and whether SIGSTOP holds it
const liveSessions = () =>
  env.liveHostPrograms().map(({ args, commandLine, stopped }) => {
    if (commandLine.startsWith('swaybg ')) {
      // One screen, one image, filling it: the settings are the defaults here
      expect(args).toEqual(['--output', args[1], '--image', args[3], '--mode', 'fill'])
      return JSON.stringify({
        screens: [args[1]],
        item: SHOWN_ITEMS.findIndex((item) => isImage(item) && targetOf(item) === args[3]),
        stopped,
      })
    }
    const screens = args.flatMap((arg, index) => (args[index - 1] === '--screen-root' ? arg : []))
    const bg = args[args.indexOf('--bg') + 1]
    return JSON.stringify({
      screens: screens.toSorted(),
      item: SHOWN_ITEMS.findIndex((item) => !isImage(item) && targetOf(item) === bg),
      stopped,
    })
  })

const savedRows = (app: TestApp) =>
  app.sql<{ screen: string; wallpaper_id: string; paused: number }>(
    'SELECT screen, wallpaper_id, paused FROM screen_state ORDER BY screen',
  )

// ── The model ──────────────────────────────────────────────────────────────

/**
 * One host program: a `linux-wallpaperengine` may draw several screens; a swaybg always
 * draws one. A paused image keeps its swaybg running: a still image has nothing to stop.
 */
interface Session {
  screens: string[]
  item: number
  paused: boolean
}
interface Model {
  sessions: Session[]
}

const known = (model: Model) => model.sessions.flatMap((session) => session.screens)
const sessionOf = (model: Model, screen: string) =>
  model.sessions.find((session) => session.screens.includes(screen))

/** Stops the sessions on `screens`; the rest of a Wallpaper Engine one restarts as one. */
const release = (model: Model, screens: readonly string[]) => {
  const touched = model.sessions.filter((session) =>
    session.screens.some((s) => screens.includes(s)),
  )
  model.sessions = model.sessions.filter((session) => !touched.includes(session))
  for (const session of touched) {
    const left = session.screens.filter((screen) => !screens.includes(screen))
    if (left.length > 0) model.sessions.push({ ...session, screens: left })
  }
}

/** A restart: screens with the same wallpaper and pause share one host program, but each image keeps its own swaybg. */
const restartModel = (model: Model) => {
  const groups = new Map<string, Session>()
  for (const session of model.sessions) {
    for (const screen of session.screens) {
      const key = isImage(session.item) ? screen : `${session.item}/${session.paused}`
      const group = groups.get(key)
      if (group) group.screens.push(screen)
      else groups.set(key, { ...session, screens: [screen] })
    }
  }
  model.sessions = [...groups.values()]
}

const describeModel = ({ screens, item, paused }: Session) =>
  JSON.stringify({ screens: screens.toSorted(), item, stopped: paused && !isImage(item) })

const expectedRows = (model: Model) =>
  model.sessions
    .flatMap((session) =>
      session.screens.map((screen) => ({
        screen,
        wallpaperId: ITEMS[session.item].wallpaperId,
        paused: session.paused,
      })),
    )
    .toSorted((a, b) => (a.screen < b.screen ? -1 : 1))

interface Real {
  app: TestApp
  supervisor: SupervisorService['Service']
  stopped: number
}

const launch = async (real: Pick<Real, 'stopped'>): Promise<Real> => {
  const app = await bootApp(env)
  const launched = Object.assign(real, { app, supervisor: app.service(SupervisorService) })
  onInvalidate(app.runtime, (key) => {
    if (key === 'wallpaper.stopped' && launched.app === app) launched.stopped++
  })
  return launched
}

const checkAgainst = async (model: Model, real: Real) => {
  const screens = [...real.supervisor.screens()]
    .map(([screen, state]) => ({
      screen,
      wallpaperId: state.item.wallpaperId,
      paused: state.paused,
      live: state.live,
    }))
    .toSorted((a, b) => (a.screen < b.screen ? -1 : 1))
  expect(screens).toEqual(expectedRows(model).map((row) => ({ ...row, live: true })))

  const sessions = model.sessions.map(describeModel).toSorted()
  const live = await waitFor(
    () => liveSessions().toSorted(),
    (seen) => JSON.stringify(seen) === JSON.stringify(sessions),
    { timeoutMs: 1000 },
  ).catch(() => liveSessions().toSorted())
  expect(live).toEqual(sessions)

  for (const decoy of decoys)
    expect({ decoy: decoy.name, alive: processAlive(decoy.pid) }).toEqual({
      decoy: decoy.name,
      alive: true,
    })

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
    readonly item: number,
    readonly shared: boolean,
  ) {}
  check = () => true
  async run(model: Model, real: Real) {
    const placements = this.shared
      ? [{ screens: this.screens, item: ITEMS[this.item], paused: false }]
      : this.screens.map((screen) => ({ screens: [screen], item: ITEMS[this.item], paused: false }))
    const result = await real.app.run(real.supervisor.dispatch({ kind: 'show', placements }))

    release(model, this.screens)
    // swaybg draws one screen per process, shared placement or not
    if (this.shared && !isImage(this.item))
      model.sessions.push({ screens: [...this.screens], item: this.item, paused: false })
    else
      for (const screen of this.screens)
        model.sessions.push({ screens: [screen], item: this.item, paused: false })

    expect(result).toEqual({ shown: this.screens, failed: [], pauseFailed: [] })
    await checkAgainst(model, real)
  }
  toString = () =>
    `apply(${this.screens.join('+')}, ${ITEMS[this.item].wallpaperId}, ${this.shared ? 'shared' : 'separate'})`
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

    const screens = new Set(known(model))
    const changed: string[] = []
    for (const screen of (this.screens ?? [...screens]).filter((s) => screens.has(s))) {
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
    const screens = new Set(known(model))
    const stopped = [...new Set(this.screens ?? screens)].filter((screen) => screens.has(screen))
    release(model, stopped)
    expect(result.stopped.toSorted()).toEqual(stopped.toSorted())
    await checkAgainst(model, real)
  }
  toString = () => `stop(${this.screens?.join('+') ?? 'all'})`
}

/** Settings saved: every screen starts again, a swaybg each and Wallpaper Engine grouped. */
class Restart implements Command {
  check = (model: Readonly<Model>) => model.sessions.length > 0
  async run(model: Model, real: Real) {
    const screens = known(model)
    const result = await real.app.run(real.supervisor.dispatch({ kind: 'restart' }))
    restartModel(model)
    expect({ ...result, shown: result.shown.toSorted() }).toEqual({
      shown: screens.toSorted(),
      failed: [],
      pauseFailed: [],
    })
    await checkAgainst(model, real)
  }
  toString = () => 'restart'
}

/** A host program dies by itself. Only its screens are forgotten, and it is announced once. */
class HostProgramDies implements Command {
  constructor(readonly pick: number) {}
  check = (model: Readonly<Model>) => model.sessions.length > 0
  async run(model: Model, real: Real) {
    const session = model.sessions[this.pick % model.sessions.length]
    const screen = session.screens[0]
    const victim = env
      .liveHostPrograms()
      .find(({ args }) =>
        isImage(session.item)
          ? args[0] === '--output' && args[1] === screen
          : args.includes('--screen-root') && args.includes(screen),
      )
    expect(victim).toBeDefined()
    const announced = real.stopped
    process.kill(victim?.pid ?? -1, 'SIGKILL')

    model.sessions = model.sessions.filter((other) => other !== session)
    await waitFor(
      () => [...real.supervisor.screens().keys()],
      (screens) => !screens.some((s) => session.screens.includes(s)),
    )
    expect(real.stopped).toBe(announced + 1)
    await checkAgainst(model, real)
  }
  toString = () => `hostProgramDies(#${this.pick})`
}

/**
 * Quit and launch again, then restart: every saved screen comes back with the
 * renderer of its kind. With `leftovers`, what a crashed run left on some saved
 * screens is running first, and only that is cleared.
 */
class Relaunch implements Command {
  constructor(readonly leftovers: boolean[]) {}
  check = () => true
  async run(model: Model, real: Real) {
    await real.app.quit()
    // The host programs got SIGTERM; give each a moment to exit
    await waitFor(env.liveHostPrograms, (left) => left.length === 0)

    const saved = known(model)
    const pids = saved
      .filter((_, index) => this.leftovers[index % this.leftovers.length])
      .map((screen) => {
        const item = sessionOf(model, screen)?.item ?? 0
        return env.spawn(
          isImage(item)
            ? `swaybg --output ${screen} --image ${targetOf(item)} --mode fit`
            : `linux-wallpaperengine --screen-root ${screen} --bg ${env.root}/crashed-run`,
        )
      })

    await launch(real)
    const result = await real.app.run(real.supervisor.dispatch({ kind: 'restart' }))

    restartModel(model)
    expect({ shown: result.shown.toSorted(), failed: result.failed }).toEqual({
      shown: saved.toSorted(),
      failed: [],
    })
    for (const pid of pids) expect(processAlive(pid)).toBe(false)
    await checkAgainst(model, real)
  }
  toString = () => `relaunch(leftovers: ${this.leftovers.map(Number).join('')})`
}

const someScreens = fc.subarray(SCREENS, { minLength: 1 })
const target = fc.option(fc.subarray(SCREENS), { nil: undefined })
const apply = fc
  .tuple(someScreens, fc.constantFrom(...SHOWN_ITEMS), fc.boolean())
  .map(([screens, item, shared]) => new Apply(screens, item, shared))
const commands = [
  apply,
  apply,
  apply,
  fc.tuple(fc.boolean(), target).map(([paused, screens]) => new SetPaused(paused, screens)),
  fc.tuple(fc.boolean(), target).map(([paused, screens]) => new SetPaused(paused, screens)),
  target.map((screens) => new Stop(screens)),
  fc.constant(new Restart()),
  fc.nat(5).map((pick) => new HostProgramDies(pick)),
  fc.array(fc.boolean(), { minLength: 1, maxLength: 3 }).map((left) => new Relaunch(left)),
]

describe('still images beside Wallpaper Engine projects', () => {
  it(
    'keeps every screen, host program, pause and saved row in step with the model, and never kills a decoy',
    async () => {
      let real: Real | undefined
      await fc.assert(
        fc.asyncProperty(
          apply,
          fc.commands(commands, { maxCommands: 10, size: 'max' }),
          async (first, cmds) => {
            if (real) await real.app.quit()
            fs.rmSync(env.dbPath, { force: true })
            respawnDecoys()
            const launched = await launch({ stopped: 0 })
            await launched.app.run(launched.app.service(SettingsService).resetSettings)
            await seed(launched.app)
            real = launched
            const sequence = function* () {
              yield first
              yield* cmds
            }
            await fc.asyncModelRun(() => ({ model: { sessions: [] }, real: launched }), sequence())
          },
        ),
        params(6),
      )
      await real?.app.quit()
      // The host programs got SIGTERM; give each a moment to exit
      await waitFor(env.liveHostPrograms, (left) => left.length === 0)
    },
    timeout(60_000),
  )
})

// The live fakes of one program, and a swaybg written afresh, as a package manager writes it
const swaybgs = () =>
  env.liveHostPrograms().filter(({ commandLine }) => commandLine.startsWith('swaybg '))
const engines = () =>
  env
    .liveHostPrograms()
    .filter(({ commandLine }) => commandLine.startsWith('linux-wallpaperengine '))
const writeSwaybg = (help: string | null) => {
  fs.rmSync(SWAYBG, { force: true })
  if (help !== null) writeFakeSwaybg(env.bin, help)
}

// swaybg argv in screen order
const byScreen = (a: string[], b: string[]) => a[1].localeCompare(b[1])

// ── One app for the rest ───────────────────────────────────────────────────

describe('swaybg', () => {
  let app: TestApp
  beforeAll(async () => {
    fs.rmSync(env.dbPath, { force: true })
    respawnDecoys()
    app = await bootApp(env)
    await seed(app)
  })
  afterAll(async () => {
    await app.quit()
  })

  const supervisor = () => app.service(SupervisorService)
  const reset = async () => {
    await app.run(supervisor().dispatch({ kind: 'stop' }))
    await app.sql('DELETE FROM wallpaper_overrides')
    await app.run(app.service(SettingsService).resetSettings)
    writeSwaybg(HOST_PROGRAM_HELP.swaybg)
  }

  it(
    'draws each screen with its own swaybg, scaled as the wallpaper override, then the setting, say',
    async () => {
      const settingsService = app.service(SettingsService)
      const { debugLog } = app.service(RendererService)
      const scaling = fc.constantFrom('default', 'fill', 'fit', 'stretch')
      await fc.assert(
        fc.asyncProperty(
          someScreens,
          fc.constantFrom(2, 3, 4),
          scaling,
          fc.option(scaling, { nil: undefined }),
          fc.boolean(),
          async (screens, item, defaultScaling, override, debugMode) => {
            await reset()
            if (override) {
              await app.sql(
                'INSERT INTO wallpaper_overrides (wallpaper_id, overrides, updated_at) VALUES (?, ?, 0)',
                [ITEMS[item].wallpaperId, JSON.stringify({ scaling: override })],
              )
            }
            await app.run(
              settingsService.saveSettings({ ...DEFAULT_SETTINGS, defaultScaling, debugMode }),
            )

            const result = await app.run(
              supervisor().dispatch({
                kind: 'show',
                placements: [{ screens, item: ITEMS[item] }],
              }),
            )
            expect(result).toEqual({ shown: screens, failed: [], pauseFailed: [] })

            // swaybg's own default stretches, so the app's default fills
            const chosen = override ?? defaultScaling
            const mode = chosen === 'fit' || chosen === 'stretch' ? chosen : 'fill'
            const expected = screens.map((screen) => [
              '--output',
              screen,
              '--image',
              targetOf(item),
              '--mode',
              mode,
            ])
            const live = await waitFor(swaybgs, (seen) => seen.length === screens.length)
            expect(live.map(({ args }) => args).toSorted(byScreen)).toEqual(
              expected.toSorted(byScreen),
            )
            // The flags passed are exactly the ones the version check requires
            const passed = live[0].args.filter((arg) => arg.startsWith('--'))
            expect(passed).toEqual(IMAGE_HOST_PROGRAM.requires?.flags)
            if (debugMode) {
              for (const [index, screen] of screens.entries())
                expect(debugLog.read(screen)?.command).toBe(`swaybg ${expected[index].join(' ')}`)
            }
          },
        ),
        params(12),
      )
      await reset()
      expect(swaybgs()).toEqual([])
    },
    timeout(30_000),
  )

  it(
    'refuses a swaybg whose help lacks a flag it passes, keeps the screen, and shows it once updated',
    async () => {
      const flags = IMAGE_HOST_PROGRAM.requires?.flags ?? []
      await fc.assert(
        fc.asyncProperty(
          fc.subarray([...flags]),
          fc.constantFrom(HOST_PROGRAM_HELP.swaybg, HOST_PROGRAM_HELP.swaybgArgNames),
          async (missing, help) => {
            await reset()
            const service = supervisor()
            const [screen] = SCREENS
            writeSwaybg(help)
            expect(
              await app.run(
                service.dispatch({
                  kind: 'show',
                  placements: [{ screens: [screen], item: ITEMS[2] }],
                }),
              ),
            ).toEqual({ shown: [screen], failed: [], pauseFailed: [] })

            writeSwaybg(
              help
                .split('\n')
                .filter((line) => !missing.some((flag) => line.includes(`${flag} `)))
                .join('\n'),
            )
            const restarted = await app.run(service.dispatch({ kind: 'restart' }))

            if (missing.length === 0) {
              expect(restarted).toEqual({ shown: [screen], failed: [], pauseFailed: [] })
            } else {
              expect(restarted).toEqual({
                shown: [],
                failed: [
                  {
                    screens: [screen],
                    reason: 'unusable-host-program',
                    message: `This version of swaybg cannot be used: \`swaybg\` has no ${flags.filter((flag) => missing.includes(flag)).join(', ')}. swaybg 1.0 or later is needed.`,
                  },
                ],
                pauseFailed: [],
              })
              expect(swaybgs()).toEqual([])
              expect(await savedRows(app)).toContainEqual(
                expect.objectContaining({ screen, wallpaper_id: ITEMS[2].wallpaperId }),
              )
              writeSwaybg(help)
              expect(await app.run(service.dispatch({ kind: 'restart' }))).toEqual({
                shown: [screen],
                failed: [],
                pauseFailed: [],
              })
            }
            const [shown] = await waitFor(swaybgs, (live) => live.length === 1)
            expect(shown.args.slice(0, 2)).toEqual(['--output', screen])
          },
        ),
        params(10),
      )
      await reset()
    },
    timeout(30_000),
  )

  it('says swaybg is missing when it is not on PATH, and leaves the other screens alone', async () => {
    await reset()
    writeSwaybg(null)
    // The host program service trusts a PATH lookup for a few seconds, so look again as a relaunch does
    await app.quit()
    app = await bootApp(env)
    const service = supervisor()
    const [screen, other] = SCREENS
    try {
      await app.run(
        service.dispatch({ kind: 'show', placements: [{ screens: [other], item: ITEMS[1] }] }),
      )
      const engine = await waitFor(engines, (live) => live.length === 1)
      expect(
        await app.run(
          service.dispatch({
            kind: 'show',
            placements: [{ screens: [screen], item: ITEMS[3] }],
          }),
        ),
      ).toEqual({
        shown: [],
        failed: [
          {
            screens: [screen],
            reason: 'missing-host-program',
            message: 'swaybg is not installed or is not available on PATH',
          },
        ],
        pauseFailed: [],
      })
      expect(engines()).toEqual(engine)
      expect([...service.screens().keys()]).toEqual([other])
    } finally {
      await reset()
      await app.quit()
      app = await bootApp(env)
    }
  })

  it('reports an image swaybg cannot show as exited early, leaving nothing drawn or saved', async () => {
    await reset()
    const service = supervisor()
    const screens = SCREENS.slice(0, 2)
    expect(
      await app.run(
        service.dispatch({ kind: 'show', placements: [{ screens, item: EXIT_EARLY }] }),
      ),
    ).toMatchObject({ shown: [], failed: [{ screens, reason: 'exited-early' }] })
    expect(swaybgs()).toEqual([])
    expect([...service.screens().keys()]).toEqual([])
  })

  it('refuses window mode, since swaybg has no window', async () => {
    await reset()
    const settingsService = app.service(SettingsService)
    await app.run(settingsService.saveSettings({ windowMode: true }))
    try {
      expect(
        await app.run(supervisor().dispatch({ kind: 'show', placements: [{ item: ITEMS[2] }] })),
      ).toEqual({
        shown: [],
        failed: [
          {
            screens: [WINDOW_SCREEN],
            reason: 'failed',
            message: 'Still images cannot be shown in window mode',
          },
        ],
        pauseFailed: [],
      })
      expect(swaybgs()).toEqual([])
    } finally {
      await reset()
    }
  })

  it('never killed a decoy', () => {
    for (const decoy of decoys)
      expect({ decoy: decoy.name, alive: processAlive(decoy.pid) }).toEqual({
        decoy: decoy.name,
        alive: true,
      })
  })
})

import { createHash } from 'node:crypto'
import * as fs from 'node:fs'
import * as path from 'node:path'
import fc from 'fast-check'
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'
import {
  AWWW_BACKEND,
  IMAGE_BACKEND,
  type ImageRendererId,
  type KindRenderers,
  type RendererOption,
} from '@wallpaperx/contracts/provider'
import {
  backendOrigin,
  providerProblem,
  providerSetup,
} from '@wallpaperx/provider-setup/provider-state'
import { rendererProblem, rendererSetup } from '@wallpaperx/provider-setup/renderer-setup'
import { WINDOW_SCREEN, type ScreenItem } from '@wallpaperx/contracts/wallpaper'
import { AWWW_RELEASE_GRACE_MS } from './awww.utils'
import { bootApp, onInvalidate, type TestApp } from '#test/helpers/app'
import { params, timeout } from '#test/helpers/arbitraries'
import {
  BACKEND_HELP,
  awwwEnvironments,
  awwwShown,
  liveDaemons,
  processAlive,
  waitFor,
  writeFakeAwww,
  writeFakeSwaybg,
} from '#test/helpers/fake-commands'
import { createTestEnv } from '#test/helpers/test-env'
import { SettingsService } from '../../settings'
import { SupervisorService } from '../../supervisor/supervisor'
import { RendererService } from '../renderer'

// awww as the second image renderer (ADR 0013), picked by the `imageRenderer`
// setting, beside swaybg and Wallpaper Engine projects. The fake awww-daemon stays
// alive under its command line and the fake client keeps what each daemon shows
// (`awwwShown`), so a test reads the screens as the daemon would draw them. Decoys
// this run starts check that the app never stops another awww or swww daemon: the
// user's own, another copy of the app's, and lookalike namespaces.

const WALLPAPERS = ['501000001', '501000002']
const env = createTestEnv({ wallpapers: WALLPAPERS.map((id) => ({ id })) })
writeFakeSwaybg(env.bin)
writeFakeAwww(env.bin)
const SWAYBG = path.join(env.bin.binDir, 'swaybg')
const AWWW = path.join(env.bin.binDir, 'awww')
const AWWW_DAEMON = path.join(env.bin.binDir, 'awww-daemon')
const FAIL_DAEMON = path.join(env.bin.logDir, 'awww-daemon.fail')

// A Wayland session with a layer shell, and the variables a user may set for their
// own awww, which the app's awww must never get
const SESSION_KEYS = [
  'WAYLAND_DISPLAY',
  'XDG_SESSION_DESKTOP',
  'AWWW_TRANSITION',
  'AWWW_TRANSITION_STEP',
  'AWWW_TRANSITION_FPS',
  'INVERT_Y',
  'NOTIFY_SOCKET',
] as const
const savedSession = Object.fromEntries(SESSION_KEYS.map((key) => [key, process.env[key]]))
delete process.env.XDG_SESSION_DESKTOP
Object.assign(process.env, {
  WAYLAND_DISPLAY: 'wayland-lwe-test',
  AWWW_TRANSITION: 'wipe',
  AWWW_TRANSITION_STEP: 'not-a-number',
  AWWW_TRANSITION_FPS: '999',
  INVERT_Y: 'true',
  NOTIFY_SOCKET: path.join(env.root, 'notify'),
})

// The app keeps awww's cache in its own folder, and names its daemon's namespace after it
const CACHE_HOME = path.join(env.home, '.cache', 'linux-wallpaper-engine')
const NAMESPACE = `wallpaperx-${createHash('sha256').update(CACHE_HOME).digest('hex').slice(0, 8)}`

const SCREENS = [env.screen('DP.1'), env.screen('HDMI-A-1'), env.screen('eDP-1')]
const PICTURES = path.join(env.home, 'Pictures')
const IMAGE_NAMES = ['sea', 'odd', 'unicode', 'cat', 'exit-early']
const IMAGE_FILES = ['sea.png', 'a b+(1).jpg', 'ünïcode.webp', 'cat.gif', 'exit-early.png'].map(
  (name) => path.join(PICTURES, name),
)
fs.mkdirSync(PICTURES, { recursive: true })
for (const file of IMAGE_FILES) fs.writeFileSync(file, 'not really an image')

/** Two Wallpaper Engine projects, then four still images: a PNG, a JPEG, a WebP and a GIF. */
const ITEMS: ScreenItem[] = [
  ...WALLPAPERS.map((id): ScreenItem => ({ kind: 'wallpaper-engine', wallpaperId: `steam:${id}` })),
  ...IMAGE_NAMES.slice(0, 4).map((id): ScreenItem => ({
    kind: 'image',
    wallpaperId: `local:${id}`,
  })),
]
const EXIT_EARLY: ScreenItem = { kind: 'image', wallpaperId: 'local:exit-early' }
const IMAGE_ITEMS = [2, 3, 4, 5] as const
const isImage = (item: number) => ITEMS[item].kind === 'image'
const targetOf = (item: number) =>
  isImage(item)
    ? IMAGE_FILES[item - WALLPAPERS.length]
    : env.steam.folderOf({ id: WALLPAPERS[item] })

const DECOYS = [
  // The user's own awww, for their own wallpaper, in the default namespace
  'awww-daemon',
  // Another copy of the app, before its namespace had a hash, and lookalike namespaces
  'awww-daemon --namespace wallpaperx --no-cache',
  `awww-daemon --namespace ${NAMESPACE}x --no-cache`,
  `awww-daemon --namespace other-${NAMESPACE} --no-cache`,
  // awww's old name, and a swaybg on a lookalike screen
  'swww-daemon --format xrgb',
  `swaybg --output ${env.screen('DPx1')} --image ${IMAGE_FILES[0]} --mode fill`,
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
const expectDecoysAlive = () => {
  for (const decoy of decoys)
    expect({ decoy: decoy.name, alive: processAlive(decoy.pid) }).toEqual({
      decoy: decoy.name,
      alive: true,
    })
}

afterAll(() => {
  env.dispose()
  for (const key of SESSION_KEYS) {
    if (savedSession[key] === undefined) delete process.env[key]
    else process.env[key] = savedSession[key]
  }
})

// ── The app ────────────────────────────────────────────────────────────────

const boot = async () => {
  const app = await bootApp(env)
  const { inProcessCaller } = await import('#test/helpers/rpc')
  const { SettingsRpcs } = await import('../../../../shared/rpc/settings')
  const { WallpaperRpcs } = await import('../../../../shared/rpc/wallpaper')
  const { SettingsHandlers } = await import('../../../rpc/routes/settings')
  const { WallpaperHandlers } = await import('../../../rpc/routes/wallpaper')
  const announced: string[] = []
  onInvalidate(app.runtime, (key) => announced.push(key))
  return {
    app,
    announced,
    supervisor: app.service(SupervisorService),
    settingsService: app.service(SettingsService),
    settings: inProcessCaller(SettingsRpcs, SettingsHandlers, app.runtime),
    wallpaper: inProcessCaller(WallpaperRpcs, WallpaperHandlers, app.runtime),
  }
}
type Booted = Awaited<ReturnType<typeof boot>>

const seed = async (app: TestApp) => {
  await app.seedLibrary(
    WALLPAPERS.map((id) => ({ id: `steam:${id}`, path: env.steam.folderOf({ id }) })),
  )
  for (const [index, id] of IMAGE_NAMES.entries()) {
    await app.sql(
      `INSERT INTO wallpapers (id, provider, provider_item_id, kind, title, path, on_disk)
       VALUES (?, 'local', ?, 'image', ?, ?, 1)
       ON CONFLICT (id) DO UPDATE SET path = excluded.path`,
      [`local:${id}`, id, id, IMAGE_FILES[index]],
    )
  }
}

// ── What runs ──────────────────────────────────────────────────────────────

const live = (program: string) =>
  env.liveBackends().filter(({ commandLine }) => commandLine.startsWith(`${program} `))
const daemons = () => live('awww-daemon')
const engines = () => live('linux-wallpaperengine')
const swaybgs = () => live('swaybg')

/** Each screen a live backend of `program` draws, with what it shows. */
const drawnBy = (program: 'swaybg' | 'linux-wallpaperengine') =>
  Object.fromEntries(
    program === 'swaybg'
      ? live(program).map(({ args }) => [args[1], args[3]])
      : liveDaemons(env.bin).flatMap(({ screens }) =>
          Object.entries(screens).map(([screen, { path: folder }]) => [screen, String(folder)]),
        ),
  )

/** What the app's awww daemon shows on each screen it has drawn: an image, or `-` once cleared. */
const awwwScreens = () => {
  const [daemon] = daemons()
  return daemon ? Object.fromEntries(awwwShown(env.bin, daemon.pid)) : {}
}

/** The client's `img` calls the renderer made, without the backend service's `img --help`. */
const drawCalls = () =>
  env.calls('awww').filter((call) => call[0] === 'img' && !call.includes('--help'))

/** The client's `img` for `screen`, as the app must pass it. */
const imgCall = (screen: string, file: string, resize = 'crop', noCache = true) => [
  'img',
  '--namespace',
  NAMESPACE,
  '--outputs',
  screen,
  ...(noCache ? ['--no-cache'] : []),
  '--resize',
  resize,
  '--transition-type',
  'fade',
  file,
]

/** Every awww call and daemon ran with the app's cache home and none of the user's awww variables. */
const expectCleanEnvironments = () => {
  for (const recorded of awwwEnvironments(env.bin))
    expect(recorded).toEqual({ XDG_CACHE_HOME: CACHE_HOME })
}

const savedRows = (app: TestApp) =>
  app.sql<{ screen: string; wallpaper_id: string }>(
    'SELECT screen, wallpaper_id FROM screen_state ORDER BY screen',
  )

const sortedEntries = (record: Record<string, string>) =>
  Object.entries(record).toSorted(([a], [b]) => (a < b ? -1 : 1))

// ── The model ──────────────────────────────────────────────────────────────

/** What each screen shows, by item, and the renderer the user picked for images. */
interface Model {
  screens: Map<string, number>
  choice: ImageRendererId | null
}
// Both work here, so the choice draws, and swaybg with none
const rendererOf = (model: Model): ImageRendererId => model.choice ?? 'swaybg'

type Real = Booted

const checkAgainst = async (model: Model, real: Real) => {
  const expected = [...model.screens].toSorted(([a], [b]) => (a < b ? -1 : 1))
  expect(
    [...real.supervisor.screens()]
      .map(([screen, state]) => [screen, state.item.wallpaperId, state.live] as const)
      .toSorted(([a], [b]) => (a < b ? -1 : 1)),
  ).toEqual(expected.map(([screen, item]) => [screen, ITEMS[item].wallpaperId, true]))

  const want = (kind: 'image' | 'wallpaper-engine', renderer?: ImageRendererId) =>
    Object.fromEntries(
      expected.flatMap(([screen, item]) =>
        (kind === 'image') === isImage(item) && (!renderer || rendererOf(model) === renderer)
          ? [[screen, targetOf(item)]]
          : [],
      ),
    )
  const engineWant = want('wallpaper-engine')
  const swaybgWant = want('image', 'swaybg')
  const awwwWant = want('image', 'awww')
  const settled = () => {
    const drawn = Object.fromEntries(
      Object.entries(awwwScreens()).filter(([, image]) => image !== '-'),
    )
    return {
      engines: sortedEntries(drawnBy('linux-wallpaperengine')),
      swaybgs: sortedEntries(drawnBy('swaybg')),
      awww: sortedEntries(drawn),
      daemons: daemons().map(({ args }) => args),
    }
  }
  const target = {
    engines: sortedEntries(engineWant),
    swaybgs: sortedEntries(swaybgWant),
    awww: sortedEntries(awwwWant),
    // One daemon while awww draws a screen; none a moment after the last one goes
    daemons: Object.keys(awwwWant).length > 0 ? [['--namespace', NAMESPACE, '--no-cache']] : [],
  }
  const seen = await waitFor(settled, (now) => JSON.stringify(now) === JSON.stringify(target), {
    timeoutMs: 3000,
  }).catch(settled)
  expect(seen).toEqual(target)

  // swaybg draws one screen a process, filling it
  for (const { args } of swaybgs())
    expect(args).toEqual(['--output', args[1], '--image', args[3], '--mode', 'fill'])
  // Every img the client was given is the exact command line ADR 0013 names
  for (const call of drawCalls()) expect(call).toEqual(imgCall(call[4], call.at(-1) ?? ''))
  expectCleanEnvironments()
  expectDecoysAlive()

  const rows = async () =>
    (await savedRows(real.app)).map((row) => [row.screen, row.wallpaper_id] as const)
  const wantRows = expected.map(([screen, item]) => [screen, ITEMS[item].wallpaperId] as const)
  expect(
    await waitFor(rows, (now) => JSON.stringify(now) === JSON.stringify(wantRows), {
      timeoutMs: 1000,
    }).catch(rows),
  ).toEqual(wantRows)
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
      ? [{ screens: this.screens, item: ITEMS[this.item] }]
      : this.screens.map((screen) => ({ screens: [screen], item: ITEMS[this.item] }))
    const result = await real.app.run(real.supervisor.dispatch({ kind: 'show', placements }))
    for (const screen of this.screens) model.screens.set(screen, this.item)
    expect(result).toEqual({ shown: this.screens, failed: [], pauseFailed: [] })
    await checkAgainst(model, real)
  }
  toString = () =>
    `apply(${this.screens.join('+')}, ${ITEMS[this.item].wallpaperId}, ${this.shared ? 'shared' : 'separate'})`
}

class Stop implements Command {
  constructor(readonly screens: string[] | undefined) {}
  check = () => true
  async run(model: Model, real: Real) {
    const result = await real.app.run(
      real.supervisor.dispatch({ kind: 'stop', screens: this.screens }),
    )
    const stopped = [...model.screens.keys()].filter(
      (screen) => !this.screens || this.screens.includes(screen),
    )
    for (const screen of stopped) model.screens.delete(screen)
    expect(result.stopped.toSorted()).toEqual(stopped.toSorted())
    await checkAgainst(model, real)
  }
  toString = () => `stop(${this.screens?.join('+') ?? 'all'})`
}

/**
 * The user picks the image renderer in Settings: the image screens move to it,
 * a Wallpaper Engine screen keeps its process, and the catalog is announced so
 * the picker reads it again.
 */
class Choose implements Command {
  constructor(readonly choice: ImageRendererId | null) {}
  check = () => true
  async run(model: Model, real: Real) {
    const before = engines().map(({ pid }) => pid)
    const announced = real.announced.length
    await real.settings('settings.update', { imageRenderer: this.choice })
    model.choice = this.choice

    expect(real.announced.slice(announced)).toContain('wallpaper.getWallpapers')
    expect((await real.settings('settings.get')).imageRenderer).toBe(this.choice)
    await checkAgainst(model, real)
    expect(engines().map(({ pid }) => pid)).toEqual(before)
  }
  toString = () => `choose(${this.choice ?? 'automatic'})`
}

/** The app's awww daemon dies by itself: the screens it drew are forgotten, the rest stay. */
class DaemonDies implements Command {
  check = (model: Readonly<Model>) =>
    rendererOf(model) === 'awww' && [...model.screens.values()].some(isImage)
  async run(model: Model, real: Real) {
    const [daemon] = await waitFor(daemons, (found) => found.length === 1)
    process.kill(daemon.pid, 'SIGKILL')
    const lost = [...model.screens].flatMap(([screen, item]) => (isImage(item) ? [screen] : []))
    for (const screen of lost) model.screens.delete(screen)
    await waitFor(
      () => [...real.supervisor.screens().keys()],
      (screens) => !screens.some((screen) => lost.includes(screen)),
    )
    await checkAgainst(model, real)
  }
  toString = () => 'daemonDies'
}

/**
 * Quit and launch again, then restart: every saved screen comes back with the
 * renderer the setting picks. With `leftover`, an awww daemon of the app's
 * namespace that a crashed run left is running first, and is replaced.
 */
class Relaunch implements Command {
  constructor(readonly leftover: boolean) {}
  check = () => true
  async run(model: Model, real: Real) {
    await real.app.quit()
    await waitFor(env.liveBackends, (left) => left.length === 0)
    const pid = this.leftover ? env.spawn(`awww-daemon --namespace ${NAMESPACE} --no-cache`) : null

    Object.assign(real, await boot())
    const result = await real.app.run(real.supervisor.dispatch({ kind: 'restart' }))
    expect({ shown: result.shown.toSorted(), failed: result.failed }).toEqual({
      shown: [...model.screens.keys()].toSorted(),
      failed: [],
    })
    if (pid !== null && [...model.screens.values()].some(isImage) && rendererOf(model) === 'awww')
      await waitFor(
        () => processAlive(pid),
        (alive) => !alive,
      )
    if (pid !== null) {
      // A leftover with nothing to draw is cleared once the supervisor clears its screens
      try {
        process.kill(pid, 'SIGKILL')
      } catch {
        /* the app replaced it */
      }
    }
    await checkAgainst(model, real)
  }
  toString = () => `relaunch(${this.leftover ? 'with a leftover daemon' : ''})`
}

const someScreens = fc.subarray(SCREENS, { minLength: 1 })
const target = fc.option(fc.subarray(SCREENS), { nil: undefined })
const anyItem = fc.integer({ min: 0, max: ITEMS.length - 1 })
const apply = fc
  .tuple(someScreens, anyItem, fc.boolean())
  .map(([screens, item, shared]) => new Apply(screens, item, shared))
// One screen at a time, so awww often keeps drawing some screens while another leaves it
const applyOne = fc
  .tuple(fc.constantFrom(...SCREENS), anyItem)
  .map(([screen, item]) => new Apply([screen], item, false))
const choice = fc.constantFrom<ImageRendererId | null>('awww', 'awww', 'swaybg', null)
const commands = [
  apply,
  applyOne,
  applyOne,
  target.map((screens) => new Stop(screens)),
  fc.constantFrom(...SCREENS).map((screen) => new Stop([screen])),
  choice.map((picked) => new Choose(picked)),
  fc.constant(new DaemonDies()),
  fc.boolean().map((leftover) => new Relaunch(leftover)),
]

describe('picking awww or swaybg for still images', () => {
  it(
    'keeps every screen, daemon, swaybg and saved row in step with the model, and never stops a decoy',
    async () => {
      let real: Real | undefined
      await fc.assert(
        fc.asyncProperty(
          choice,
          apply,
          fc.commands(commands, { maxCommands: 10, size: 'max' }),
          async (picked, first, cmds) => {
            if (real) await real.app.quit()
            await waitFor(env.liveBackends, (left) => left.length === 0)
            fs.rmSync(env.dbPath, { force: true })
            for (const file of ['awww.calls', 'awww.env'])
              fs.rmSync(path.join(env.bin.logDir, file), { force: true })
            respawnDecoys()
            const booted: Real = await boot()
            await booted.app.run(booted.settingsService.resetSettings)
            await booted.app.run(booted.settingsService.saveSettings({ imageRenderer: picked }))
            await seed(booted.app)
            real = booted
            const sequence = function* () {
              yield first
              yield* cmds
            }
            await fc.asyncModelRun(
              () => ({ model: { screens: new Map(), choice: picked }, real: booted }),
              sequence(),
            )
          },
        ),
        params(5),
      )
      await real?.app.quit()
      await waitFor(env.liveBackends, (left) => left.length === 0)
    },
    timeout(120_000),
  )
})

// ── One app for the rest ───────────────────────────────────────────────────

/** A program file written afresh, as a package manager writes it, so the app reads its help again. */
const rewrite = (file: string, write: (() => void) | null) => {
  fs.rmSync(file, { force: true })
  write?.()
}
const writeAwww = (help: string = BACKEND_HELP.awwwImgNoCache) =>
  rewrite(AWWW, () => {
    rewrite(AWWW_DAEMON, null)
    writeFakeAwww(env.bin, help)
  })
const writeSwaybg = (help: string = BACKEND_HELP.swaybg) =>
  rewrite(SWAYBG, () => writeFakeSwaybg(env.bin, help))

/** `help` without the lines that list `flags`, as an older build prints it. */
const withoutFlags = (help: string, flags: readonly string[]) =>
  help
    .split('\n')
    .filter(
      (line) => !flags.some((flag) => new RegExp(`(^|[\\s,])${flag}(?=[\\s,=<]|$)`).test(line)),
    )
    .join('\n')

describe('awww', () => {
  let s: Booted
  beforeAll(async () => {
    fs.rmSync(env.dbPath, { force: true })
    respawnDecoys()
    s = await boot()
    await seed(s.app)
  })
  afterAll(async () => {
    await s.app.quit()
  })

  const reset = async () => {
    await s.app.run(s.supervisor.dispatch({ kind: 'stop' }))
    await waitFor(daemons, (left) => left.length === 0)
    await s.app.sql('DELETE FROM wallpaper_overrides')
    await s.app.run(s.settingsService.resetSettings)
    await s.app.run(s.settingsService.saveSettings({ imageRenderer: 'awww' }))
    fs.rmSync(FAIL_DAEMON, { force: true })
    fs.rmSync(path.join(env.bin.logDir, 'awww.calls'), { force: true })
    writeSwaybg()
    writeAwww()
  }
  const show = (screens: string[], item: ScreenItem) =>
    s.app.run(s.supervisor.dispatch({ kind: 'show', placements: [{ screens, item }] }))
  const imgCalls = drawCalls

  it(
    "draws each screen with its own img, resized as the override, then the setting, say, and passes --no-cache only where awww's help lists it",
    async () => {
      const { debugLog } = s.app.service(RendererService)
      const scaling = fc.constantFrom('default', 'fill', 'fit', 'stretch')
      await fc.assert(
        fc.asyncProperty(
          someScreens,
          fc.constantFrom(...IMAGE_ITEMS),
          scaling,
          fc.option(scaling, { nil: undefined }),
          fc.constantFrom(BACKEND_HELP.awwwImgNoCache, BACKEND_HELP.awwwImg),
          fc.boolean(),
          async (screens, item, defaultScaling, override, help, debugMode) => {
            await reset()
            writeAwww(help)
            if (override) {
              await s.app.sql(
                'INSERT INTO wallpaper_overrides (wallpaper_id, overrides, updated_at) VALUES (?, ?, 0)',
                [ITEMS[item].wallpaperId, JSON.stringify({ scaling: override })],
              )
            }
            await s.app.run(s.settingsService.saveSettings({ defaultScaling, debugMode }))

            expect(await show(screens, ITEMS[item])).toEqual({
              shown: screens,
              failed: [],
              pauseFailed: [],
            })

            // awww's crop fills the screen, as swaybg's fill does, for the app's default
            const chosen = override ?? defaultScaling
            const resize = chosen === 'fit' || chosen === 'stretch' ? chosen : 'crop'
            const noCache = help === BACKEND_HELP.awwwImgNoCache
            const expected = screens.map((screen) =>
              imgCall(screen, targetOf(item), resize, noCache),
            )
            expect(imgCalls()).toEqual(expected)
            // The flags passed are the ones the version check requires, and the optional one it found
            const passed = expected[0].filter((arg) => arg.startsWith('--'))
            expect(passed.filter((flag) => flag !== '--no-cache')).toEqual(
              AWWW_BACKEND.requires?.flags,
            )
            expect(Object.fromEntries(awwwShown(env.bin, daemons()[0].pid))).toEqual(
              Object.fromEntries(screens.map((screen) => [screen, targetOf(item)])),
            )
            if (debugMode) {
              for (const [index, screen] of screens.entries())
                expect(debugLog.read(screen)?.command).toBe(`awww ${expected[index].join(' ')}`)
            }
            expectCleanEnvironments()
          },
        ),
        params(12),
      )
      await reset()
    },
    timeout(60_000),
  )

  it(
    "keeps awww's cache in the app's own folder, emptied before each daemon starts",
    async () => {
      await reset()
      const stale = path.join(CACHE_HOME, 'awww', '0.12.1', SCREENS[0])
      fs.mkdirSync(path.dirname(stale), { recursive: true })
      fs.writeFileSync(stale, `${NAMESPACE}\ncrop\nLanczos3\n${env.root}/old.png`)
      // The user's own awww cache, which the app never touches
      const own = path.join(env.home, '.cache', 'awww', '0.12.1', SCREENS[0])
      fs.mkdirSync(path.dirname(own), { recursive: true })
      fs.writeFileSync(own, 'the user’s own entry')

      await show([SCREENS[0]], ITEMS[2])
      await waitFor(daemons, (found) => found.length === 1)
      expect(fs.existsSync(path.join(CACHE_HOME, 'awww'))).toBe(false)
      expect(fs.readFileSync(own, 'utf8')).toBe('the user’s own entry')
      expectCleanEnvironments()
      await reset()
    },
    timeout(10_000),
  )

  it(
    'refuses an awww whose img help lacks a flag it passes, keeps the screen, and shows it once updated',
    async () => {
      const flags = AWWW_BACKEND.requires?.flags ?? []
      await fc.assert(
        fc.asyncProperty(
          fc.subarray([...flags], { minLength: 1 }),
          fc.constantFrom(BACKEND_HELP.awwwImgNoCache, BACKEND_HELP.awwwImg),
          async (missing, help) => {
            await reset()
            const [screen] = SCREENS
            expect(await show([screen], ITEMS[3])).toEqual({
              shown: [screen],
              failed: [],
              pauseFailed: [],
            })
            // swaybg cannot be used either, so nothing takes over from awww
            writeSwaybg(withoutFlags(BACKEND_HELP.swaybg, ['--mode']))
            writeAwww(withoutFlags(help, missing))
            const restarted = await s.app.run(s.supervisor.dispatch({ kind: 'restart' }))

            expect(restarted).toEqual({
              shown: [],
              failed: [
                {
                  screens: [screen],
                  reason: 'unusable-backend',
                  message: `This version of awww cannot be used: \`awww img\` has no ${flags.filter((flag) => missing.includes(flag)).join(', ')}. awww 0.12.0 or later is needed.`,
                },
              ],
              pauseFailed: [],
            })
            // The awww that runs already draws on
            expect(awwwScreens()).toEqual({ [screen]: targetOf(3) })
            expect(await savedRows(s.app)).toContainEqual({
              screen,
              wallpaper_id: ITEMS[3].wallpaperId,
            })

            writeAwww(help)
            expect(await s.app.run(s.supervisor.dispatch({ kind: 'restart' }))).toEqual({
              shown: [screen],
              failed: [],
              pauseFailed: [],
            })
            expect(awwwScreens()).toEqual({ [screen]: targetOf(3) })
          },
        ),
        params(8),
      )
      await reset()
    },
    timeout(60_000),
  )

  it(
    'says awww is missing when it or its daemon is not on PATH, and leaves the other screens alone',
    async () => {
      const [screen, other] = SCREENS
      for (const gone of [AWWW, AWWW_DAEMON]) {
        await reset()
        writeSwaybg(withoutFlags(BACKEND_HELP.swaybg, ['--mode']))
        rewrite(gone, null)
        // The backend service trusts a PATH lookup for a few seconds, so look again as a relaunch does
        await s.app.quit()
        s = await boot()
        await s.app.run(
          s.supervisor.dispatch({
            kind: 'show',
            placements: [{ screens: [other], item: ITEMS[0] }],
          }),
        )
        const engine = await waitFor(engines, (found) => found.length === 1)

        expect(await show([screen], ITEMS[2])).toEqual({
          shown: [],
          failed: [
            {
              screens: [screen],
              reason: 'missing-backend',
              message: 'awww is not installed or is not available on PATH',
            },
          ],
          pauseFailed: [],
        })
        expect(daemons()).toEqual([])
        expect(engines()).toEqual(engine)
        expect([...s.supervisor.screens().keys()]).toEqual([other])
      }
      await reset()
      await s.app.quit()
      s = await boot()
    },
    timeout(20_000),
  )

  it('reports a daemon that cannot start, as without a layer shell, with what it said', async () => {
    await reset()
    fs.writeFileSync(FAIL_DAEMON, 'your compositor does not support the layer shell protocol\n')
    expect(await show([SCREENS[0]], ITEMS[2])).toEqual({
      shown: [],
      failed: [
        {
          screens: [SCREENS[0]],
          reason: 'exited-early',
          message:
            'awww-daemon exited as it started: your compositor does not support the layer shell protocol',
        },
      ],
      pauseFailed: [],
    })
    expect(daemons()).toEqual([])
    expect(imgCalls()).toEqual([])
    await reset()
  })

  it('fails an image awww cannot read, keeps nothing of it, and leaves the other screens alone', async () => {
    await reset()
    const [screen, other, third] = SCREENS
    await show([other], ITEMS[4])
    await show([third], ITEMS[0])
    const engine = await waitFor(engines, (found) => found.length === 1)

    expect(await show([screen], EXIT_EARLY)).toEqual({
      shown: [],
      failed: [{ screens: [screen], reason: 'failed', message: 'failed to decode image' }],
      pauseFailed: [],
    })
    expect([...s.supervisor.screens().keys()].toSorted()).toEqual([other, third].toSorted())
    expect(engines()).toEqual(engine)
    await waitFor(awwwScreens, (shown) => shown[screen] === '-' || shown[screen] === undefined)
    expect(awwwScreens()[other]).toBe(targetOf(4))
    await reset()
  })

  it('puts the old images back when a new one fails', async () => {
    await reset()
    const [first, second] = SCREENS
    await show([first], ITEMS[2])
    await show([second], ITEMS[5])
    expect((await show([first, second], EXIT_EARLY)).shown).toEqual([])
    const lost = path.join(env.bin.logDir, `awww.fail.${second}`)
    fs.writeFileSync(lost, '')
    expect((await show([first, second], ITEMS[4])).shown).toEqual([])
    fs.rmSync(lost)
    // Past the grace a cleared screen gets
    await new Promise((resolve) => setTimeout(resolve, AWWW_RELEASE_GRACE_MS + 200))
    expect(awwwScreens()).toMatchObject({ [first]: targetOf(2), [second]: targetOf(5) })
    await reset()
  })

  it('clears a screen that leaves awww to transparent, keeps drawing the others, and stops the daemon after the last', async () => {
    await reset()
    const [first, second, third] = SCREENS
    await show([first], ITEMS[2])
    await show([second, third], ITEMS[5])
    const [daemon] = await waitFor(daemons, (found) => found.length === 1)

    // Before a start, the supervisor also clears screens nothing is live on; only what follows counts
    const before = env.calls('awww').length
    await s.app.run(s.supervisor.dispatch({ kind: 'stop', screens: [first] }))
    await show([second], ITEMS[0])
    const expected = { [first]: '-', [second]: '-', [third]: targetOf(5) }
    expect(
      await waitFor(awwwScreens, (now) => now[first] === '-' && now[second] === '-').catch(
        awwwScreens,
      ),
    ).toEqual(expected)
    const cleared = env
      .calls('awww')
      .slice(before)
      .filter((call) => call[0] === 'clear')
    // Transparent, so what is under awww's surface shows, and never the screen awww still draws
    for (const call of cleared) {
      expect(call).toEqual(['clear', '--namespace', NAMESPACE, '--outputs', call[4], '00000000'])
      expect(call[4].split(',')).not.toContain(third)
    }
    expect(cleared.flatMap((call) => call[4].split(',')).toSorted()).toEqual(
      [first, second].toSorted(),
    )
    expect(daemons().map(({ pid }) => pid)).toEqual([daemon.pid])

    await s.app.run(s.supervisor.dispatch({ kind: 'stop', screens: [third] }))
    await waitFor(daemons, (left) => left.length === 0)
    await reset()
  })

  it('draws a new image over the old one on the same daemon when it follows at once, for the fade', async () => {
    await reset()
    const [screen] = SCREENS
    await show([screen], ITEMS[2])
    const [daemon] = await waitFor(daemons, (found) => found.length === 1)
    await show([screen], ITEMS[3])
    // Past the moment a released screen waits before it is cleared
    await new Promise((resolve) => setTimeout(resolve, 600))
    expect(env.calls('awww').filter((call) => call[0] === 'clear')).toEqual([])
    expect(awwwScreens()).toEqual({ [screen]: targetOf(3) })
    expect(daemons().map(({ pid }) => pid)).toEqual([daemon.pid])
    await reset()
  })

  it("replaces its own daemon a crashed run left, and never stops another copy's", async () => {
    await reset()
    const otherCopyNamespace = `wallpaperx-${createHash('sha256')
      .update('/home/other/.cache/linux-wallpaper-engine')
      .digest('hex')
      .slice(0, 8)}`
    const others = [
      // A copy of the app from before the namespace had a hash, and another copy with its own cache
      env.spawn('awww-daemon --namespace wallpaperx --no-cache'),
      env.spawn(`awww-daemon --namespace ${otherCopyNamespace} --no-cache`),
    ]
    const leftover = env.spawn(`awww-daemon --namespace ${NAMESPACE} --no-cache`)
    await waitFor(
      () => [...others, leftover].every(processAlive),
      (alive) => alive,
    )

    await show([SCREENS[0]], ITEMS[2])
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(others.map(processAlive)).toEqual([true, true])
    await waitFor(
      () => processAlive(leftover),
      (alive) => !alive,
    )
    expect(awwwScreens()).toEqual({ [SCREENS[0]]: targetOf(2) })
    for (const pid of others) process.kill(pid, 'SIGKILL')
    await reset()
  })

  it('pauses and resumes a still image without stopping its daemon', async () => {
    await reset()
    const screens = SCREENS.slice(0, 2)
    await show(screens, ITEMS[5])
    for (const kind of ['pause', 'resume'] as const) {
      const result = await s.app.run(s.supervisor.dispatch({ kind, screens }))
      expect({ changed: result.changed.toSorted(), failed: result.failed }).toEqual({
        changed: screens.toSorted(),
        failed: [],
      })
      expect(daemons().map(({ stopped }) => stopped)).toEqual([false])
    }
    await reset()
  })

  it('refuses window mode, since awww draws on screens only', async () => {
    await reset()
    await s.app.run(s.settingsService.saveSettings({ windowMode: true }))
    try {
      expect(
        await s.app.run(s.supervisor.dispatch({ kind: 'show', placements: [{ item: ITEMS[2] }] })),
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
      expect(daemons()).toEqual([])
    } finally {
      await reset()
    }
  })

  it('never stopped a decoy', () => {
    expectDecoysAlive()
  })
})

// ── Which renderer works here ──────────────────────────────────────────────

type SwaybgState = 'ok' | 'missing' | 'unusable' | 'broken'
type AwwwState = 'ok' | 'ok-0.12.1' | 'missing' | 'unusable' | 'broken' | 'no-daemon'
type Session = 'wayland' | 'gnome' | 'x11'

/** A background program `ps` lists, and the name the warning gives it; none for the app's own daemon. */
const TOOLS = [
  { args: 'hyprpaper', label: 'hyprpaper' },
  { args: '/usr/bin/swww-daemon --format xrgb', label: 'swww-daemon' },
  { args: 'awww-daemon', label: 'awww-daemon' },
  {
    args: 'swaybg -i /home/u/.config/omarchy/current/background -m fill',
    label: "Omarchy's swaybg",
  },
  { args: `awww-daemon --namespace ${NAMESPACE} --no-cache`, label: null },
  { args: `/usr/bin/awww-daemon -n ${NAMESPACE}`, label: null },
  { args: 'awww-daemon --namespace wallpaperx --no-cache', label: 'awww-daemon' },
] as const

const listedNames = (labels: readonly string[]) =>
  labels.length === 1 ? labels[0] : `${labels.slice(0, -1).join(', ')} and ${labels.at(-1)}`
const toolsWarning = (labels: readonly string[]) => {
  if (labels.length === 0) return undefined
  const one = labels.length === 1
  return `${listedNames(labels)} ${one ? 'is' : 'are'} also drawing the desktop background, so ${one ? 'it' : 'they'} may cover the app's wallpaper or show through it. The app leaves ${one ? 'it' : 'them'} running.`
}
const AWWW_BESIDE_WALLPAPER_ENGINE =
  'awww-daemon opens a surface on every screen. The app keeps it empty on screens it does not draw, ' +
  'but this has not been checked on every desktop: if a Wallpaper Engine screen goes blank, pick swaybg.'
const BLOCKED: Record<Session, string | undefined> = {
  wayland: undefined,
  gnome: 'GNOME has no layer shell, which still images are drawn with.',
  x11: 'This is not a Wayland session, and still images are drawn on Wayland only.',
}

/** Why an image renderer the user picked does not draw, as the fallback says it. */
const whyNot = (option: { blocked?: string; broken: boolean; unusable: boolean }) =>
  option.blocked
    ? `cannot draw here (${option.blocked})`
    : option.broken
      ? 'does not start'
      : option.unusable
        ? 'is a version the app cannot use'
        : 'is not installed'

/** What `detectRenderers` should say for one machine, as ADR 0013's detection table has it. */
const expectedRenderers = (machine: {
  swaybg: SwaybgState
  awww: AwwwState
  session: Session
  choice: ImageRendererId | null
  wallpaperEngineShowing: boolean
  tools: readonly (typeof TOOLS)[number][]
}) => {
  const labels = [...new Set(machine.tools.flatMap(({ label }) => (label === null ? [] : [label])))]
  const blocked = BLOCKED[machine.session]
  const option = (id: ImageRendererId) => {
    const state = id === 'swaybg' ? machine.swaybg : machine.awww
    const installed = state !== 'missing'
    const broken = state === 'broken' || state === 'no-daemon'
    const unusable = state === 'unusable'
    const works = installed && !broken && !unusable && !blocked
    const warning =
      [
        id === 'awww' && works && machine.wallpaperEngineShowing
          ? AWWW_BESIDE_WALLPAPER_ENGINE
          : undefined,
        toolsWarning(labels),
      ]
        .filter(Boolean)
        .join(' ') || undefined
    return { id, installed, broken, unusable, works, blocked, warning }
  }
  const options = [option('swaybg'), option('awww')]
  const picked = options.find(({ id }) => id === machine.choice)
  const working = options.find(({ works }) => works)
  const active = (picked?.works ? picked : (working ?? picked ?? options[0])).id
  const fallback =
    picked && active !== picked.id
      ? `${picked.id} ${whyNot(picked)}, so ${active} draws still images.`
      : undefined
  return { options, active, fallback }
}

/** The parts of the image renderers' detection the oracle predicts. */
const seen = (renderers: KindRenderers | undefined) => ({
  chosen: renderers?.chosen,
  active: renderers?.active,
  fallback: renderers?.fallback,
  options: renderers?.options.map((option) => ({
    id: option.id,
    installed: option.installed,
    broken: option.broken !== undefined,
    unusable: option.unusable !== undefined,
    works: option.works,
    blocked: option.blocked,
    warning: option.warning,
  })),
})

/** What the Renderer row says is wrong with a backend in `state`, as the problem line shows it. */
const backendProblemOf = (option: RendererOption, state: SwaybgState | AwwwState) => {
  if (state === 'missing') return `${option.backend.label} is not installed`
  if (state === 'unusable') return option.unusable
  if (state === 'broken' || state === 'no-daemon')
    return `${option.backend.label} does not start: ${option.broken}`
  return undefined
}

/**
 * The Renderer row in an image provider's Configure, for each option: its button
 * (`rendererSetup`), the problem line (`rendererProblem`) and where it came from
 * (`backendOrigin`). The fakes sit on PATH with no package owning them.
 */
const expectRendererRow = (option: RendererOption, state: SwaybgState | AwwwState) => {
  const setup = rendererSetup(option)
  if (option.works) {
    expect(setup).toEqual({ kind: 'ready' })
    expect(rendererProblem(option)).toBeUndefined()
    expect(backendOrigin(option)).toBe('not from a package')
    return
  }
  if (option.blocked) {
    expect(setup).toEqual({ kind: 'blocked', reason: option.blocked })
    expect(rendererProblem(option)).toBe(option.blocked)
    return
  }
  expect(rendererProblem(option)).toBe(backendProblemOf(option, state))
  if (state === 'unusable') expect(option.unusable).toMatch(/^This version of .* cannot be used/)
  expect(setup.kind).toBe(option.route ? (option.installed ? 'reinstall' : 'install') : 'manual')
  // Update only for a version the app cannot drive that it knows how to replace
  expect('update' in setup && setup.update === true).toBe(
    Boolean(option.route) && state === 'unusable',
  )
  if (setup.kind === 'manual') expect(setup.reason).toBe(option.unsupported)
}

/** Puts one machine's programs, session and running tools in place. */
const setUpMachine = (machine: Parameters<typeof expectedRenderers>[0]) => {
  if (machine.swaybg === 'missing') rewrite(SWAYBG, null)
  else if (machine.swaybg === 'broken')
    rewrite(SWAYBG, () => env.stub('swaybg', [{ args: '--help', exitCode: 127 }]))
  else
    writeSwaybg(
      machine.swaybg === 'unusable'
        ? withoutFlags(BACKEND_HELP.swaybg, ['--image'])
        : BACKEND_HELP.swaybgArgNames,
    )
  writeAwww(
    machine.awww === 'ok-0.12.1'
      ? BACKEND_HELP.awwwImg
      : machine.awww === 'unusable'
        ? withoutFlags(BACKEND_HELP.awwwImgNoCache, ['--outputs'])
        : BACKEND_HELP.awwwImgNoCache,
  )
  if (machine.awww === 'missing') rewrite(AWWW, null)
  if (machine.awww === 'broken')
    rewrite(AWWW, () => env.stub('awww', [{ args: 'img --help', exitCode: 127 }]))
  if (machine.awww === 'no-daemon') rewrite(AWWW_DAEMON, null)

  if (machine.session === 'x11') delete process.env.WAYLAND_DISPLAY
  else process.env.WAYLAND_DISPLAY = 'wayland-lwe-test'
  process.env.XDG_CURRENT_DESKTOP = machine.session === 'gnome' ? 'GNOME' : 'test'
  env.stub('ps', [
    {
      args: '-e -ww -o pid=,ppid=,args=',
      stdout: machine.tools.map(({ args }, index) => `${7000 + index} 1 ${args}\n`).join(''),
    },
  ])
}

describe('which image renderer works on this machine', () => {
  it(
    'says for each renderer whether it works and why not, picks the one that draws, and shows it as the image providers’ backend',
    async () => {
      let s: Booted | undefined
      try {
        await fc.assert(
          fc.asyncProperty(
            fc.record({
              swaybg: fc.constantFrom<SwaybgState>('ok', 'missing', 'unusable', 'broken'),
              awww: fc.constantFrom<AwwwState>(
                'ok',
                'ok-0.12.1',
                'missing',
                'unusable',
                'broken',
                'no-daemon',
              ),
              session: fc.constantFrom<Session>('wayland', 'wayland', 'gnome', 'x11'),
              choice: fc.constantFrom<ImageRendererId | null>(null, 'swaybg', 'awww'),
              wallpaperEngineShowing: fc.boolean(),
              tools: fc.subarray([...TOOLS]),
            }),
            async (machine) => {
              if (s) await s.app.quit()
              setUpMachine(machine)
              // A fresh launch, so the backend service looks at PATH again
              s = await boot()
              await s.app.run(s.settingsService.resetSettings)
              await s.app.run(s.settingsService.saveSettings({ imageRenderer: machine.choice }))
              if (machine.wallpaperEngineShowing) {
                await seed(s.app)
                await s.app.run(
                  s.supervisor.dispatch({
                    kind: 'show',
                    placements: [{ screens: [SCREENS[2]], item: ITEMS[0] }],
                  }),
                )
              }

              const { wallpaper } = s
              const catalog = await waitFor(
                () => wallpaper('wallpaper.getWallpapers'),
                (read) => read.providers.length > 0,
              )
              const image = catalog.renderers.find(({ kind }) => kind === 'image')
              const expected = expectedRenderers(machine)
              expect(seen(image)).toEqual({
                chosen: machine.choice,
                active: expected.active,
                fallback: expected.fallback,
                options: expected.options,
              })
              // Each option carries its own backend, and the awww one what its help accepts
              expect(image?.options.map(({ backend }) => backend)).toEqual([
                IMAGE_BACKEND,
                AWWW_BACKEND,
              ])
              if (
                machine.awww === 'ok' ||
                machine.awww === 'ok-0.12.1' ||
                machine.awww === 'no-daemon'
              )
                expect(image?.options[1].accepts).toEqual(
                  machine.awww === 'ok-0.12.1' ? [] : ['--no-cache'],
                )
              // The image providers name the renderer that draws now as their image backend
              const local = catalog.providers.find(({ id }) => id === 'local')
              expect(local?.backends.find(({ kind }) => kind === 'image')?.backend?.command).toBe(
                expected.active === 'awww' ? 'awww' : 'swaybg',
              )

              const stateOf = (id: string) => (id === 'awww' ? machine.awww : machine.swaybg)
              for (const option of image?.options ?? [])
                expectRendererRow(option, stateOf(option.id))

              // Every image provider shares that backend, so its row in Settings is the
              // same: Configure while the program runs, else what its backend needs.
              // A blocked session or a missing daemon is the renderer's, not the backend's
              const images = catalog.providers.filter(({ id }) => id !== 'steam')
              expect(images.map(({ id }) => id)).toEqual([
                'wallhaven',
                'dharmx',
                'bjarneo',
                'local',
              ])
              const activeOption = image?.options.find(({ id }) => id === expected.active)
              const activeState = stateOf(expected.active)
              const programRuns = !['missing', 'unusable', 'broken'].includes(activeState)
              for (const provider of images) {
                const setup = providerSetup(provider)
                expect(setup).toEqual(local && providerSetup(local))
                expect(setup?.kind === 'configure').toBe(programRuns)
                if (!programRuns && activeOption) {
                  expect(setup?.kind).toBe(
                    rendererSetup({ ...activeOption, blocked: undefined }).kind,
                  )
                  expect(providerProblem(provider)).toBe(
                    backendProblemOf(activeOption, activeState),
                  )
                }
              }
              await s.app.run(s.supervisor.dispatch({ kind: 'stop' }))
            },
          ),
          params(30),
        )
      } finally {
        await s?.app.quit()
        process.env.WAYLAND_DISPLAY = 'wayland-lwe-test'
        process.env.XDG_CURRENT_DESKTOP = 'test'
        env.stub('ps', [])
        writeSwaybg()
        writeAwww()
      }
    },
    timeout(90_000),
  )
})

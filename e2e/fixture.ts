import * as fs from 'node:fs'
import * as path from 'node:path'
import { DatabaseSync, type SQLInputValue, type SQLOutputValue } from 'node:sqlite'
import { test as base, type Electron } from '@e2e-dev/electron'
import { expect, type Screen } from 'e2e'
import type { AppSettings } from '@wallpaperx/contracts/app'
import { createTestEnv, type TestEnv, type TestEnvOptions } from '../test/helpers/test-env.ts'
import type { FakeWallpaper } from '../test/helpers/steam-library.ts'
import type { RunProcess } from '../test/helpers/fake-commands.ts'

// The packaged app on a throwaway machine (test/helpers/test-env.ts): its own
// HOME and XDG folders, a Steam library holding SAMPLE_WALLPAPERS, two fake
// monitors and a PATH that holds only fakes, so no test reaches the user's
// files, screens or wallpapers. The app gets `machine.vars` and its own empty
// user-data folder from the engine, which is where `library.db` and
// `settings.json` live.

/** The wallpapers in every test's Steam library. */
export const SAMPLE_WALLPAPERS = [
  {
    id: '3100000001',
    title: 'Aurora Ridge',
    tags: ['Landscape'],
    contentrating: 'Everyone',
    properties: {
      showclock: { type: 'bool', text: 'Show clock', value: true, order: 1 },
      speed: { type: 'slider', text: 'Snow speed', value: 5, min: 0, max: 10, order: 2 },
    },
  },
  { id: '3100000002', title: 'Neon Harbor', tags: ['City'], contentrating: 'Everyone' },
  { id: '3100000003', title: 'Paper Lanterns', tags: ['Relaxing'], contentrating: 'Everyone' },
] as const satisfies readonly FakeWallpaper[]

export type SampleWallpaper = (typeof SAMPLE_WALLPAPERS)[number]

/** What a test sees of its machine and of the app running on it. */
export interface Machine {
  env: TestEnv
  /** The primary fake monitor, and the second one. */
  screenA: string
  screenB: string
  /** The folder the app keeps `library.db` and `settings.json` in. */
  userData: string
  /** Rows from the app's `library.db`, read with a connection of the test's own. */
  sql(query: string, ...params: SQLInputValue[]): Record<string, SQLOutputValue>[]
  /** The app's settings file as it is on disk. */
  settings(): Partial<AppSettings>
  /** The fake backends of this run that are alive, by pid. */
  backends(): RunProcess[]
  /** The backends drawing on `screen`. */
  backendsOn(screen: string): RunProcess[]
  /** The folder of a sample wallpaper, which the app passes as `--bg`. */
  folderOf(wallpaper: SampleWallpaper): string
}

/** The value after `flag` in `args`, or undefined. */
export const flagValue = (args: readonly string[], flag: string): string | undefined => {
  const index = args.indexOf(flag)
  return index === -1 ? undefined : args[index + 1]
}

/** Whether the process `pid` is still alive (not exited, not a zombie). */
export const isAlive = (pid: number): boolean => {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8')
    const state = stat.slice(stat.lastIndexOf(')') + 2).split(' ')[0]
    return state !== 'Z' && state !== 'X'
  } catch {
    return false
  }
}

// createTestEnv points this process at the machine too, for the in-process
// tests. The runner keeps its own environment: only the app gets `vars`
const createMachineEnv = (options: TestEnvOptions): TestEnv => {
  const saved = { ...process.env }
  const env = createTestEnv(options)
  for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]
  Object.assign(process.env, saved)
  return env
}

const openMachine = (env: TestEnv, userData: string): Machine => {
  const [screenA, screenB] = [env.screen('DP-1'), env.screen('HDMI-A-1')]
  return {
    env,
    screenA,
    screenB,
    userData,
    sql: (query, ...params) => {
      const db = new DatabaseSync(path.join(userData, 'library.db'))
      try {
        db.exec('PRAGMA busy_timeout = 2000')
        return db.prepare(query).all(...params)
      } finally {
        db.close()
      }
    },
    settings: () => {
      try {
        return JSON.parse(fs.readFileSync(path.join(userData, 'settings.json'), 'utf8'))
      } catch {
        return {}
      }
    },
    backends: () => env.liveBackends(),
    backendsOn: (screen) =>
      env.liveBackends().filter(({ args }) => flagValue(args, '--screen-root') === screen),
    folderOf: (wallpaper) => env.steam.folderOf(wallpaper),
  }
}

/**
 * `test` with a `machine`: the app launched on a fresh throwaway machine. After
 * the test the window is closed, the app quits as a user's would, and every
 * process of the run is killed before the machine's folders are deleted.
 */
export const machineTest = (options: TestEnvOptions = {}) =>
  base.extend<{ machine: Machine }>({
    // Every test runs on a machine, whether or not it reads it
    machine: [
      async ({ electron }, use) => {
        const env = createMachineEnv({ wallpapers: SAMPLE_WALLPAPERS, ...options })
        try {
          await electron.launch({ env: { ...env.vars, BROWSER: 'true' } })
          await use(openMachine(env, electron.userDataDir))
          // Quit through the app's own path, so its backends die with it as they would for a user
          const window = electron.windows().find((candidate) => !candidate.isClosed())
          await window?.close().catch(() => undefined)
          const deadline = Date.now() + 10_000
          while (env.liveBackends().length > 0 && Date.now() < deadline) {
            await new Promise((resolve) => setTimeout(resolve, 100))
          }
        } finally {
          env.dispose()
        }
      },
      { auto: true },
    ],
  })

/** `test` on a machine with the fake `linux-wallpaperengine` and two monitors. */
export const test = machineTest()

// ── Steps through the UI ─────────────────────────────────────────────────

type Fixtures = { screen: Screen; electron: Electron }

/** The details panel the Installed grid opens for a wallpaper. */
export const detailsPanel = ({ electron }: Pick<Fixtures, 'electron'>) =>
  electron.locator('#wallpaper-details')

/**
 * A settings row: `<div><span>Label</span>control</div>`, whose switch, select
 * or slider has no accessible name of its own. `within` is a CSS scope. The label
 * matches in any case, as the details panel title-cases property names.
 */
export const settingRow = ({ electron }: Pick<Fixtures, 'electron'>, label: string, within = '') =>
  electron.locator(`${within} div.justify-between:has(> span)`.trim()).filter({
    hasText: new RegExp(`^\\s*${label.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`, 'i'),
  })

/** Opens Installed and the details panel of `wallpaper`. */
export const openDetails = async ({ screen, electron }: Fixtures, wallpaper: SampleWallpaper) => {
  await screen.getByRole('button', 'Installed').tap()
  await screen.getByRole('heading', wallpaper.title, { level: 3 }).tap()
  await expect(
    detailsPanel({ electron }).getByRole('heading', wallpaper.title, { level: 2 }),
  ).toBeVisible()
}

/** In the open details panel, applies the wallpaper to `screenName` through the Apply chevron. */
export const applyFromDetails = async ({ screen, electron }: Fixtures, screenName: string) => {
  await electron.locator('#wallpaper-details button[aria-haspopup="menu"]').tap()
  await screen.getByRole('menuitem', new RegExp(`^${screenName}`)).tap()
}

/** Opens `wallpaper`'s details and applies it to `screenName`, then waits for its backend. */
export const applyWallpaper = async (
  fixtures: Fixtures & { machine: Machine },
  wallpaper: SampleWallpaper,
  screenName: string,
): Promise<RunProcess> => {
  await openDetails(fixtures, wallpaper)
  await applyFromDetails(fixtures, screenName)
  const folder = fixtures.machine.folderOf(wallpaper)
  await expect
    .poll(() =>
      fixtures.machine
        .backendsOn(screenName)
        .filter(({ args }) => flagValue(args, '--bg') === folder),
    )
    .toHaveLength(1)
  const [backend] = fixtures.machine
    .backendsOn(screenName)
    .filter(({ args }) => flagValue(args, '--bg') === folder)
  if (!backend) throw new Error(`No backend shows ${wallpaper.title} on ${screenName}`)
  return backend
}

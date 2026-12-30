import * as fs from 'node:fs'
import * as path from 'node:path'
import { DatabaseSync, type SQLInputValue, type SQLOutputValue } from 'node:sqlite'
import { test as base, type Electron } from '@e2e-dev/electron'
import { expect, type Screen } from 'e2e'
import type { AppSettings } from '@wallpaperx/contracts/app'
import { createChildTestEnv, type TestEnv, type TestEnvOptions } from '../test/helpers/test-env.ts'
import { SAMPLE_WALLPAPERS } from '../test/helpers/steam-library.ts'
import type { RunProcess } from '../test/helpers/fake-commands.ts'
import { blockNetwork } from '../test/helpers/network.ts'

// The packaged app on a throwaway machine (test/helpers/test-env.ts): its own
// HOME and XDG folders, a Steam library holding SAMPLE_WALLPAPERS, two fake
// monitors and a PATH that holds only fakes, so no test reaches the user's
// files, screens or wallpapers. The app gets `machine.vars` and its own empty
// user-data folder from the engine, which is where `library.db` and
// `settings.json` live. Every request it makes off the machine goes to a proxy
// that refuses it (test/helpers/network.ts), so no test reaches the internet.

export { SAMPLE_WALLPAPERS }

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
  /** Each `host:port` the app tried to reach off the machine, which the proxy refused. */
  refused(): string[]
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

const openMachine = (env: TestEnv, userData: string, refused: () => string[]): Machine => {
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
    refused,
  }
}

/**
 * `test` with a `machine`: the app launched on a fresh throwaway machine. After
 * the test the window is closed, the app quits as a user's would, and every
 * process of the run is killed before the machine's folders are deleted.
 * `prepare` puts fakes in place before the launch, and may return more variables for the app.
 */
export const machineTest = (
  options: TestEnvOptions = {},
  prepare?: (env: TestEnv) => Record<string, string> | void,
) =>
  base.extend<{ machine: Machine }>({
    // Every test runs on a machine, whether or not it reads it
    machine: [
      async ({ electron }, use) => {
        const env = createChildTestEnv({ wallpapers: SAMPLE_WALLPAPERS, ...options })
        const network = await blockNetwork()
        try {
          const extra = prepare?.(env) ?? {}
          await electron.launch({
            env: { ...env.vars, ...extra, ...network.vars, BROWSER: 'true' },
          })
          await use(openMachine(env, electron.userDataDir, network.attempts))
          // Quit through the app's own path, so its backends die with it as they would for a user
          const window = electron.windows().find((candidate) => !candidate.isClosed())
          await window?.close().catch(() => undefined)
          const deadline = Date.now() + 10_000
          while (env.liveBackends().length > 0 && Date.now() < deadline) {
            await new Promise((resolve) => setTimeout(resolve, 100))
          }
        } finally {
          env.dispose()
          await network.close()
        }
      },
      { auto: true },
    ],
  })

/** `test` on a machine with the fake `lovely` and two monitors. */
export const test = machineTest()

// ── Steps through the UI ─────────────────────────────────────────────────

type Fixtures = { screen: Screen; electron: Electron }

/** The settings panel beside the open wallpaper. */
export const detailsPanel = ({ electron }: Pick<Fixtures, 'electron'>) =>
  electron.locator('#wallpaper-details')

/** The open wallpaper's own picture, which holds its buttons. */
export const openPicture = ({ electron }: Pick<Fixtures, 'electron'>, { title }: SampleWallpaper) =>
  electron.locator('main').getByRole('group', title, { exact: true })

/**
 * A settings row: `<div><span>Label</span>control</div>`, whose switch, select
 * or slider has no accessible name of its own. `within` is a CSS scope. The label
 * matches in any case, as the details panel title-cases property names.
 */
export const settingRow = ({ electron }: Pick<Fixtures, 'electron'>, label: string, within = '') =>
  electron.locator(`${within} div.justify-between:has(> span)`.trim()).filter({
    hasText: new RegExp(`^\\s*${label.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`, 'i'),
  })

/** Opens Installed, and `wallpaper` with its settings from the gear on its tile. */
export const openDetails = async ({ screen, electron }: Fixtures, wallpaper: SampleWallpaper) => {
  await screen.getByRole('button', 'Installed').tap()
  await screen.getByRole('button', `Settings of ${wallpaper.title}`).tap()
  await expect(
    detailsPanel({ electron }).getByRole('heading', wallpaper.title, { level: 2 }),
  ).toBeVisible()
}

/** Picks `screenName` in the open settings of `wallpaper`, and applies it there. */
export const applyFromDetails = async (
  { screen, electron }: Fixtures,
  wallpaper: SampleWallpaper,
  screenName: string,
) => {
  await detailsPanel({ electron }).getByRole('combobox', 'Display').tap()
  await screen.getByRole('option', screenName).tap()
  await openPicture({ electron }, wallpaper)
    .getByRole('button', `Apply to ${screenName} ${wallpaper.title}`)
    .tap()
}

/** Opens `wallpaper`'s details and applies it to `screenName`, then waits for its backend. */
export const applyWallpaper = async (
  fixtures: Fixtures & { machine: Machine },
  wallpaper: SampleWallpaper,
  screenName: string,
): Promise<RunProcess> => {
  await openDetails(fixtures, wallpaper)
  await applyFromDetails(fixtures, wallpaper, screenName)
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

import fc from 'fast-check'
import { afterAll, beforeAll, expect, it } from 'vite-plus/test'
import { WINDOW_SCREEN } from '@wallpaperx/contracts/wallpaper'
import type { WallpaperKey } from '@wallpaperx/contracts/provider'
import { bootApp, type TestApp } from '../helpers/app'
import { params, timeout } from '../helpers/arbitraries'
import { waitFor } from '../helpers/fake-commands'
import { createTestEnv } from '../helpers/test-env'

// Which screens a command means: a placement that names none goes on every
// connected screen, and window mode puts everything into one window. Read from
// the supervisor, the live fake backends' argv and the connected monitors.

const WALLPAPERS = ['801000001', '801000002']
const env = createTestEnv({ wallpapers: WALLPAPERS.map((id) => ({ id })) })
const MONITORS = ['DP-1', 'DP-2', 'HDMI-A-1'].map((name) => env.screen(name))
const keyOf = (wallpaper: number): WallpaperKey => `steam:${WALLPAPERS[wallpaper]}`
const folderOf = (wallpaper: number) => env.steam.folderOf({ id: WALLPAPERS[wallpaper] })
const item = (wallpaper: number) => ({
  kind: 'wallpaper-engine' as const,
  wallpaperId: keyOf(wallpaper),
})
let app: TestApp

const loadServices = async (of: TestApp) => ({
  supervisor: (await of.load('supervisor')).supervisorService,
  settings: (await of.load('settings')).settingsService,
})
let services: Awaited<ReturnType<typeof loadServices>>

beforeAll(async () => {
  app = await bootApp(env)
  await app.seedLibrary(
    WALLPAPERS.map((id, index) => ({ id: `steam:${id}`, path: folderOf(index) })),
  )
  services = await loadServices(app)
})
afterAll(async () => {
  await app.quit()
  env.dispose()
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

const reset = async () => {
  await services.supervisor.dispatch({ kind: 'stop' })
  await services.settings.saveSettings({ windowMode: false })
  expect(env.liveBackends()).toEqual([])
}

it(
  'shows a placement that names no screens on every connected screen, as one backend',
  async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.subarray(MONITORS, { minLength: 1 }),
        fc.nat(1),
        async (connected, wallpaper) => {
          await reset()
          env.setMonitors(
            connected.map((name, index) => ({ name, width: 1920, height: 1080, x: index * 1920 })),
          )

          const result = await services.supervisor.dispatch({
            kind: 'show',
            placements: [{ item: item(wallpaper) }],
          })

          expect(result).toEqual({ shown: connected, failed: [], pauseFailed: [] })
          expect(await settle([{ screens: connected, wallpaper, paused: false }])).toEqual([
            { screens: connected, wallpaper, paused: false },
          ])
          expect([...services.supervisor.screens().keys()].toSorted()).toEqual(connected.toSorted())
        },
      ),
      params(8),
    )
    await reset()
  },
  timeout(20_000),
)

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
          for (const { screen, wallpaper, paused } of shown) {
            await services.supervisor.dispatch({
              kind: 'show',
              placements: [{ screens: [screen], item: item(wallpaper) }],
            })
            if (paused) await services.supervisor.dispatch({ kind: 'pause', screens: [screen] })
          }

          // On: the window shows what the first screen showed, paused if that was
          await services.settings.saveSettings({ windowMode: true })
          const on = await services.supervisor.dispatch({ kind: 'restart' })
          const first = shown[0]
          expect(on).toEqual({ shown: [WINDOW_SCREEN], failed: [], pauseFailed: [] })
          const window = [{ screens: [], wallpaper: first.wallpaper, paused: first.paused }]
          expect(await settle(window)).toEqual(window)
          expect([...services.supervisor.screens().keys()]).toEqual([WINDOW_SCREEN])

          // A show in window mode goes into the window, whichever screens it names
          const other = 1 - first.wallpaper
          const moved = await services.supervisor.dispatch({
            kind: 'show',
            placements: [{ screens: named, item: item(other), paused: false }],
          })
          expect(moved.shown).toEqual([WINDOW_SCREEN])
          const replaced = [{ screens: [], wallpaper: other, paused: false }]
          expect(await settle(replaced)).toEqual(replaced)

          // Off: nothing draws on a real screen, so the window goes and nothing comes back
          await services.settings.saveSettings({ windowMode: false })
          const off = await services.supervisor.dispatch({ kind: 'restart' })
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
        await services.settings.saveSettings({ windowMode: true })
        await services.supervisor.dispatch({ kind: 'show', placements: [{ item: item(0) }] })
        expect(await settle([{ screens: [], wallpaper: 0, paused: false }])).toHaveLength(1)

        const { stopped } = await services.supervisor.dispatch({ kind: 'stop', screens: named })
        expect(stopped).toEqual([WINDOW_SCREEN])
        expect(await settle([])).toEqual([])
      }),
      params(5),
    )
    await reset()
  },
  timeout(20_000),
)

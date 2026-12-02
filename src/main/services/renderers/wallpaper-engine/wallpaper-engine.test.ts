import fc from 'fast-check'
import { afterAll, beforeAll, expect, it } from 'vite-plus/test'
import { DEFAULT_SETTINGS, type AppSettings } from '@wallpaperx/contracts/app'
import type { WallpaperOverrides } from '@wallpaperx/contracts/wallpaper'
import { bootApp, type TestApp } from '#test/helpers/app'
import { params, timeout, wallpaperOverrides } from '#test/helpers/arbitraries'
import { waitFor } from '#test/helpers/fake-commands'
import { createTestEnv } from '#test/helpers/test-env'

// The command lines the Wallpaper Engine renderer builds for linux-wallpaperengine,
// read from the fake backend's argv, for generated settings and saved overrides,
// which it reads each time it starts.

const env = createTestEnv({ wallpapers: [{ id: '500000001' }, { id: 'exit-early' }] })
const KEY = 'steam:500000001' as const
const FOLDER = env.steam.folderOf({ id: '500000001' })
let app: TestApp

beforeAll(async () => {
  app = await bootApp(env)
  await app.seedLibrary([
    { id: KEY, path: FOLDER },
    { id: 'steam:exit-early', path: env.steam.folderOf({ id: 'exit-early' }) },
  ])
})
afterAll(async () => {
  await app.quit()
  env.dispose()
})

const SCREENS = [env.screen('DP-1'), env.screen('HDMI-A-1'), 'default']

const backendSettings = fc.record(
  {
    silent: fc.boolean(),
    volume: fc.integer({ min: 0, max: 100 }),
    noAutomute: fc.boolean(),
    audioProcessing: fc.boolean(),
    fps: fc.integer({ min: 0, max: 240 }),
    disableMouse: fc.boolean(),
    disableParallax: fc.boolean(),
    disableParticles: fc.boolean(),
    pauseOnFullscreen: fc.boolean(),
    defaultScaling: fc.constantFrom('default', 'fill', 'fit', 'stretch'),
    windowGeometry: fc.oneof(
      fc.constant(null),
      fc.constantFrom('', 'big', '0x600', '800x0', '-1x5', '12x34x56'),
      fc
        .tuple(fc.integer({ min: 1, max: 4000 }), fc.integer({ min: 1, max: 4000 }))
        .map(([width, height]) => `${width}x${height}`),
    ),
  },
  { requiredKeys: [] },
)

/** The command line the renderer's documented rules give: placement, wallpaper, then how it plays, overrides first. */
const expectedArgs = (
  screens: string[],
  settings: AppSettings,
  overrides: WallpaperOverrides,
  assetsDir: string,
) => {
  const size = /^(\d+)x(\d+)$/.exec(settings.windowGeometry?.trim() ?? '')
  const window =
    size && Number(size[1]) > 0 && Number(size[2]) > 0
      ? ['--window', `0x0x${Number(size[1])}x${Number(size[2])}`]
      : []
  const placement = screens.includes('default')
    ? window
    : screens.flatMap((screen) => ['--screen-root', screen])
  const volume = overrides.volume ?? settings.volume
  const audioProcessing = overrides.audioProcessing ?? settings.audioProcessing
  const scaling = overrides.scaling ?? settings.defaultScaling
  return [
    ...placement,
    '--bg',
    FOLDER,
    ...(settings.silent ? ['--silent'] : ['--volume', String(volume)]),
    ...(settings.noAutomute ? ['--noautomute'] : []),
    ...(audioProcessing ? [] : ['--no-audio-processing']),
    ...(settings.fps ? ['--fps', String(settings.fps)] : []),
    ...((overrides.disableMouse ?? settings.disableMouse) ? ['--disable-mouse'] : []),
    ...((overrides.disableParallax ?? settings.disableParallax) ? ['--disable-parallax'] : []),
    ...((overrides.disableParticles ?? settings.disableParticles) ? ['--disable-particles'] : []),
    ...(settings.pauseOnFullscreen ? [] : ['--no-fullscreen-pause']),
    ...(scaling && scaling !== 'default' ? ['--scaling', scaling] : []),
    '--assets-dir',
    assetsDir,
    ...Object.entries(overrides.customProperties ?? {}).flatMap(([name, value]) => [
      '--set-property',
      `${name}=${value}`,
    ]),
  ]
}

it(
  'starts the backend with the command line the settings and saved overrides give',
  async () => {
    const { wallpaperEngineRenderer, debugLog } = await app.load('renderer')
    const { settingsService } = await app.load('settings')

    await fc.assert(
      fc.asyncProperty(
        fc.subarray(SCREENS, { minLength: 1 }),
        backendSettings,
        fc.option(wallpaperOverrides, { nil: undefined }),
        fc.option(fc.constant('/opt/we-assets'), { nil: null }),
        fc.boolean(),
        async (screens, changed, overrides, assetsDir, debugMode) => {
          await app.sql('DELETE FROM wallpaper_overrides')
          if (overrides) {
            await app.sql(
              'INSERT INTO wallpaper_overrides (wallpaper_id, overrides, updated_at) VALUES (?, ?, 0)',
              [KEY, JSON.stringify(overrides)],
            )
          }
          const settings = await settingsService.saveSettings({
            ...DEFAULT_SETTINGS,
            ...changed,
            assetsDir,
            debugMode,
          })

          const started = await wallpaperEngineRenderer.start({
            screens,
            item: { kind: 'wallpaper-engine', wallpaperId: KEY },
            onExit: () => {},
          })
          expect(started.ok).toBe(true)

          const args = expectedArgs(
            screens,
            settings,
            overrides ?? {},
            assetsDir ?? env.steam.assetsDir,
          )
          const live = await waitFor(env.liveBackends, (backends) => backends.length > 0)
          expect(live.map((backend) => backend.args)).toEqual([args])
          expect(debugLog.read(screens[0])?.command).toBe(
            debugMode ? `linux-wallpaperengine ${args.join(' ')}` : undefined,
          )

          debugLog.clear(screens[0])
          if (started.ok) for (const session of started.sessions) await session.stop()
          expect(env.liveBackends()).toEqual([])
        },
      ),
      params(10),
    )
    await settingsService.resetSettings()
  },
  timeout(20_000),
)

it('reports a backend that dies at once, and records the wallpaper as broken', async () => {
  const { wallpaperEngineRenderer } = await app.load('renderer')
  const { compatibilityService } = await app.load('compatibility')

  const started = await wallpaperEngineRenderer.start({
    screens: [env.screen('DP-1')],
    item: { kind: 'wallpaper-engine', wallpaperId: 'steam:exit-early' },
    onExit: () => {
      throw new Error('onExit is never called for a start that failed')
    },
  })

  expect(started).toEqual({ ok: false, reason: 'exited-early' })
  expect(env.liveBackends()).toEqual([])
  const map = await waitFor(
    () => compatibilityService.getCompatibilityMap(),
    (statuses) => statuses['steam:exit-early'] !== undefined,
  )
  expect(map['steam:exit-early']).toBe('broken')
})

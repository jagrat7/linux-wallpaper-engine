import fc from 'fast-check'
import { afterAll, beforeAll, expect, it } from 'vite-plus/test'
import { DEFAULT_SETTINGS, type AppSettings } from '@wallpaperx/contracts/app'
import type { ApplyWallpaperOptions, WallpaperOverrides } from '@wallpaperx/contracts/wallpaper'
import { bootApp, type TestApp } from '../helpers/app'
import { params, timeout, wallpaperOverrides } from '../helpers/arbitraries'
import { engineFlags } from '../helpers/engine-flags'
import { waitFor } from '../helpers/fake-commands'
import { createTestEnv } from '../helpers/test-env'

// The command lines the app builds for linux-wallpaperengine, read from the
// fake backend's argv: the Wallpaper Engine renderer with generated options and
// saved overrides, and the settings service's flags for every global setting.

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

const options = fc.record(
  {
    silent: fc.boolean(),
    volume: fc.integer({ min: 0, max: 100 }),
    noAutomute: fc.boolean(),
    noAudioProcessing: fc.boolean(),
    fps: fc.integer({ min: 0, max: 240 }),
    disableMouse: fc.boolean(),
    disableParallax: fc.boolean(),
    disableParticles: fc.boolean(),
    noFullscreenPause: fc.boolean(),
    scaling: fc.constantFrom('default', 'fill', 'fit', 'stretch'),
    windowed: fc.oneof(
      fc.constant('emit-flag' as const),
      fc.record({
        x: fc.nat(4000),
        y: fc.nat(4000),
        width: fc.integer({ min: 1, max: 4000 }),
        height: fc.integer({ min: 1, max: 4000 }),
      }),
    ),
  },
  { requiredKeys: [] },
)

/** The command line the renderer's documented rules give: placement, wallpaper, then how it plays, overrides first. */
const expectedArgs = (
  screens: string[],
  opts: Omit<ApplyWallpaperOptions, 'backgroundId'>,
  overrides: WallpaperOverrides,
  assetsDir: string,
) => {
  const placement = opts.windowed
    ? opts.windowed === 'emit-flag'
      ? []
      : [
          '--window',
          `${opts.windowed.x}x${opts.windowed.y}x${opts.windowed.width}x${opts.windowed.height}`,
        ]
    : screens
        .filter((screen) => screen !== 'default')
        .flatMap((screen) => ['--screen-root', screen])
  const volume = overrides.volume ?? opts.volume
  const noAudioProcessing =
    overrides.audioProcessing === undefined ? opts.noAudioProcessing : !overrides.audioProcessing
  const scaling = overrides.scaling ?? opts.scaling
  return [
    ...placement,
    '--bg',
    FOLDER,
    ...(opts.silent ? ['--silent'] : volume === undefined ? [] : ['--volume', String(volume)]),
    ...(opts.noAutomute ? ['--noautomute'] : []),
    ...(noAudioProcessing ? ['--no-audio-processing'] : []),
    ...(opts.fps ? ['--fps', String(opts.fps)] : []),
    ...((overrides.disableMouse ?? opts.disableMouse) ? ['--disable-mouse'] : []),
    ...((overrides.disableParallax ?? opts.disableParallax) ? ['--disable-parallax'] : []),
    ...((overrides.disableParticles ?? opts.disableParticles) ? ['--disable-particles'] : []),
    ...(opts.noFullscreenPause ? ['--no-fullscreen-pause'] : []),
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
  'starts the backend with the command line its options and saved overrides give',
  async () => {
    const { wallpaperEngineRenderer, debugLog } = await app.load('renderer')
    const { settingsService } = await app.load('settings')

    await fc.assert(
      fc.asyncProperty(
        fc.subarray(SCREENS, { minLength: 1 }),
        options,
        fc.option(wallpaperOverrides, { nil: undefined }),
        fc.option(fc.constant('/opt/we-assets'), { nil: null }),
        fc.boolean(),
        async (screens, opts, overrides, assetsDir, debugMode) => {
          await app.sql('DELETE FROM wallpaper_overrides')
          if (overrides) {
            await app.sql(
              'INSERT INTO wallpaper_overrides (wallpaper_id, overrides, updated_at) VALUES (?, ?, 0)',
              [KEY, JSON.stringify(overrides)],
            )
          }
          settingsService.setSetting('assetsDir', assetsDir)
          settingsService.setSetting('debugMode', debugMode)

          const started = await wallpaperEngineRenderer.start({
            screens,
            item: {
              kind: 'wallpaper-engine',
              wallpaperId: KEY,
              options: { ...opts, backgroundId: FOLDER },
            },
            onExit: () => {},
          })
          expect(started.ok).toBe(true)

          const args = expectedArgs(
            screens,
            opts,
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
    settingsService.setSetting('assetsDir', null)
    settingsService.setSetting('debugMode', false)
  },
  timeout(20_000),
)

it('reports a backend that dies at once, and records the wallpaper as broken', async () => {
  const { wallpaperEngineRenderer } = await app.load('renderer')
  const { compatibilityService } = await app.load('compatibility')

  const started = await wallpaperEngineRenderer.start({
    screens: [env.screen('DP-1')],
    item: {
      kind: 'wallpaper-engine',
      wallpaperId: 'steam:exit-early',
      options: { backgroundId: env.steam.folderOf({ id: 'exit-early' }) },
    },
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

const settings: fc.Arbitrary<AppSettings> = fc
  .record(
    {
      fps: fc.oneof(fc.constant(60), fc.integer({ min: 0, max: 240 })),
      pauseOnFullscreen: fc.boolean(),
      silent: fc.boolean(),
      volume: fc.oneof(fc.constant(100), fc.integer({ min: 0, max: 100 })),
      noAutomute: fc.boolean(),
      audioProcessing: fc.boolean(),
      defaultScaling: fc.constantFrom('default', 'fill', 'fit', 'stretch'),
      disableMouse: fc.boolean(),
      disableParallax: fc.boolean(),
      disableParticles: fc.boolean(),
      assetsDir: fc.option(fc.constantFrom('/opt/assets', '/mnt/ü ber/assets'), { nil: null }),
    },
    { requiredKeys: [] },
  )
  .map((changed) => ({ ...DEFAULT_SETTINGS, ...changed }) as AppSettings)

it('turns every global setting into the documented backend flags', async () => {
  const { settingsService } = await app.load('settings')
  fc.assert(
    fc.property(settings, (value) => {
      expect(settingsService.settingsToArgs(value)).toEqual(engineFlags({}, value))
    }),
    params(200),
  )
})

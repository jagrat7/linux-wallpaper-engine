import fc from 'fast-check'
import { afterAll, beforeAll, expect, it } from 'vite-plus/test'
import { DEFAULT_SETTINGS, type AppSettings } from '@wallpaperx/contracts/app'
import { bootApp, type TestApp } from '#test/helpers/app'
import { params } from '#test/helpers/arbitraries'
import { engineFlags } from '#test/helpers/engine-flags'
import { createTestEnv } from '#test/helpers/test-env'
import { SettingsService } from './settings'

// The host program flags the settings service builds from the global settings.

const env = createTestEnv()
let app: TestApp

beforeAll(async () => {
  app = await bootApp(env)
})
afterAll(async () => {
  await app.quit()
  env.dispose()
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
  .map((changed): AppSettings => ({ ...DEFAULT_SETTINGS, ...changed }))

it('turns every global setting into the documented host program flags', () => {
  const settingsService = app.service(SettingsService)
  fc.assert(
    fc.property(settings, (value) => {
      expect(settingsService.settingsToArgs(value)).toEqual(engineFlags({}, value))
    }),
    params(200),
  )
})

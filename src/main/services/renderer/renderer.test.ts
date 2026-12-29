import * as fs from 'node:fs'
import * as path from 'node:path'
import fc from 'fast-check'
import { Effect } from 'effect'
import { afterAll, beforeAll, expect, it } from 'vite-plus/test'
import { DEFAULT_SETTINGS, type AppSettings } from '@wallpaperx/contracts/app'
import type { RenderSession, StartError } from '@wallpaperx/contracts/renderer'
import type { ScreenItem, WallpaperOverrides } from '@wallpaperx/contracts/wallpaper'
import { bootApp, type TestApp } from '#test/helpers/app'
import { params, timeout, wallpaperOverrides } from '#test/helpers/arbitraries'
import { processAlive, waitFor } from '#test/helpers/fake-commands'
import { createTestEnv } from '#test/helpers/test-env'
import { CompatibilityService } from '../compatibility'
import { SettingsService } from '../settings'
import { SupervisorService } from '../supervisor/supervisor'
import { RendererService } from './renderer'

// The command lines the renderer builds for Lovely on X11 and in window mode, read from the fake backend's argv, for generated settings and saved overrides,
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

/** A start, run: its sessions, or why it failed and the message, if it has one. */
const startResult = (start: Effect.Effect<RenderSession[], StartError>) =>
  app.run(
    start.pipe(
      Effect.map((sessions) => ({ ok: true as const, sessions })),
      Effect.catch(({ reason, message }) =>
        Effect.succeed({ ok: false as const, reason, ...(message && { message }) }),
      ),
    ),
  )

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
    const rendererService = app.service(RendererService)
    const { debugLog } = rendererService
    const settingsService = app.service(SettingsService)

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
          const settings = await app.run(
            settingsService.saveSettings({
              ...DEFAULT_SETTINGS,
              ...changed,
              assetsDir,
              debugMode,
            }),
          )

          const started = await startResult(
            rendererService.start({
              screens,
              item: { kind: 'wallpaper-engine', wallpaperId: KEY },
              onExit: () => {},
            }),
          )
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
            debugMode ? `lovely ${args.join(' ')}` : undefined,
          )

          debugLog.clear(screens[0])
          if (started.ok) for (const session of started.sessions) await app.run(session.stop)
          expect(env.liveBackends()).toEqual([])
        },
      ),
      params(10),
    )
    await app.run(settingsService.resetSettings)
  },
  timeout(20_000),
)

it('reports a backend that dies at once, and records the wallpaper as broken', async () => {
  const rendererService = app.service(RendererService)
  const compatibilityService = app.service(CompatibilityService)

  const started = await startResult(
    rendererService.start({
      screens: [env.screen('DP-1')],
      item: { kind: 'wallpaper-engine', wallpaperId: 'steam:exit-early' },
      onExit: () => {
        throw new Error('onExit is never called for a start that failed')
      },
    }),
  )

  expect(started).toEqual({ ok: false, reason: 'exited-early' })
  expect(env.liveBackends()).toEqual([])
  const map = await waitFor(
    () => app.run(compatibilityService.getCompatibilityMap),
    (statuses) => statuses['steam:exit-early'] !== undefined,
  )
  expect(map['steam:exit-early']).toBe('broken')
})

// ── Images, and an engine that does not run ────────────────────────────────

const SCREEN = env.screen('DP-1')
const PICTURE = path.join(env.home, 'a b+(1).gif')
const IMAGE: ScreenItem = { kind: 'image', wallpaperId: `local:${PICTURE}` }
const addPicture = async () => {
  fs.writeFileSync(PICTURE, 'not really a picture')
  await app.sql(
    `INSERT OR IGNORE INTO wallpapers (id, provider, provider_item_id, kind, title, path, on_disk)
     VALUES (?, 'local', ?, 'image', 'Sea', ?, 1)`,
    [IMAGE.wallpaperId, PICTURE, PICTURE],
  )
}

it.each([SCREEN, 'default'])(
  'shows an image on %s with the engine, and never checks its compatibility',
  async (screen) => {
    await addPicture()
    const started = await startResult(
      app.service(RendererService).start({ screens: [screen], item: IMAGE, onExit: () => {} }),
    )
    expect(started.ok).toBe(true)
    const [{ args }] = await waitFor(env.liveBackends, (live) => live.length === 1)
    expect(args[args.indexOf('--bg') + 1]).toBe(PICTURE)
    expect(args.includes('--screen-root')).toBe(screen === SCREEN)
    if (started.ok) for (const session of started.sessions) await app.run(session.stop)
    const map = await app.run(app.service(CompatibilityService).getCompatibilityMap)
    expect(map[IMAGE.wallpaperId]).toBeUndefined()
  },
)

it('clears the swaybg an earlier version left showing an image, and no other', async () => {
  await addPicture()
  const swaybg = (screen: string, file: string) =>
    env.spawn(`swaybg --output ${screen} --image ${file} --mode fill`)
  const ours = swaybg(SCREEN, PICTURE)
  const others = [
    // The desktop's own background, a screen of a longer name, and one image on every screen
    swaybg(SCREEN, path.join(env.home, 'own-background.png')),
    swaybg(`${SCREEN}0`, PICTURE),
    env.spawn(`swaybg --image ${PICTURE} --mode fill`),
  ]
  await app.run(app.service(RendererService).clear({ screens: [SCREEN], item: IMAGE }))
  expect(processAlive(ours)).toBe(false)
  expect(others.map(processAlive)).toEqual([true, true, true])
})

it.each([
  ['is missing', undefined, 'spawn lovely ENOENT'],
  ['lacks a library', 'libbz2.so.1.0: not found', 'libbz2.so.1.0: not found'],
])(
  'keeps the saved screen when the engine %s, and marks no wallpaper broken',
  async (_, says, reason) => {
    const supervisor = app.service(SupervisorService)
    const show = supervisor.dispatch({
      kind: 'show',
      placements: [{ screens: [SCREEN], item: { kind: 'wallpaper-engine', wallpaperId: KEY } }],
    })
    await app.run(show)
    const engine = path.join(env.bin.binDir, 'lovely')
    fs.renameSync(engine, `${engine}.away`)
    if (says) {
      fs.writeFileSync(engine, `#!/usr/bin/env bash\necho '${says}' >&2\nexit 127\n`, {
        mode: 0o755,
      })
    }
    try {
      for (const { pid } of env.liveBackends()) process.kill(pid, 'SIGKILL')
      await waitFor(env.liveBackends, (live) => live.length === 0)
      await app.quit()
      app = await bootApp(env)
      await app.sql(
        `INSERT OR REPLACE INTO screen_state (screen, wallpaper_id, options, paused, updated_at)
       VALUES (?, ?, '{}', 0, 0)`,
        [SCREEN, KEY],
      )
      const restored = await app.run(app.service(SupervisorService).dispatch({ kind: 'restart' }))
      expect(restored).toMatchObject({
        shown: [],
        failed: [{ reason: 'engine-unavailable', message: `Lovely could not start: ${reason}` }],
      })
      expect(await app.sql('SELECT screen, wallpaper_id FROM screen_state')).toEqual([
        { screen: SCREEN, wallpaper_id: KEY },
      ])
      expect(await app.run(app.service(RendererService).probe(FOLDER))).toBeUndefined()
      expect((await app.run(app.service(CompatibilityService).getCompatibilityMap))[KEY]).not.toBe(
        'broken',
      )
    } finally {
      fs.renameSync(`${engine}.away`, engine)
      await app.quit()
      app = await bootApp(env)
    }
  },
)

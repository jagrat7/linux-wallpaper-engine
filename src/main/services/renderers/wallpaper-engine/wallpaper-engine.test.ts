import * as fs from 'node:fs'
import * as path from 'node:path'
import fc from 'fast-check'
import { Effect } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'
import { DEFAULT_SETTINGS, type AppSettings } from '@wallpaperx/contracts/app'
import { WALLPAPER_ENGINE_HOST_PROGRAM } from '@wallpaperx/contracts/provider'
import type { RenderSession, StartError } from '@wallpaperx/contracts/renderer'
import {
  HOST_PROGRAM_NOT_INSTALLED_ERROR_MESSAGE,
  type WallpaperOverrides,
} from '@wallpaperx/contracts/wallpaper'
import { bootApp, type TestApp } from '#test/helpers/app'
import { params, timeout, wallpaperOverrides } from '#test/helpers/arbitraries'
import { HOST_PROGRAM_HELP, waitFor } from '#test/helpers/fake-commands'
import { createTestEnv } from '#test/helpers/test-env'
import { WallpaperRpcs } from '../../../../shared/rpc/wallpaper'
import { inProcessCaller } from '#test/helpers/rpc'
import { WallpaperHandlers } from '../../../rpc/routes/wallpaper'
import { CompatibilityService } from '../../compatibility'
import { SettingsService } from '../../settings'
import { SupervisorService } from '../../supervisor/supervisor'
import { RendererService } from '../renderer'

// The command lines the Wallpaper Engine renderer builds for linux-wallpaperengine,
// read from the fake host program's argv, for generated settings and saved overrides,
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

const hostProgramSettings = fc.record(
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
  'starts the host program with the command line the settings and saved overrides give',
  async () => {
    const rendererService = app.service(RendererService)
    const wallpaperEngineRenderer = rendererService.renderers['linux-wallpaperengine']
    const { debugLog } = rendererService
    const settingsService = app.service(SettingsService)

    await fc.assert(
      fc.asyncProperty(
        fc.subarray(SCREENS, { minLength: 1 }),
        hostProgramSettings,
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
            wallpaperEngineRenderer.start({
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
          const live = await waitFor(
            env.liveHostPrograms,
            (hostPrograms) => hostPrograms.length > 0,
          )
          expect(live.map((hostProgram) => hostProgram.args)).toEqual([args])
          expect(debugLog.read(screens[0])?.command).toBe(
            debugMode ? `linux-wallpaperengine ${args.join(' ')}` : undefined,
          )

          debugLog.clear(screens[0])
          if (started.ok) for (const session of started.sessions) await app.run(session.stop)
          expect(env.liveHostPrograms()).toEqual([])
        },
      ),
      params(10),
    )
    await app.run(settingsService.resetSettings)
  },
  timeout(20_000),
)

it('reports a host program that dies at once, and records the wallpaper as broken', async () => {
  const wallpaperEngineRenderer = app.service(RendererService).renderers['linux-wallpaperengine']
  const compatibilityService = app.service(CompatibilityService)

  const started = await startResult(
    wallpaperEngineRenderer.start({
      screens: [env.screen('DP-1')],
      item: { kind: 'wallpaper-engine', wallpaperId: 'steam:exit-early' },
      onExit: () => {
        throw new Error('onExit is never called for a start that failed')
      },
    }),
  )

  expect(started).toEqual({ ok: false, reason: 'exited-early' })
  expect(env.liveHostPrograms()).toEqual([])
  const map = await waitFor(
    () => app.run(compatibilityService.getCompatibilityMap),
    (statuses) => statuses['steam:exit-early'] !== undefined,
  )
  expect(map['steam:exit-early']).toBe('broken')
})

// ── A version the app cannot drive ─────────────────────────────────────────
// The renderer refuses a build whose help lacks a flag it passes, and the supervisor
// keeps the screen for when it is updated

const SCREEN = env.screen('DP-1')
const HOST_PROGRAM_FILE = path.join(env.bin.binDir, 'linux-wallpaperengine')
// The fake host program as the test machine writes it, with the real help
const CURRENT = fs.readFileSync(HOST_PROGRAM_FILE, 'utf8')
const FLAGS = WALLPAPER_ENGINE_HOST_PROGRAM.requires?.flags ?? []

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The fake host program of an older build, whose help leaves out `missing`. */
const olderBuild = (missing: readonly string[]) =>
  CURRENT.replace(
    HOST_PROGRAM_HELP.engine,
    missing.reduce(
      (help, flag) =>
        help.replaceAll(
          new RegExp(`(?<=^|[\\s,\\[(|])${escape(flag)}(?=[\\s,=<\\[\\])|]|$)`, 'gm'),
          '',
        ),
      HOST_PROGRAM_HELP.engine,
    ),
  )
// A new file, as a package manager writes it, so the app reads its help again
const writeHostProgram = (text: string) => {
  fs.rmSync(HOST_PROGRAM_FILE, { force: true })
  fs.writeFileSync(HOST_PROGRAM_FILE, text, { mode: 0o755 })
}

// The route the Apply button calls, which answers the dialog that offers an install
const setWallpaper = (payload: { backgroundId: string; screen?: string }) =>
  inProcessCaller(WallpaperRpcs, WallpaperHandlers, app.runtime)('wallpaper.setWallpaper', payload)

const savedScreens = () =>
  app.sql<{ screen: string; wallpaper_id: string }>(
    'SELECT screen, wallpaper_id FROM screen_state ORDER BY screen',
  )
const hostProgramsOn = (screen: string) =>
  env.liveHostPrograms().filter(({ args }) => args[args.indexOf('--screen-root') + 1] === screen)

describe('a version of linux-wallpaperengine the app cannot drive (JAG-269)', () => {
  it(
    'is refused at start with the flags it lacks, and the screen comes back once it is updated',
    async () => {
      const supervisorService = app.service(SupervisorService)
      const show = () =>
        app.run(
          supervisorService.dispatch({
            kind: 'show',
            placements: [
              { screens: [SCREEN], item: { kind: 'wallpaper-engine', wallpaperId: KEY } },
            ],
          }),
        )

      await fc.assert(
        fc.asyncProperty(fc.subarray([...FLAGS]), async (missing) => {
          await app.run(supervisorService.dispatch({ kind: 'stop' }))
          writeHostProgram(CURRENT)
          expect(await show()).toEqual({ shown: [SCREEN], failed: [], pauseFailed: [] })
          const before = await waitFor(
            () => hostProgramsOn(SCREEN),
            (live) => live.length === 1,
          )

          writeHostProgram(olderBuild(missing))
          const restarted = await app.run(supervisorService.dispatch({ kind: 'restart' }))

          if (missing.length === 0) {
            expect(restarted).toEqual({ shown: [SCREEN], failed: [], pauseFailed: [] })
          } else {
            const message = `This version of linux-wallpaperengine cannot be used: \`linux-wallpaperengine\` has no ${missing.join(', ')}. linux-wallpaperengine ${WALLPAPER_ENGINE_HOST_PROGRAM.requires?.since} or later from jagrat7/wallpaperengine is needed.`
            expect(restarted).toEqual({
              shown: [],
              failed: [{ screens: [SCREEN], reason: 'unusable-host-program', message }],
              pauseFailed: [],
            })
            // Apply says why, and is not taken for a missing host program, so no install dialog opens
            expect(await setWallpaper({ backgroundId: FOLDER, screen: SCREEN })).toEqual({
              success: false,
              error: message,
            })
            // The old build never runs a wallpaper, and the screen stays saved for later
            expect(hostProgramsOn(SCREEN).filter(({ pid }) => pid !== before[0].pid)).toEqual([])
            expect(await savedScreens()).toEqual([{ screen: SCREEN, wallpaper_id: KEY }])

            writeHostProgram(CURRENT)
            expect(await app.run(supervisorService.dispatch({ kind: 'restart' }))).toEqual({
              shown: [SCREEN],
              failed: [],
              pauseFailed: [],
            })
          }
          const after = await waitFor(
            () => hostProgramsOn(SCREEN),
            (live) => live.length === 1,
          )
          expect(after[0].args.slice(0, 4)).toEqual(['--screen-root', SCREEN, '--bg', FOLDER])
        }),
        params(10),
      )
      await app.run(supervisorService.dispatch({ kind: 'stop' }))
    },
    timeout(30_000),
  )

  it('is told apart from a missing one, which keeps the install dialog message', async () => {
    const supervisorService = app.service(SupervisorService)
    await app.run(supervisorService.dispatch({ kind: 'stop' }))
    fs.rmSync(HOST_PROGRAM_FILE)
    // A relaunch, so the app looks PATH up again
    await app.quit()
    app = await bootApp(env)
    try {
      const supervisor = app.service(SupervisorService)
      expect(
        await app.run(
          supervisor.dispatch({
            kind: 'show',
            placements: [
              { screens: [SCREEN], item: { kind: 'wallpaper-engine', wallpaperId: KEY } },
            ],
          }),
        ),
      ).toEqual({
        shown: [],
        failed: [
          {
            screens: [SCREEN],
            reason: 'missing-host-program',
            message: HOST_PROGRAM_NOT_INSTALLED_ERROR_MESSAGE,
          },
        ],
        pauseFailed: [],
      })
      // Apply flags it, so the renderer opens the install dialog
      expect(await setWallpaper({ backgroundId: FOLDER, screen: SCREEN })).toEqual({
        success: false,
        error: HOST_PROGRAM_NOT_INSTALLED_ERROR_MESSAGE,
        missingHostProgram: true,
      })
      expect(env.liveHostPrograms()).toEqual([])
    } finally {
      writeHostProgram(CURRENT)
    }
  })
})

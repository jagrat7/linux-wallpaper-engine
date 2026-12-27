import * as fs from 'node:fs'
import * as path from 'node:path'
import { Effect, Result } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'
import { bootApp, type TestApp } from '#test/helpers/app'
import { createTestEnv, type TestEnv } from '#test/helpers/test-env'
import { SettingsService } from '../../settings'
import { RendererService } from '../renderer'

// The Wallpaper Engine renderer with the real linux-wallpaperengine, on a virtual
// display with software OpenGL. The release workflow runs these through
// `bun run test:host-program` (.github/workflows/host-program-test.yml); without
// LWE_REAL_HOST_PROGRAM, the path of the real program, they are skipped.

const REAL = process.env.LWE_REAL_HOST_PROGRAM
/** A screen of the virtual display, as `xrandr` names it, for `--screen-root`. */
const SCREEN = process.env.LWE_REAL_SCREEN
const VIDEO = path.join(import.meta.dirname, 'fixtures/video-wallpaper')
const PLAYS = '700000001'
const BROKEN = '700000002'

const settle = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

describe.skipIf(REAL === undefined)('the real linux-wallpaperengine', () => {
  let env: TestEnv
  let app: TestApp
  let folder: (id: string) => string

  beforeAll(async () => {
    env = createTestEnv({
      realHostProgram: REAL,
      wallpapers: [{ id: PLAYS }, { id: BROKEN, project: 'corrupt' }],
    })
    folder = (id) => env.steam.folderOf({ id })
    fs.cpSync(VIDEO, folder(PLAYS), { recursive: true })
    app = await bootApp(env)
    await app.seedLibrary([
      { id: `steam:${PLAYS}`, path: folder(PLAYS) },
      { id: `steam:${BROKEN}`, path: folder(BROKEN) },
    ])
  })
  afterAll(async () => {
    await app.quit()
    env.dispose()
  })

  const start = async (screens: string[], windowed?: { width: number; height: number }) => {
    const wallpaperEngineRenderer = app.service(RendererService).renderers['linux-wallpaperengine']
    await app.run(
      app.service(SettingsService).saveSettings({
        silent: true,
        windowGeometry: windowed ? `${windowed.width}x${windowed.height}` : null,
      }),
    )
    return app.run(
      Effect.result(
        wallpaperEngineRenderer.start({
          screens,
          item: { kind: 'wallpaper-engine', wallpaperId: `steam:${PLAYS}` },
          onExit: () => {},
        }),
      ),
    )
  }

  /** Plays the video wallpaper, then pauses, resumes and stops it, checking the process each time. */
  const playPauseResumeStop = async (started: Awaited<ReturnType<typeof start>>) => {
    expect(started).toMatchObject({ _tag: 'Success' })
    if (Result.isFailure(started)) return
    const [session] = started.success
    const cannot = Effect.succeed(false)

    // Still playing a moment later: it loaded the wallpaper and opened its window
    await settle(2000)
    expect(env.liveHostPrograms()).toMatchObject([{ stopped: false }])

    expect(await app.run(session.pause ?? cannot)).toBe(true)
    expect(env.liveHostPrograms()).toMatchObject([{ stopped: true }])
    expect(await app.run(session.resume ?? cannot)).toBe(true)
    expect(env.liveHostPrograms()).toMatchObject([{ stopped: false }])

    await app.run(session.stop)
    expect(env.liveHostPrograms()).toEqual([])
  }

  it('plays a video wallpaper in a window, and pauses, resumes and stops it', async () => {
    await playPauseResumeStop(await start(['default'], { width: 320, height: 180 }))
  }, 20_000)

  it.skipIf(SCREEN === undefined)(
    'plays a video wallpaper on a screen of the display, and pauses, resumes and stops it',
    async () => {
      await playPauseResumeStop(await start([SCREEN ?? '']))
    },
    20_000,
  )

  it('probes a wallpaper that plays as running, and one it cannot load as dead', async () => {
    // The renderer service's probe is the Wallpaper Engine renderer's
    const renderer = app.service(RendererService)
    const [plays, broken] = await Promise.all([
      app.run(renderer.probe(folder(PLAYS))),
      app.run(renderer.probe(folder(BROKEN))),
    ])
    // On failure, show what the host program wrote, as the scan report would
    expect(plays, plays?.stderr).toMatchObject({ exitedEarly: false })
    expect(broken, broken?.stderr).toMatchObject({ exitedEarly: true })
    expect(env.liveHostPrograms()).toEqual([])
  }, 20_000)
})

import * as fs from 'node:fs'
import * as path from 'node:path'
import fc from 'fast-check'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vite-plus/test'
import type { ScreenItem } from '@wallpaperx/contracts/wallpaper'
import { bootApp, type TestApp } from '#test/helpers/app'
import { params, timeout } from '#test/helpers/arbitraries'
import { liveDaemons, processAlive, waitFor } from '#test/helpers/fake-commands'
import { createTestEnv } from '#test/helpers/test-env'
import { ProviderService } from '../providers/provider'
import { SettingsService } from '../settings'
import { SupervisorService } from '../supervisor/supervisor'
import { appNamespace, daemonSocket } from './engine.utils'

// Wallpapers on a Wayland session: one daemon draws every screen,
// told over its socket. The daemon is the fake one, which keeps what each screen shows.

const GOOD = ['302000001', '302000002', '302000003']
const BROKEN = '302000008'
const CRASHING = '302000009'
const ALL = [...GOOD, BROKEN, CRASHING]
const env = createTestEnv({ wallpapers: ALL.map((id) => ({ id })), wayland: true })
const SCREENS = [env.screen('DP-1'), env.screen('DP-2'), env.screen('HDMI-A-1')]
const folderOf = (id: string) => env.steam.folderOf({ id })
const item = (id: string): ScreenItem => ({ kind: 'wallpaper-engine', wallpaperId: `steam:${id}` })

let app: TestApp
const show = (screens: string[], id: string) =>
  app.run(
    app
      .service(SupervisorService)
      .dispatch({ kind: 'show', placements: [{ screens, item: item(id), paused: false }] }),
  )
const dispatch = (kind: 'stop' | 'pause' | 'resume', screens?: string[]) =>
  app.run(app.service(SupervisorService).dispatch({ kind, screens }))
const screensNow = () => [...app.service(SupervisorService).screens().keys()].toSorted()

const daemon = () => {
  const live = liveDaemons(env.bin)
  expect(live).toHaveLength(1)
  expect(env.liveBackends()).toHaveLength(1)
  return live[0]
}
/** The wallpaper folder on each screen of the one daemon. */
const shown = () =>
  Object.fromEntries(
    Object.entries(daemon().screens).map(([screen, { path: folder }]) => [screen, folder]),
  )
const commandsSince = (count: number) =>
  daemon()
    .commands.slice(count)
    .map(({ cmd }) => cmd)

beforeAll(async () => {
  fs.writeFileSync(path.join(folderOf(BROKEN), 'backend-exits'), '')
  fs.writeFileSync(path.join(folderOf(CRASHING), 'backend-crashes'), '')
  app = await bootApp(env)
  await app.seedLibrary(ALL.map((id) => ({ id: `steam:${id}`, path: folderOf(id) })))
})
beforeEach(async () => {
  await dispatch('stop')
  await app.run(app.service(SettingsService).resetSettings)
  for (const id of ALL) {
    await app.run(app.service(ProviderService).saveOverrides(`steam:${id}`, {}))
  }
})
afterAll(async () => {
  await app.quit()
  env.dispose()
})

it(
  'draws every screen with one daemon, in step with what was asked, whatever the order',
  async () => {
    const step = fc.oneof(
      fc.record({
        kind: fc.constant('show' as const),
        screens: fc.subarray(SCREENS, { minLength: 1 }),
        id: fc.constantFrom(...GOOD, BROKEN),
      }),
      fc.record({
        kind: fc.constantFrom('stop' as const, 'pause' as const, 'resume' as const),
        screens: fc.subarray(SCREENS, { minLength: 1 }),
      }),
    )
    await fc.assert(
      fc.asyncProperty(fc.array(step, { minLength: 1, maxLength: 12 }), async (steps) => {
        await dispatch('stop')
        const model = new Map<string, { path: string; paused: boolean }>()
        for (const next of steps) {
          if (next.kind === 'show') {
            const result = await show(next.screens, next.id)
            if (next.id === BROKEN) {
              // Nothing changes on a screen that plays something
              expect(result.failed).toHaveLength(1)
              for (const screen of next.screens) if (model.has(screen)) model.get(screen)
            } else {
              expect(result.shown).toEqual(next.screens)
              for (const screen of next.screens) {
                model.set(screen, { path: folderOf(next.id), paused: false })
              }
            }
          } else {
            await dispatch(next.kind, next.screens)
            for (const screen of next.screens) {
              const entry = model.get(screen)
              if (next.kind === 'stop') model.delete(screen)
              else if (entry) entry.paused = next.kind === 'pause'
            }
          }
          expect(screensNow()).toEqual([...model.keys()].toSorted())
          if (model.size === 0) continue
          const drawn = Object.fromEntries(
            Object.entries(daemon().screens).map(([screen, { path: folder, paused }]) => [
              screen,
              { path: folder, paused },
            ]),
          )
          expect(drawn).toEqual(Object.fromEntries(model))
        }
        if (model.size === 0) {
          await waitFor(env.liveBackends, (live) => live.length === 0)
        }
      }),
      params(10),
    )
  },
  timeout(60_000),
)

it('answers for a screen it did not draw yet only once a picture covers it', async () => {
  const [one] = SCREENS
  await show([one], GOOD[0])
  expect(commandsSince(0)).toEqual(['show', 'status', 'status'])
  const before = daemon().commands.length
  await show([one], GOOD[1])
  expect(commandsSince(before)).toEqual(['show'])
})

describe('settings', () => {
  it('changes volume and the like while the wallpaper plays on, and loads it again only for the rest', async () => {
    const [one, two] = SCREENS
    await show([one], GOOD[0])
    await show([two], GOOD[1])
    const { pid } = daemon()
    const settings = app.service(SettingsService)
    const restart = () => app.run(app.service(SupervisorService).dispatch({ kind: 'restart' }))

    let before = daemon().commands.length
    await app.run(settings.saveSettings({ volume: 40, disableMouse: true, fps: 24 }))
    await restart()
    expect(commandsSince(before).toSorted()).toEqual(
      ['set-fps', 'set-mouse', 'set-mouse', 'set-volume', 'set-volume'].toSorted(),
    )
    expect(daemon().screens[one]).toMatchObject({ volume: 40, mouse: false })
    expect(daemon().global).toMatchObject({ 'set-fps': { fps: 24 } })

    before = daemon().commands.length
    await app.run(settings.saveSettings({ defaultScaling: 'fit' }))
    await restart()
    expect(commandsSince(before)).toEqual(['show', 'show'])
    expect(daemon().screens[two]).toMatchObject({ scaling: 'fit', path: folderOf(GOOD[1]) })
    expect(daemon().pid).toBe(pid)
  })

  it('keeps a paused screen paused when its settings change', async () => {
    const [one] = SCREENS
    await show([one], GOOD[0])
    await dispatch('pause', [one])
    await app.run(app.service(SettingsService).saveSettings({ defaultScaling: 'stretch' }))
    await app.run(app.service(SupervisorService).dispatch({ kind: 'restart' }))
    expect(daemon().screens[one]).toMatchObject({ scaling: 'stretch', paused: true })
  })
})

describe('a wallpaper that fails', () => {
  it('leaves the old one playing and says why', async () => {
    const [one] = SCREENS
    await show([one], GOOD[0])
    const result = await show([one], BROKEN)
    expect(result.shown).toEqual([])
    expect(result.failed[0]?.message).toBe('show failed: cannot load scene')
    expect(shown()).toEqual({ [one]: folderOf(GOOD[0]) })
    expect(app.service(SupervisorService).screens().get(one)).toMatchObject({
      item: item(GOOD[0]),
      live: true,
    })
  })

  it('brings every screen back when it crashes the daemon, however often', async () => {
    const [one, two] = SCREENS
    await show([one], GOOD[0])
    await show([two], GOOD[1])
    await dispatch('pause', [two])
    for (let times = 0; times < 2; times++) {
      expect((await show([one], CRASHING)).shown).toEqual([])
      const wanted = { [one]: folderOf(GOOD[0]), [two]: folderOf(GOOD[1]) }
      await waitFor(
        () => liveDaemons(env.bin),
        (live) => live.length === 1 && live[0].screens[two]?.paused === true,
      )
      expect(shown()).toEqual(wanted)
      expect(screensNow()).toEqual([one, two].toSorted())
    }
  })
})

it('stops the daemon a crashed run of an earlier release left, under its former name', async () => {
  const old = env.spawn(`linux-wallpaperengine --daemon --socket ${daemonSocket()} --fps 60`)
  await show([SCREENS[0]], GOOD[0])
  expect(processAlive(old)).toBe(false)
  expect(shown()).toEqual({ [SCREENS[0]]: folderOf(GOOD[0]) })
})

it('draws images with the same daemon, over a wallpaper and beside one', async () => {
  const picture = path.join(env.home, 'moving.gif')
  fs.writeFileSync(picture, 'not really a picture')
  await app.sql(
    `INSERT INTO wallpapers (id, provider, provider_item_id, kind, title, path, on_disk)
     VALUES (?, 'local', ?, 'image', 'Moving', ?, 1)`,
    [`local:${picture}`, picture, picture],
  )
  const [one, two] = SCREENS
  await show([one, two], GOOD[0])
  const { pid } = daemon()
  await app.run(
    app.service(SupervisorService).dispatch({
      kind: 'show',
      placements: [{ screens: [one], item: { kind: 'image', wallpaperId: `local:${picture}` } }],
    }),
  )
  expect(daemon().pid).toBe(pid)
  expect(shown()).toEqual({ [one]: picture, [two]: folderOf(GOOD[0]) })
  await dispatch('pause', [one])
  expect(daemon().screens[one]).toMatchObject({ paused: true, scaling: 'fill' })
})

it('stops the awww daemon an earlier version left, and not the user’s own', async () => {
  const ours = env.spawn(`awww-daemon --namespace ${appNamespace()} --no-cache`)
  const users = env.spawn('awww-daemon --no-cache')
  await show([SCREENS[0]], GOOD[0])
  expect(processAlive(ours)).toBe(false)
  expect(processAlive(users)).toBe(true)
})

it('says what the engine said when it cannot start, and keeps the screens for later', async () => {
  const [one] = SCREENS
  const engine = path.join(env.bin.binDir, 'lovely')
  const works = fs.readFileSync(engine, 'utf8')
  fs.writeFileSync(engine, '#!/usr/bin/env bash\necho "GLIBC_2.39 not found" >&2\nexit 1\n')
  try {
    const { failed } = await show([one], GOOD[0])
    expect(failed).toEqual([
      {
        screens: [one],
        reason: 'engine-unavailable',
        message: 'Lovely could not start: GLIBC_2.39 not found',
      },
    ])
    fs.rmSync(engine)
    expect((await show([one], GOOD[0])).failed[0]).toMatchObject({ reason: 'engine-unavailable' })
  } finally {
    fs.writeFileSync(engine, works, { mode: 0o755 })
  }
  expect((await show([one], GOOD[0])).shown).toEqual([one])
})

it('still brings the others back when a wallpaper crashes the daemon as it is put back', async () => {
  const [one, two] = SCREENS
  await show([one], GOOD[0])
  await show([two], GOOD[1])
  const crashes = path.join(folderOf(GOOD[0]), 'backend-crashes')
  fs.writeFileSync(crashes, '')
  try {
    await show([one], CRASHING)
    await waitFor(
      () => liveDaemons(env.bin),
      (live) => live.length === 1 && two in live[0].screens,
    )
    expect(shown()).toEqual({ [two]: folderOf(GOOD[1]) })
    expect(screensNow()).toEqual([two])
  } finally {
    fs.rmSync(crashes)
  }
})

it('starts a daemon that dies once more, then gives up on its screens', async () => {
  const [one, two] = SCREENS
  await show([one, two], GOOD[0])
  const first = daemon().pid
  // It dies with a command unread, which resets the connection
  process.kill(first, 'SIGSTOP')
  const paused = dispatch('pause', [one])
  await new Promise((resolve) => setTimeout(resolve, 100))
  process.kill(first, 'SIGKILL')
  await paused
  await waitFor(
    () => liveDaemons(env.bin),
    (live) => live.length === 1 && Object.keys(live[0].screens).length === 2,
  )
  expect(daemon().pid).not.toBe(first)
  process.kill(daemon().pid, 'SIGKILL')
  await waitFor(screensNow, (screens) => screens.length === 0)
  expect(env.liveBackends()).toEqual([])
})

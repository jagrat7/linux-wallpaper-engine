import { execFileSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vite-plus/test'
import { DEFAULT_SETTINGS } from '../../../../shared/contracts/app'
import type { ApplyWallpaperOptions, ScreenItem } from '../../../../shared/contracts/wallpaper'

// The renderer runs a fake linux-wallpaperengine put first on PATH: a bash
// script that keeps its arguments in its command line, so it is found by the
// same patterns as the real backend. Screens are FAKE-*, and every wallpaper
// path holds MARKER, so nothing here can touch a real backend on this machine.

const MARKER = 'lwe-renderer-test'

const FAKE_BACKEND = `#!/usr/bin/env bash
case " $* " in *exit-early*) echo "cannot load scene" >&2; exit 1;; esac
case " $* " in *late-error*) (sleep 0.2; echo "cannot load scene" >&2) & echo "loading" >&2; exit 1;; esac
echo "started $*" >&2
exec -a "linux-wallpaperengine $*" sleep 600
`

const { settings, savedOverrides, monitorProcess } = vi.hoisted(() => ({
  monitorProcess: vi.fn(),
  settings: { debugMode: false, windowMode: false, assetsDir: null as string | null },
  // The overrides the wallpaper service holds, by wallpaper id
  savedOverrides: new Map<string, object>(),
}))

vi.mock('../../settings', () => ({
  settingsService: {
    getSetting: (key: 'debugMode' | 'assetsDir') => settings[key],
    loadSettings: async () => ({ ...DEFAULT_SETTINGS, windowMode: settings.windowMode }),
    settingsToArgs: () => ['--fps', '30'],
  },
}))
vi.mock('../../wallpaper/wallpaper', () => ({
  wallpaperService: {
    overrides: async ({ wallpaperId }: { wallpaperId: string }) =>
      savedOverrides.get(wallpaperId) ?? {},
  },
}))
vi.mock('../../compatibility', () => ({ compatibilityService: { monitorProcess } }))
// The real playlist service and runner, reading a playlist that always exists,
// whose one installed wallpaper the database names
vi.mock('../../database/database', () => ({
  databaseService: { run: async () => [{ id: 'steam:first', path: `/${MARKER}/playlist-first` }] },
}))
vi.mock('../../playlists/playlist', async () => {
  const actual = await vi.importActual<typeof import('../../playlists/playlist')>(
    '../../playlists/playlist',
  )
  const playlistService: typeof actual.playlistService = Object.assign(
    Object.create(actual.playlistService),
    {
      // Named as its id, so the backend's --playlist shows which one it is
      getPlaylist: async (ref: { id: string }) => ({
        id: ref.id,
        name: ref.id,
        items: ['steam:1'],
        settings: { overrides: {} },
      }),
      stampLastApplied: async () => undefined,
      resolveWallpaperEngineAssetsDir: async () => undefined,
    },
  )
  return { playlistService }
})

const binDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lwe-fake-backend-'))
const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lwe-no-backend-'))
const originalPath = process.env.PATH
// The runner writes a playlist into Steam's config under HOME: a temporary one, never the user's
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lwe-renderer-home-'))
const originalHome = process.env.HOME

beforeAll(() => {
  process.env.HOME = home
  fs.writeFileSync(path.join(binDir, 'linux-wallpaperengine'), FAKE_BACKEND, { mode: 0o755 })
})

afterAll(() => {
  fs.rmSync(binDir, { recursive: true, force: true })
  fs.rmSync(home, { recursive: true, force: true })
  process.env.HOME = originalHome
  fs.rmSync(emptyDir, { recursive: true, force: true })
})

beforeEach(() => {
  process.env.PATH = `${binDir}:${originalPath}`
  settings.debugMode = false
  settings.windowMode = false
})

afterEach(() => {
  process.env.PATH = originalPath
  try {
    // Only the fake backend, by its executable, never another process naming the marker
    execFileSync('pkill', ['-9', '-f', `^(bash [^ ]+/)?linux-wallpaperengine .*${MARKER}`])
  } catch {
    /* nothing left running */
  }
})

// A fresh renderer and its module state, since shutdown is one-way
const loadRenderer = async () => {
  vi.resetModules()
  const module = await import('../renderer')
  return { renderer: module.wallpaperEngineRenderer, debugLog: module.debugLog }
}

const wallpaper = (name = 'a', options: Partial<ApplyWallpaperOptions> = {}): ScreenItem => ({
  kind: 'wallpaper-engine',
  wallpaperId: `steam:${name.split('/').pop()}`,
  options: { backgroundId: `/${MARKER}/${name}`, ...options },
})

const pidsMatching = (pattern: string): number[] => {
  try {
    return execFileSync('pgrep', ['-f', pattern], { encoding: 'utf8' })
      .split('\n')
      .filter(Boolean)
      .map(Number)
  } catch {
    return []
  }
}

const pidOn = (screen: string): number => {
  const [pid] = pidsMatching(`linux-wallpaperengine.*--screen-root ${screen}( |$)`)
  expect(pid).toBeDefined()
  return pid
}

const commandLine = (pid: number) =>
  fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').replaceAll('\0', ' ').trim()

// R, S, T (stopped) ... from /proc/<pid>/stat; the state follows the ")" closing the name
const processState = (pid: number) => {
  const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8')
  return stat.slice(stat.lastIndexOf(')') + 2)[0]
}

const isGone = (pid: number) => {
  try {
    return processState(pid) === 'Z'
  } catch {
    return true
  }
}

// Wait for a process outside the renderer's control to die
const untilGone = async (pid: number) => {
  for (let i = 0; i < 50 && !isGone(pid); i++) await sleep(20)
  return isGone(pid)
}

const startOne = async () => {
  const { renderer } = await loadRenderer()
  const onExit = vi.fn()
  const result = await renderer.start({ screens: ['FAKE-1'], item: wallpaper(), onExit })
  if (!result.ok) throw new Error(`start failed: ${result.reason}`)
  return { renderer, onExit, session: result.sessions[0], pid: pidOn('FAKE-1') }
}

// A backend started by a run that then crashed: the new renderer has no handle for it
const leaveBehind = async (screens: string[], item: ScreenItem) => {
  const { renderer: crashed } = await loadRenderer()
  const result = await crashed.start({ screens, item, onExit: vi.fn() })
  expect(result.ok).toBe(true)
  return (await loadRenderer()).renderer
}

describe('wallpaperEngineRenderer.start', () => {
  it('starts one backend for every screen and hands back one session', async () => {
    const { renderer } = await loadRenderer()
    const onExit = vi.fn()

    const result = await renderer.start({
      screens: ['FAKE-1', 'FAKE-2'],
      item: wallpaper('a', { fps: 30 }),
      onExit,
    })

    expect(result).toMatchObject({ ok: true, sessions: [{ screens: ['FAKE-1', 'FAKE-2'] }] })
    const pid = pidOn('FAKE-1')
    expect(pidOn('FAKE-2')).toBe(pid)
    expect(commandLine(pid)).toBe(
      `linux-wallpaperengine --screen-root FAKE-1 --screen-root FAKE-2 --bg /${MARKER}/a --fps 30 600`,
    )
    expect(onExit).not.toHaveBeenCalled()
    renderer.shutdown()
  })

  it('watches a playlist backend as the wallpaper the runner starts it on', async () => {
    const { renderer } = await loadRenderer()
    // The screen still names the lead it had before the playlist was edited
    const item: ScreenItem = { ...wallpaper('stale'), playlistId: `${MARKER}-mix` }

    const result = await renderer.start({ screens: ['FAKE-1'], item, onExit: vi.fn() })

    expect(result.ok).toBe(true)
    expect(monitorProcess).toHaveBeenCalledWith(expect.anything(), 'steam:first')
    renderer.shutdown()
  })

  it('passes the overrides the wallpaper service holds for the wallpaper the screen names', async () => {
    const { renderer } = await loadRenderer()
    savedOverrides.set('steam:123', { disableParallax: true, volume: 20 })
    // By the screen's id, not its folder, which names no Steam wallpaper here
    const item: ScreenItem = { ...wallpaper('elsewhere'), wallpaperId: 'steam:123' }

    const result = await renderer.start({ screens: ['FAKE-1'], item, onExit: vi.fn() })

    expect(result.ok).toBe(true)
    const args = commandLine(pidOn('FAKE-1'))
    expect(args).toContain('--disable-parallax')
    expect(args).toContain('--volume 20')
    expect(monitorProcess).toHaveBeenCalledWith(expect.anything(), 'steam:123')
    savedOverrides.clear()
    renderer.shutdown()
  })

  it('draws the window-mode screen in a window, with no --screen-root', async () => {
    const { renderer } = await loadRenderer()
    const item = wallpaper('win', { windowed: { x: 0, y: 0, width: 800, height: 600 } })

    const result = await renderer.start({ screens: ['default'], item, onExit: vi.fn() })

    expect(result.ok).toBe(true)
    const [pid] = pidsMatching(`${MARKER}/win`)
    expect(commandLine(pid)).toBe(
      `linux-wallpaperengine --window 0x0x800x600 --bg /${MARKER}/win 600`,
    )
    renderer.shutdown()
  })

  it('reports a missing backend before starting anything', async () => {
    const { renderer } = await loadRenderer()
    process.env.PATH = emptyDir
    const onExit = vi.fn()

    const result = await renderer.start({ screens: ['FAKE-1'], item: wallpaper(), onExit })

    expect(result).toMatchObject({ ok: false, reason: 'missing-backend' })
    expect(onExit).not.toHaveBeenCalled()
  })

  it('reports a wallpaper whose backend dies at once, and never calls onExit for it', async () => {
    const { renderer } = await loadRenderer()
    const onExit = vi.fn()

    const result = await renderer.start({
      screens: ['FAKE-1'],
      item: wallpaper('exit-early'),
      onExit,
    })
    await sleep(100)

    expect(result).toEqual({ ok: false, reason: 'exited-early' })
    expect(onExit).not.toHaveBeenCalled()
  })

  it('does not check a playlist for an early exit, and reports its death through onExit', async () => {
    const { renderer } = await loadRenderer()
    const onExit = vi.fn()

    const result = await renderer.start({
      screens: ['FAKE-1'],
      item: { ...wallpaper(), playlistId: `${MARKER}-exit-early` },
      onExit,
    })
    await vi.waitFor(() => expect(onExit).toHaveBeenCalledWith(['FAKE-1']))

    expect(result.ok).toBe(true)
  })

  it('starts a playlist with the command line the playlist runner builds', async () => {
    const { renderer } = await loadRenderer()

    const result = await renderer.start({
      screens: ['FAKE-1'],
      item: { ...wallpaper(), playlistId: `${MARKER}-mix` },
      onExit: vi.fn(),
    })

    expect(result.ok).toBe(true)
    const pid = pidOn('FAKE-1')
    await vi.waitFor(() =>
      expect(commandLine(pid)).toBe(
        `linux-wallpaperengine --screen-root FAKE-1 --playlist ${MARKER}-mix --fps 30 600`,
      ),
    )
    renderer.shutdown()
  })

  it('calls onExit with its screens when a backend dies by itself', async () => {
    const { renderer } = await loadRenderer()
    const onExit = vi.fn()
    await renderer.start({ screens: ['FAKE-1', 'FAKE-2'], item: wallpaper(), onExit })

    process.kill(pidOn('FAKE-1'), 'SIGKILL')

    await vi.waitFor(() => expect(onExit).toHaveBeenCalledWith(['FAKE-1', 'FAKE-2']))
    expect(onExit).toHaveBeenCalledOnce()
  })

  it('writes the command and output to the debug log in debug mode', async () => {
    const { renderer, debugLog } = await loadRenderer()
    settings.debugMode = true

    await renderer.start({ screens: ['FAKE-1'], item: wallpaper(), onExit: vi.fn() })

    await vi.waitFor(() =>
      expect(debugLog.read('FAKE-1')).toEqual({
        command: `linux-wallpaperengine --screen-root FAKE-1 --bg /${MARKER}/a`,
        logs: [`[stderr] started --screen-root FAKE-1 --bg /${MARKER}/a`],
      }),
    )
    debugLog.clear('FAKE-1')
    expect(debugLog.read('FAKE-1')).toBeUndefined()
    renderer.shutdown()
  })

  it('refuses a playlist on real screens while window mode draws it in one window', async () => {
    const { renderer } = await loadRenderer()
    settings.windowMode = true
    const item: ScreenItem = { ...wallpaper(), playlistId: `${MARKER}-mix` }

    const onScreens = await renderer.start({ screens: ['FAKE-1'], item, onExit: vi.fn() })
    const inWindow = await renderer.start({ screens: ['default'], item, onExit: vi.fn() })

    expect(onScreens).toMatchObject({ ok: false, reason: 'failed' })
    expect(inWindow).toMatchObject({ ok: true, sessions: [{ screens: ['default'] }] })
    expect(pidsMatching(`linux-wallpaperengine --playlist ${MARKER}-mix`)).toHaveLength(1)
    renderer.shutdown()
  })

  it.each([
    ['wallpaper', wallpaper()],
    ['playlist', { ...wallpaper(), playlistId: `${MARKER}-mix` }],
  ])('leaves nothing running when the app quits while a %s starts', async (_kind, item) => {
    const { renderer } = await loadRenderer()

    const starting = renderer.start({ screens: ['FAKE-4'], item, onExit: vi.fn() })
    renderer.shutdown()

    await expect(starting).resolves.toMatchObject({ ok: false, reason: 'failed' })
    await sleep(200)
    expect(pidsMatching('linux-wallpaperengine.*--screen-root FAKE-4')).toEqual([])
  })
})

describe('a render session', () => {
  it('freezes and resumes its backend', async () => {
    const { renderer, session, pid } = await startOne()

    await expect(session.pause?.()).resolves.toBe(true)
    await vi.waitFor(() => expect(processState(pid)).toBe('T'))

    await expect(session.resume?.()).resolves.toBe(true)
    await vi.waitFor(() => expect(processState(pid)).not.toBe('T'))
    renderer.shutdown()
  })

  it('stops its backend, even a frozen one, without calling onExit', async () => {
    const { onExit, session, pid } = await startOne()
    await session.pause?.()

    await session.stop()

    expect(isGone(pid)).toBe(true)
    await sleep(50)
    expect(onExit).not.toHaveBeenCalled()
  })

  it('cannot pause once its backend is gone', async () => {
    const { session } = await startOne()
    await session.stop()

    await expect(session.pause?.()).resolves.toBe(false)
    await expect(session.resume?.()).resolves.toBe(false)
  })
})

describe('wallpaperEngineRenderer.clear', () => {
  it("kills a crashed run's backend on the given screens and leaves other screens alone", async () => {
    const item = wallpaper()
    await (
      await loadRenderer()
    ).renderer.start({
      screens: ['FAKE-2'],
      item,
      onExit: vi.fn(),
    })
    const renderer = await leaveBehind(['FAKE-1'], item)
    const [left, other] = [pidOn('FAKE-1'), pidOn('FAKE-2')]

    await renderer.clear({ screens: ['FAKE-1'], item })

    expect(await untilGone(left)).toBe(true)
    expect(isGone(other)).toBe(false)
  })

  it("finds a crashed run's window by the wallpaper it showed", async () => {
    const item = wallpaper('win', { windowed: { x: 0, y: 0, width: 800, height: 600 } })
    const renderer = await leaveBehind(['default'], item)
    const [pid] = pidsMatching(`${MARKER}/win`)

    await renderer.clear({ screens: ['default'], item })

    expect(await untilGone(pid)).toBe(true)
  })

  it("finds a crashed run's playlist by its name", async () => {
    const item: ScreenItem = { ...wallpaper(), playlistId: `${MARKER}-mix` }
    const renderer = await leaveBehind(['FAKE-1'], item)
    const pid = pidOn('FAKE-1')

    await renderer.clear({ screens: ['FAKE-1'], item })

    expect(await untilGone(pid)).toBe(true)
  })

  it('does nothing when no backend is running there', async () => {
    const { renderer } = await loadRenderer()

    await expect(
      renderer.clear({ screens: ['FAKE-9'], item: wallpaper() }),
    ).resolves.toBeUndefined()
  })
})

describe('wallpaperEngineRenderer.shutdown', () => {
  it('kills every backend before it returns, never calls onExit, and refuses new starts', async () => {
    const { renderer } = await loadRenderer()
    const onExit = vi.fn()
    await renderer.start({ screens: ['FAKE-1'], item: wallpaper('a'), onExit })
    await renderer.start({ screens: ['FAKE-2'], item: wallpaper('b'), onExit })
    const pids = [pidOn('FAKE-1'), pidOn('FAKE-2')]

    renderer.shutdown()

    for (const pid of pids) expect(await untilGone(pid)).toBe(true)
    expect(onExit).not.toHaveBeenCalled()
    await expect(
      renderer.start({ screens: ['FAKE-3'], item: wallpaper(), onExit }),
    ).resolves.toMatchObject({ ok: false, reason: 'failed' })
    expect(pidsMatching('linux-wallpaperengine.*--screen-root FAKE-3')).toEqual([])
  })
})

describe('wallpaperEngineRenderer.probe', () => {
  it('waits for everything a dying backend wrote, even what arrives after it exits', async () => {
    const { renderer } = await loadRenderer()

    await expect(renderer.probe(`/${MARKER}/late-error`)).resolves.toEqual({
      stderr: 'loading\ncannot load scene\n',
      exitedEarly: true,
    })
  })

  it("hands back a wallpaper's errors when its backend dies", async () => {
    const { renderer } = await loadRenderer()

    await expect(renderer.probe(`/${MARKER}/exit-early`)).resolves.toEqual({
      stderr: 'cannot load scene\n',
      exitedEarly: true,
    })
  })

  it('resolves nothing when the app quits mid-probe, so nothing is marked broken', async () => {
    const { renderer } = await loadRenderer()

    const probing = renderer.probe(`/${MARKER}/a`)
    await vi.waitFor(() =>
      expect(
        pidsMatching(`linux-wallpaperengine.*--window 0x0x1x1 --silent /${MARKER}/a`),
      ).toHaveLength(1),
    )
    renderer.shutdown()

    await expect(probing).resolves.toBeUndefined()
  })
})

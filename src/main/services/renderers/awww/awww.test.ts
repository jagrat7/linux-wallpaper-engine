import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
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
import { DEFAULT_SETTINGS } from '@wallpaperx/contracts/app'
import type { ScreenItem } from '@wallpaperx/contracts/wallpaper'
import { AWWW_RELEASE_GRACE_MS } from './awww.utils'

// The renderer runs a fake awww and awww-daemon put first on PATH. The daemon
// is a bash script that keeps its arguments in its command line, so it is found
// by the same pattern as the real one; the client writes each call to a log and
// answers `query` only while the fake daemon runs. With FAKE_AWWW_0_12_1 set its
// `img` refuses --no-cache with awww 0.12.1's real message. Each call records the
// AWWW_*, INVERT_Y and NOTIFY_SOCKET it was given, and a help run is logged apart.
// The backend service is a stand-in: awww is installed when the fake is on PATH,
// with the `accepts` and `unusable` a test sets. Screens are FAKE-*, and every image path holds MARKER, so
// nothing here can touch a real daemon or the desktop.

const MARKER = 'awww-renderer-test'
const NAMESPACE_PATTERN = '^awww-daemon --namespace wallpaperx '

const FAKE_DAEMON = `#!/usr/bin/env bash
echo "daemon $*" >> "$FAKE_AWWW_LOG"
echo "$XDG_CACHE_HOME" > "$FAKE_AWWW_LOG.cache-home"
env | grep -E '^(AWWW_|INVERT_Y=|NOTIFY_SOCKET=)' >> "$FAKE_AWWW_LOG.env"
if [ -n "$FAKE_AWWW_NO_LAYER_SHELL" ]; then
  echo "your compositor does not support the layer shell protocol" >&2
  exit 1
fi
exec -a "awww-daemon $*" sleep 600
`

const FAKE_CLIENT = `#!/usr/bin/env bash
case " $* " in *" --help "*) echo "$*" >> "$FAKE_AWWW_LOG.help"; exit 0;; esac
echo "$*" >> "$FAKE_AWWW_LOG"
echo "$XDG_CACHE_HOME" > "$FAKE_AWWW_LOG.cache-home"
env | grep -E '^(AWWW_|INVERT_Y=|NOTIFY_SOCKET=)' >> "$FAKE_AWWW_LOG.env"
case "$1" in
  query) pgrep -f "${NAMESPACE_PATTERN}" > /dev/null || { echo "Socket file not found" >&2; exit 1; } ;;
  img)
    case " $* " in *broken*) echo "failed to decode image" >&2; exit 1;; esac
    case " $* " in *" --no-cache "*) [ -n "$FAKE_AWWW_0_12_1" ] && { echo "error: unexpected argument '--no-cache' found" >&2; exit 2; } ;; esac
    ;;
esac
exit 0
`

const { settings, savedOverrides, awwwState } = vi.hoisted(() => ({
  settings: { debugMode: false, defaultScaling: 'default' },
  savedOverrides: new Map<string, object>(),
  // What the backend service read from `awww img --help`, beyond whether awww is on PATH
  awwwState: { accepts: ['--no-cache'] as string[], unusable: undefined as string | undefined },
}))

vi.mock('../../settings', () => ({
  settingsService: {
    getSetting: (key: 'debugMode') => settings[key],
    loadSettings: async () => ({ ...DEFAULT_SETTINGS, ...settings }),
  },
}))
// The library holds image `local:<name>` at `/MARKER/<name>.png`, which is there
vi.mock('../../providers/provider', () => ({
  findWallpapers: async (ids: string[]) =>
    ids.map((id) => ({ id, folder: `/${MARKER}/${id.slice('local:'.length)}.png` })),
  folderExists: async () => true,
  readLibrary: async () => [],
  readOverrides: async (wallpaperId: string) => savedOverrides.get(wallpaperId) ?? {},
}))
vi.mock('../../backends/backend', () => ({
  backendService: {
    query: async () => {
      const { hostCommandExists } = await import('../../../utils/host')
      const installed = await hostCommandExists('awww')
      const state = installed
        ? {
            installed,
            accepts: awwwState.accepts,
            ...(awwwState.unusable && { unusable: awwwState.unusable }),
          }
        : { installed }
      return new Map([['awww', state]])
    },
  },
}))

const binDir = fs.mkdtempSync(path.join(os.tmpdir(), 'awww-fake-bin-'))
const daemonOnlyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'awww-daemon-only-'))
const clientOnlyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'awww-client-only-'))
const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'awww-none-'))
const logFile = path.join(binDir, 'calls.log')
const cacheHome = fs.mkdtempSync(path.join(os.tmpdir(), 'awww-cache-home-'))
const originalPath = process.env.PATH
const originalCacheHome = process.env.XDG_CACHE_HOME
// Another screen's `linux-wallpaperengine`, which nothing here may touch
let neighbour: ChildProcess | null = null

beforeAll(() => {
  fs.writeFileSync(path.join(binDir, 'awww-daemon'), FAKE_DAEMON, { mode: 0o755 })
  fs.writeFileSync(path.join(binDir, 'awww'), FAKE_CLIENT, { mode: 0o755 })
  fs.writeFileSync(path.join(daemonOnlyDir, 'awww-daemon'), FAKE_DAEMON, { mode: 0o755 })
  fs.writeFileSync(path.join(clientOnlyDir, 'awww'), FAKE_CLIENT, { mode: 0o755 })
})

afterAll(() => {
  for (const dir of [binDir, daemonOnlyDir, clientOnlyDir, emptyDir, cacheHome]) {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

beforeEach(() => {
  process.env.PATH = `${binDir}:${originalPath}`
  process.env.FAKE_AWWW_LOG = logFile
  process.env.XDG_CACHE_HOME = cacheHome
  delete process.env.FAKE_AWWW_NO_LAYER_SHELL
  delete process.env.FAKE_AWWW_0_12_1
  awwwState.accepts = ['--no-cache']
  awwwState.unusable = undefined
  fs.writeFileSync(`${logFile}.help`, '')
  for (const name of ['AWWW_TRANSITION_STEP', 'INVERT_Y', 'NOTIFY_SOCKET']) delete process.env[name]
  fs.writeFileSync(`${logFile}.env`, '')
  fs.writeFileSync(logFile, '')
  settings.debugMode = false
  settings.defaultScaling = 'default'
  savedOverrides.clear()
})

afterEach(() => {
  process.env.PATH = originalPath
  if (originalCacheHome === undefined) delete process.env.XDG_CACHE_HOME
  else process.env.XDG_CACHE_HOME = originalCacheHome
  neighbour?.kill('SIGKILL')
  neighbour = null
  try {
    execFileSync('pkill', ['-9', '-f', NAMESPACE_PATTERN])
  } catch {
    /* nothing left running */
  }
})

// The client calls and daemon starts, in order
const calls = (): string[] => fs.readFileSync(logFile, 'utf8').trim().split('\n').filter(Boolean)
const draws = () => calls().filter((line) => line.startsWith('img '))
const clears = () => calls().filter((line) => line.startsWith('clear '))
const daemonStarts = () => calls().filter((line) => line.startsWith('daemon '))

// The fake daemons running, by pid
const daemons = (): string[] => {
  try {
    return execFileSync('pgrep', ['-f', NAMESPACE_PATTERN]).toString().trim().split('\n')
  } catch {
    return []
  }
}

// Past the grace a released screen gets before it is cleared, and the daemon stopped
const afterRelease = () => sleep(AWWW_RELEASE_GRACE_MS + 300)

// A fresh renderer and its module state, since shutdown is one-way
const loadRenderer = async () => {
  vi.resetModules()
  return (await import('./awww')).awwwRenderer
}

const image = (name = 'a'): ScreenItem => ({ kind: 'image', wallpaperId: `local:${name}` })
const file = (name = 'a') => `/${MARKER}/${name}.png`
const img = (screen: string, name = 'a', resize = 'crop', noCache = true) =>
  `img --namespace wallpaperx --outputs ${screen}${noCache ? ' --no-cache' : ''} --resize ${resize} --transition-type fade ${file(name)}`
// The XDG_CACHE_HOME the last awww call ran with
const lastCacheHome = () => fs.readFileSync(`${logFile}.cache-home`, 'utf8').trim()
const noExit = () => {}

describe('awwwRenderer', () => {
  it('starts one daemon in its own namespace with no cache, and draws each screen on its own', async () => {
    const renderer = await loadRenderer()

    const result = await renderer.start({
      screens: ['FAKE-1', 'FAKE-2'],
      item: image(),
      onExit: noExit,
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.sessions.map((session) => session.screens)).toEqual([['FAKE-1'], ['FAKE-2']])
    expect(daemonStarts()).toEqual(['daemon --namespace wallpaperx --no-cache'])
    expect(draws()).toEqual([img('FAKE-1'), img('FAKE-2')])
    expect(daemons()).toHaveLength(1)
    renderer.shutdown()
  })

  it('leaves out --no-cache for awww 0.12.1, whose help the backend service read without it', async () => {
    process.env.FAKE_AWWW_0_12_1 = '1'
    awwwState.accepts = []
    const renderer = await loadRenderer()

    const result = await renderer.start({ screens: ['FAKE-1'], item: image(), onExit: noExit })

    expect(result.ok).toBe(true)
    expect(daemonStarts()).toEqual(['daemon --namespace wallpaperx --no-cache'])
    expect(draws()).toEqual([img('FAKE-1', 'a', 'crop', false)])
    renderer.shutdown()
  })

  it('reads what awww takes from the backend service, and never runs its help itself', async () => {
    const renderer = await loadRenderer()

    await renderer.start({ screens: ['FAKE-1'], item: image('a'), onExit: noExit })
    await renderer.start({ screens: ['FAKE-2'], item: image('b'), onExit: noExit })

    expect(draws()).toEqual([img('FAKE-1', 'a'), img('FAKE-2', 'b')])
    expect(fs.readFileSync(`${logFile}.help`, 'utf8')).toBe('')
    renderer.shutdown()
  })

  it('refuses an awww the backend service found unusable, before starting the daemon', async () => {
    awwwState.unusable =
      'This version of awww cannot be used: `awww img` has no --resize. awww 0.12.0 or later is needed.'
    const renderer = await loadRenderer()

    const result = await renderer.start({ screens: ['FAKE-1'], item: image(), onExit: noExit })

    expect(result).toEqual({ ok: false, reason: 'unusable-backend', message: awwwState.unusable })
    expect(daemonStarts()).toEqual([])
    expect(draws()).toEqual([])
    renderer.shutdown()
  })

  it("gives awww none of the user's transition variables or the app's systemd socket", async () => {
    process.env.AWWW_TRANSITION_STEP = 'not-a-number'
    process.env.INVERT_Y = 'true'
    process.env.NOTIFY_SOCKET = '/run/user/1000/systemd/notify'
    const renderer = await loadRenderer()

    const result = await renderer.start({ screens: ['FAKE-1'], item: image(), onExit: noExit })

    expect(result.ok).toBe(true)
    expect(draws()).toEqual([img('FAKE-1')])
    expect(fs.readFileSync(`${logFile}.env`, 'utf8')).toBe('')
    renderer.shutdown()
  })

  it("keeps awww's cache in the app's own folder, emptied before the daemon starts", async () => {
    const appCache = path.join(cacheHome, 'linux-wallpaper-engine', 'awww', '0.12.1')
    fs.mkdirSync(appCache, { recursive: true })
    fs.writeFileSync(path.join(appCache, 'FAKE-2'), 'stale entry from an earlier run')
    const renderer = await loadRenderer()

    await renderer.start({ screens: ['FAKE-1'], item: image(), onExit: noExit })

    expect(fs.existsSync(path.join(cacheHome, 'linux-wallpaper-engine', 'awww'))).toBe(false)
    expect(lastCacheHome()).toBe(path.join(cacheHome, 'linux-wallpaper-engine'))
    renderer.shutdown()
  })

  it('reuses the running daemon for the next start', async () => {
    const renderer = await loadRenderer()
    await renderer.start({ screens: ['FAKE-1'], item: image('a'), onExit: noExit })
    await renderer.start({ screens: ['FAKE-2'], item: image('b'), onExit: noExit })

    expect(daemonStarts()).toHaveLength(1)
    expect(draws()).toEqual([img('FAKE-1', 'a'), img('FAKE-2', 'b')])
    renderer.shutdown()
  })

  it("maps the scaling to awww's resize: the wallpaper's override over the setting", async () => {
    const renderer = await loadRenderer()
    settings.defaultScaling = 'fit'
    await renderer.start({ screens: ['FAKE-1'], item: image('a'), onExit: noExit })
    savedOverrides.set('local:b', { scaling: 'stretch' })
    await renderer.start({ screens: ['FAKE-2'], item: image('b'), onExit: noExit })
    settings.defaultScaling = 'fill'
    await renderer.start({ screens: ['FAKE-3'], item: image('c'), onExit: noExit })

    expect(draws()).toEqual([
      img('FAKE-1', 'a', 'fit'),
      img('FAKE-2', 'b', 'stretch'),
      img('FAKE-3', 'c', 'crop'),
    ])
    renderer.shutdown()
  })

  it('answers missing-backend when awww or its daemon is not on PATH', async () => {
    const renderer = await loadRenderer()
    process.env.PATH = emptyDir
    const none = await renderer.start({ screens: ['FAKE-1'], item: image(), onExit: noExit })
    process.env.PATH = daemonOnlyDir
    const noClient = await renderer.start({ screens: ['FAKE-1'], item: image(), onExit: noExit })
    process.env.PATH = clientOnlyDir
    const noDaemon = await renderer.start({ screens: ['FAKE-1'], item: image(), onExit: noExit })

    for (const result of [none, noClient, noDaemon]) {
      expect(result).toEqual({
        ok: false,
        reason: 'missing-backend',
        message: 'awww is not installed or is not available on PATH',
      })
    }
    expect(daemons()).toEqual([])
    renderer.shutdown()
  })

  it('answers exited-early with what the daemon said when it cannot start, as without a layer shell', async () => {
    const renderer = await loadRenderer()
    process.env.FAKE_AWWW_NO_LAYER_SHELL = '1'

    const result = await renderer.start({ screens: ['FAKE-1'], item: image(), onExit: noExit })

    expect(result).toEqual({
      ok: false,
      reason: 'exited-early',
      message:
        'awww-daemon exited as it started: your compositor does not support the layer shell protocol',
    })
    expect(draws()).toEqual([])
    renderer.shutdown()
  })

  it('fails a start the client refuses, and stops the daemon it started for it', async () => {
    const renderer = await loadRenderer()

    const result = await renderer.start({
      screens: ['FAKE-1'],
      item: image('broken'),
      onExit: noExit,
    })

    expect(result).toEqual({ ok: false, reason: 'failed', message: 'failed to decode image' })
    await afterRelease()
    expect(daemons()).toEqual([])
    renderer.shutdown()
  })

  it('refuses window mode, and pauses and resumes as a no-op', async () => {
    const renderer = await loadRenderer()
    expect(await renderer.start({ screens: ['default'], item: image(), onExit: noExit })).toEqual({
      ok: false,
      reason: 'failed',
      message: 'Still images cannot be shown in window mode',
    })

    const result = await renderer.start({ screens: ['FAKE-1'], item: image(), onExit: noExit })
    if (!result.ok) throw new Error('start failed')
    const [session] = result.sessions
    expect(await session.pause?.()).toBe(true)
    expect(await session.resume?.()).toBe(true)
    expect(calls().filter((line) => /pause|resume/.test(line))).toEqual([])
    renderer.shutdown()
  })

  describe('the daemon lifecycle', () => {
    it('clears a stopped screen to transparent and keeps the daemon for the others', async () => {
      const renderer = await loadRenderer()
      const result = await renderer.start({
        screens: ['FAKE-1', 'FAKE-2'],
        item: image(),
        onExit: noExit,
      })
      if (!result.ok) throw new Error('start failed')
      const pid = daemons()

      await result.sessions[0].stop()
      expect(clears()).toEqual([])
      await afterRelease()

      expect(clears()).toEqual(['clear --namespace wallpaperx --outputs FAKE-1 00000000'])
      expect(daemons()).toEqual(pid)
      renderer.shutdown()
    })

    it('stops the daemon a moment after the last screen goes', async () => {
      const renderer = await loadRenderer()
      const result = await renderer.start({ screens: ['FAKE-1'], item: image(), onExit: noExit })
      if (!result.ok) throw new Error('start failed')

      await result.sessions[0].stop()
      expect(daemons()).toHaveLength(1)
      await afterRelease()

      expect(daemons()).toEqual([])
      expect(clears()).toEqual([])
      renderer.shutdown()
    })

    it('keeps the daemon and draws over the old image when a new one follows at once, for the fade', async () => {
      const renderer = await loadRenderer()
      const first = await renderer.start({ screens: ['FAKE-1'], item: image('a'), onExit: noExit })
      if (!first.ok) throw new Error('start failed')
      const pid = daemons()

      await first.sessions[0].stop()
      const next = await renderer.start({ screens: ['FAKE-1'], item: image('b'), onExit: noExit })
      await afterRelease()

      expect(next.ok).toBe(true)
      expect(draws()).toEqual([img('FAKE-1', 'a'), img('FAKE-1', 'b')])
      expect(clears()).toEqual([])
      expect(daemonStarts()).toHaveLength(1)
      expect(daemons()).toEqual(pid)
      renderer.shutdown()
    })

    it('starts a new daemon after the last one was stopped', async () => {
      const renderer = await loadRenderer()
      const first = await renderer.start({ screens: ['FAKE-1'], item: image(), onExit: noExit })
      if (!first.ok) throw new Error('start failed')
      await first.sessions[0].stop()
      await afterRelease()

      expect(
        (await renderer.start({ screens: ['FAKE-1'], item: image(), onExit: noExit })).ok,
      ).toBe(true)
      expect(daemonStarts()).toHaveLength(2)
      expect(daemons()).toHaveLength(1)
      renderer.shutdown()
    })

    it('tells each start once about the screens it drew when the daemon dies by itself', async () => {
      const renderer = await loadRenderer()
      const firstExit = vi.fn()
      const secondExit = vi.fn()
      await renderer.start({ screens: ['FAKE-1', 'FAKE-2'], item: image('a'), onExit: firstExit })
      const second = await renderer.start({
        screens: ['FAKE-3', 'FAKE-4'],
        item: image('b'),
        onExit: secondExit,
      })
      if (!second.ok) throw new Error('start failed')
      await second.sessions[1].stop()

      execFileSync('pkill', ['-9', '-f', NAMESPACE_PATTERN])

      await vi.waitFor(() => expect(firstExit).toHaveBeenCalled())
      await vi.waitFor(() => expect(secondExit).toHaveBeenCalled())
      expect(firstExit).toHaveBeenCalledExactlyOnceWith(['FAKE-1', 'FAKE-2'])
      expect(secondExit).toHaveBeenCalledExactlyOnceWith(['FAKE-3'])
      renderer.shutdown()
    })

    it('stops the daemon on quit, refuses new starts, and reports no exit for it', async () => {
      const renderer = await loadRenderer()
      const onExit = vi.fn()
      await renderer.start({ screens: ['FAKE-1'], item: image(), onExit })

      renderer.shutdown()

      await vi.waitFor(() => expect(daemons()).toEqual([]))
      expect(await renderer.start({ screens: ['FAKE-1'], item: image(), onExit })).toEqual({
        ok: false,
        reason: 'failed',
        message: 'The app is quitting',
      })
      await sleep(100)
      expect(onExit).not.toHaveBeenCalled()
    })

    it('replaces a daemon a crashed run left in its namespace, whose screens are unknown', async () => {
      const leftover = spawn(
        path.join(binDir, 'awww-daemon'),
        ['--namespace', 'wallpaperx', '--no-cache'],
        {
          detached: true,
          stdio: 'ignore',
        },
      )
      leftover.unref()
      await vi.waitFor(() => expect(daemons()).toHaveLength(1))
      const [old] = daemons()

      const renderer = await loadRenderer()
      await renderer.clear({ screens: ['FAKE-1'], item: image() })
      await vi.waitFor(() => expect(daemons()).toEqual([]))

      const result = await renderer.start({ screens: ['FAKE-1'], item: image(), onExit: noExit })
      expect(result.ok).toBe(true)
      expect(daemons()).toHaveLength(1)
      expect(daemons()).not.toContain(old)
      renderer.shutdown()
    })

    it('clears screens its own daemon does not draw, and leaves the ones it does', async () => {
      const renderer = await loadRenderer()
      await renderer.start({ screens: ['FAKE-1'], item: image(), onExit: noExit })

      await renderer.clear({ screens: ['FAKE-1', 'FAKE-2', 'default'], item: image() })

      expect(clears()).toEqual(['clear --namespace wallpaperx --outputs FAKE-2 00000000'])
      expect(daemons()).toHaveLength(1)
      renderer.shutdown()
    })
  })

  it("never touches another screen's linux-wallpaperengine, from start to quit", async () => {
    neighbour = spawn(
      'bash',
      ['-c', `exec -a "linux-wallpaperengine --screen-root FAKE-9 ${MARKER}" sleep 600`],
      {
        stdio: 'ignore',
      },
    )
    const renderer = await loadRenderer()

    const result = await renderer.start({ screens: ['FAKE-1'], item: image(), onExit: noExit })
    if (!result.ok) throw new Error('start failed')
    await result.sessions[0].stop()
    await afterRelease()
    await renderer.clear({ screens: ['FAKE-9'], item: image() })
    renderer.shutdown()

    expect(neighbour.exitCode).toBeNull()
    expect(neighbour.signalCode).toBeNull()
    expect(calls().filter((line) => line.includes('FAKE-9'))).toEqual([])
  })

  it('logs each screen it draws in debug mode', async () => {
    settings.debugMode = true
    const renderer = await loadRenderer()
    const { debugLog } = await import('../renderer.utils')

    await renderer.start({ screens: ['FAKE-1'], item: image(), onExit: noExit })

    expect(debugLog.read('FAKE-1')).toEqual({
      command: `awww ${img('FAKE-1')}`,
      logs: ['[process] Exited with code 0'],
    })
    renderer.shutdown()
  })
})

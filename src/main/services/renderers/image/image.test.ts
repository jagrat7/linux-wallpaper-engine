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
import { DEFAULT_SETTINGS } from '@wallpaperx/contracts/app'
import type { ScreenItem } from '@wallpaperx/contracts/wallpaper'

// The renderer runs a fake swaybg put first on PATH: a bash script that keeps
// its arguments in its command line, so it is found by the same patterns as the
// real one. Screens are FAKE-*, and every image path holds MARKER, so nothing
// here can touch a real swaybg or the desktop's wallpaper.

const MARKER = 'image-renderer-test'

// Its --help is swaybg 1.2.2's, or with IMAGE_FAKE_OLD set, one without --output
const FAKE_SWAYBG = `#!/usr/bin/env bash
if [ "$*" = "--help" ]; then
  echo "Usage: swaybg <options...>"
  echo "  -i, --image <path>     Set the image to display."
  echo "  -m, --mode <mode>      Set the mode to use for the image."
  [ -n "$IMAGE_FAKE_OLD" ] || echo "  -o, --output <name>    Set the output to operate on or * for all."
  exit 0
fi
case " $* " in *broken*) echo "Failed to load image" >&2; exit 1;; esac
echo "drawing $*" >&2
exec -a "swaybg $*" sleep 600
`

const { settings, savedOverrides } = vi.hoisted(() => ({
  settings: { debugMode: false, defaultScaling: 'default' },
  savedOverrides: new Map<string, object>(),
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

const binDir = fs.mkdtempSync(path.join(os.tmpdir(), 'image-fake-swaybg-'))
const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'image-no-swaybg-'))
const originalPath = process.env.PATH

beforeAll(() => {
  fs.writeFileSync(path.join(binDir, 'swaybg'), FAKE_SWAYBG, { mode: 0o755 })
})

afterAll(() => {
  fs.rmSync(binDir, { recursive: true, force: true })
  fs.rmSync(emptyDir, { recursive: true, force: true })
})

beforeEach(() => {
  process.env.PATH = `${binDir}:${originalPath}`
  settings.debugMode = false
  settings.defaultScaling = 'default'
  savedOverrides.clear()
})

afterEach(() => {
  process.env.PATH = originalPath
  try {
    execFileSync('pkill', ['-9', '-f', `^swaybg .*${MARKER}`])
  } catch {
    /* nothing left running */
  }
})

// The fake swaybgs still running, by their command line
const running = (): string[] => {
  try {
    return (
      execFileSync('pgrep', ['-a', '-f', `^swaybg .*${MARKER}`])
        .toString()
        .trim()
        .split('\n')
        // Less the fake's own `sleep 600`
        .map((line) => line.slice(line.indexOf(' ') + 1).replace(/ 600$/, ''))
    )
  } catch {
    return []
  }
}

// A fresh renderer and its module state, since shutdown is one-way
const loadRenderer = async () => {
  vi.resetModules()
  const module = await import('./image')
  const { debugLog } = await import('../renderer.utils')
  return { renderer: module.imageRenderer, debugLog }
}

const image = (name = 'a'): ScreenItem => ({ kind: 'image', wallpaperId: `local:${name}` })
const noExit = () => {}

describe('imageRenderer', () => {
  it('starts one swaybg per screen, each in its own session, filling the screen by default', async () => {
    const { renderer } = await loadRenderer()
    const result = await renderer.start({
      screens: ['FAKE-1', 'FAKE-2'],
      item: image(),
      onExit: noExit,
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.sessions.map((session) => session.screens)).toEqual([['FAKE-1'], ['FAKE-2']])
    expect(running().toSorted()).toEqual([
      `swaybg --output FAKE-1 --image /${MARKER}/a.png --mode fill`,
      `swaybg --output FAKE-2 --image /${MARKER}/a.png --mode fill`,
    ])
    renderer.shutdown()
  })

  it("scales by the wallpaper's override over the setting", async () => {
    settings.defaultScaling = 'stretch'
    savedOverrides.set('local:b', { scaling: 'fit' })
    const { renderer } = await loadRenderer()

    await renderer.start({ screens: ['FAKE-1'], item: image('a'), onExit: noExit })
    await renderer.start({ screens: ['FAKE-2'], item: image('b'), onExit: noExit })

    expect(running().toSorted()).toEqual([
      `swaybg --output FAKE-1 --image /${MARKER}/a.png --mode stretch`,
      `swaybg --output FAKE-2 --image /${MARKER}/b.png --mode fit`,
    ])
    renderer.shutdown()
  })

  it('stops one screen without touching another', async () => {
    const { renderer } = await loadRenderer()
    const result = await renderer.start({
      screens: ['FAKE-1', 'FAKE-2'],
      item: image(),
      onExit: noExit,
    })
    if (!result.ok) throw new Error('did not start')

    await result.sessions[0].stop()

    expect(running()).toEqual([`swaybg --output FAKE-2 --image /${MARKER}/a.png --mode fill`])
    renderer.shutdown()
  })

  it('pauses and resumes a still image without signalling it', async () => {
    const { renderer } = await loadRenderer()
    const result = await renderer.start({ screens: ['FAKE-1'], item: image(), onExit: noExit })
    if (!result.ok) throw new Error('did not start')

    expect(await result.sessions[0].pause?.()).toBe(true)
    expect(await result.sessions[0].resume?.()).toBe(true)
    expect(running()).toHaveLength(1)
    renderer.shutdown()
  })

  it('says the backend is missing when swaybg is not on PATH', async () => {
    process.env.PATH = emptyDir
    const { renderer } = await loadRenderer()

    expect(await renderer.start({ screens: ['FAKE-1'], item: image(), onExit: noExit })).toEqual({
      ok: false,
      reason: 'missing-backend',
      message: 'swaybg is not installed or is not available on PATH',
    })
  })

  it('refuses a swaybg whose help lacks a flag it passes, with why, before starting anything', async () => {
    const { renderer } = await loadRenderer()
    process.env.IMAGE_FAKE_OLD = '1'
    try {
      expect(await renderer.start({ screens: ['FAKE-1'], item: image(), onExit: noExit })).toEqual({
        ok: false,
        reason: 'unusable-backend',
        message:
          'This version of swaybg cannot be used: `swaybg` has no --output. swaybg 1.0 or later is needed.',
      })
      expect(running()).toEqual([])
    } finally {
      delete process.env.IMAGE_FAKE_OLD
    }
  })

  it('refuses window mode, since swaybg has no window', async () => {
    const { renderer } = await loadRenderer()

    expect(await renderer.start({ screens: ['default'], item: image(), onExit: noExit })).toEqual({
      ok: false,
      reason: 'failed',
      message: 'Still images cannot be shown in window mode',
    })
    expect(running()).toEqual([])
  })

  it('reports an image swaybg cannot read as exited early, and leaves no screen drawn', async () => {
    const { renderer } = await loadRenderer()
    const onExit = vi.fn()

    const result = await renderer.start({
      screens: ['FAKE-1'],
      item: image('broken'),
      onExit,
    })

    expect(result).toEqual({ ok: false, reason: 'exited-early' })
    expect(running()).toEqual([])
    expect(onExit).not.toHaveBeenCalled()
  })

  it('tells the supervisor when a swaybg dies by itself, with only its screen', async () => {
    const { renderer } = await loadRenderer()
    const onExit = vi.fn()
    await renderer.start({ screens: ['FAKE-1', 'FAKE-2'], item: image(), onExit })

    execFileSync('pkill', ['-9', '-f', `^swaybg --output FAKE-2 .*${MARKER}`])
    await vi.waitFor(() => expect(onExit).toHaveBeenCalledWith(['FAKE-2']))
    expect(onExit).toHaveBeenCalledTimes(1)
    renderer.shutdown()
  })

  it('clears a swaybg a crashed run left, by its screen and image only', async () => {
    const left = await loadRenderer()
    await left.renderer.start({ screens: ['FAKE-1'], item: image('a'), onExit: noExit })
    await left.renderer.start({ screens: ['FAKE-2'], item: image('b'), onExit: noExit })
    // Another swaybg on FAKE-1, as a compositor runs for its own background
    await left.renderer.start({ screens: ['FAKE-1'], item: image('own'), onExit: noExit })

    const { renderer } = await loadRenderer()
    await renderer.clear({ screens: ['FAKE-1'], item: image('a') })
    await sleep(50)

    expect(running().toSorted()).toEqual([
      `swaybg --output FAKE-1 --image /${MARKER}/own.png --mode fill`,
      `swaybg --output FAKE-2 --image /${MARKER}/b.png --mode fill`,
    ])
  })

  it('writes the command and what swaybg says to the debug log in debug mode', async () => {
    settings.debugMode = true
    const { renderer, debugLog } = await loadRenderer()
    await renderer.start({ screens: ['FAKE-1'], item: image(), onExit: noExit })

    await vi.waitFor(() =>
      expect(debugLog.read('FAKE-1')?.logs).toContain(
        `[stderr] drawing --output FAKE-1 --image /${MARKER}/a.png --mode fill`,
      ),
    )
    expect(debugLog.read('FAKE-1')?.command).toBe(
      `swaybg --output FAKE-1 --image /${MARKER}/a.png --mode fill`,
    )
    renderer.shutdown()
  })

  it('refuses to start once shut down, and kills what it started', async () => {
    const { renderer } = await loadRenderer()
    await renderer.start({ screens: ['FAKE-1'], item: image(), onExit: noExit })

    renderer.shutdown()
    await vi.waitFor(() => expect(running()).toEqual([]))
    expect(await renderer.start({ screens: ['FAKE-1'], item: image(), onExit: noExit })).toEqual({
      ok: false,
      reason: 'failed',
      message: 'The app is quitting',
    })
  })
})

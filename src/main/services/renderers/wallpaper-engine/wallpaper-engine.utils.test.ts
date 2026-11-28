import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import {
  BACKEND_PROCESS_PATTERN,
  backendArgPattern,
  listBackendProcesses,
  screenPattern,
} from './wallpaper-engine.utils'

const { mockHostExecFileAsync } = vi.hoisted(() => ({
  mockHostExecFileAsync: vi.fn(),
}))

vi.mock('../../../utils/host', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../utils/host')>()),
  hostExecFileAsync: mockHostExecFileAsync,
}))

describe('backendArgPattern', () => {
  it('does not let a shorter screen name match a prefixed one', () => {
    const pattern = new RegExp(backendArgPattern('--screen-root', 'DP-1'))
    expect(pattern.test('linux-wallpaperengine --screen-root DP-1 --bg /wp')).toBe(true)
    expect(pattern.test('linux-wallpaperengine --screen-root DP-10 --bg /wp')).toBe(false)
  })

  it('matches the value as a full argument, not a prefix', () => {
    const pattern = new RegExp(backendArgPattern('--playlist', 'Mix'))
    expect(pattern.test('linux-wallpaperengine --playlist Mix --fps 60')).toBe(true)
    expect(pattern.test('linux-wallpaperengine --playlist Mixer --fps 60')).toBe(false)
  })
})

describe('screenPattern', () => {
  it('finds a real screen by its --screen-root', () => {
    expect(screenPattern('DP-1', { backgroundId: '/wp/a' })).toBe(
      backendArgPattern('--screen-root', 'DP-1'),
    )
  })

  it('finds the window-mode screen by its playlist, then by its wallpaper', () => {
    const playlist = new RegExp(
      screenPattern('default', { playlist: 'Mix', backgroundId: '/wp/a' }) ?? '^$',
    )
    const wallpaper = new RegExp(screenPattern('default', { backgroundId: '/wp/a' }) ?? '^$')

    expect(playlist.test('linux-wallpaperengine --playlist Mix --fps 30')).toBe(true)
    expect(wallpaper.test('linux-wallpaperengine --bg /wp/a --fps 30')).toBe(true)
    expect(wallpaper.test('linux-wallpaperengine --window 0x0x800x600 --bg /wp/a')).toBe(true)
    expect(wallpaper.test('/nix/store/x/bin/.linux-wallpaperengine-wrapped --bg /wp/a')).toBe(true)
    expect(wallpaper.test('linux-wallpaperengine --bg /wp/ab')).toBe(false)
    expect(screenPattern('default', {})).toBeNull()
  })

  it('never matches a per-screen backend running the same wallpaper or playlist', () => {
    const playlist = new RegExp(screenPattern('default', { playlist: 'Mix' }) ?? '^$')
    const wallpaper = new RegExp(screenPattern('default', { backgroundId: '/wp/a' }) ?? '^$')

    expect(wallpaper.test('linux-wallpaperengine --screen-root eDP-1 --bg /wp/a')).toBe(false)
    expect(playlist.test('linux-wallpaperengine --screen-root eDP-1 --playlist Mix')).toBe(false)
  })
})

describe('listBackendProcesses', () => {
  beforeEach(() => {
    mockHostExecFileAsync.mockReset()
  })

  it('matches full command lines, since the backend name exceeds the 15-char comm', async () => {
    mockHostExecFileAsync.mockResolvedValue({
      stdout: '101 linux-wallpaperengine --screen-root DP-1 --bg /wp/a\n',
      stderr: '',
    })

    await expect(listBackendProcesses()).resolves.toEqual([
      '101 linux-wallpaperengine --screen-root DP-1 --bg /wp/a',
    ])
    expect(mockHostExecFileAsync).toHaveBeenCalledWith('pgrep', ['-af', BACKEND_PROCESS_PATTERN])
  })

  it('returns no processes when pgrep finds no match', async () => {
    mockHostExecFileAsync.mockRejectedValue(new Error('exit code 1'))

    await expect(listBackendProcesses()).resolves.toEqual([])
  })
})

describe('BACKEND_PROCESS_PATTERN', () => {
  const pattern = new RegExp(BACKEND_PROCESS_PATTERN)

  it('matches plain, absolute, and Nix-wrapped executables', () => {
    expect(pattern.test('linux-wallpaperengine --bg /wp')).toBe(true)
    expect(pattern.test('/usr/bin/linux-wallpaperengine --bg /wp')).toBe(true)
    expect(pattern.test('/nix/store/x/bin/.linux-wallpaperengine-wrapped --bg /wp')).toBe(true)
  })

  it('ignores processes that only mention the backend in their arguments', () => {
    expect(pattern.test('flatpak-spawn --host linux-wallpaperengine --bg /wp')).toBe(false)
    expect(pattern.test('vim linux-wallpaperengine.log')).toBe(false)
  })
})

import { describe, expect, it } from 'vite-plus/test'
import { backendArgPattern, screenPatterns } from './wallpaper-engine.utils'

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

const matches = (patterns: string[], line: string) =>
  patterns.some((pattern) => new RegExp(pattern).test(line))

describe('screenPatterns', () => {
  it('finds a real screen by its --screen-root, playlist or not', () => {
    const patterns = screenPatterns('DP-1', { backgroundId: '/wp/a' })
    expect(patterns).toEqual([backendArgPattern('--screen-root', 'DP-1')])
    expect(matches(patterns, 'linux-wallpaperengine --screen-root DP-1 --playlist Mix')).toBe(true)
  })

  it('finds the window-mode screen by its wallpaper', () => {
    const patterns = screenPatterns('default', { backgroundId: '/wp/a' })

    expect(matches(patterns, 'linux-wallpaperengine --bg /wp/a --fps 30')).toBe(true)
    expect(matches(patterns, 'linux-wallpaperengine --window 0x0x800x600 --bg /wp/a')).toBe(true)
    expect(matches(patterns, '/nix/store/x/bin/.linux-wallpaperengine-wrapped --bg /wp/a')).toBe(
      true,
    )
    expect(matches(patterns, 'linux-wallpaperengine --bg /wp/ab')).toBe(false)
  })

  it('finds a window an older release started on the playlist, by the name it had', () => {
    const patterns = screenPatterns('default', { playlist: 'Mix', backgroundId: '/wp/a' })

    expect(matches(patterns, 'linux-wallpaperengine --playlist Mix --fps 30')).toBe(true)
    expect(matches(patterns, 'linux-wallpaperengine --window 0x0x800x600 --playlist Mix')).toBe(
      true,
    )
    expect(matches(patterns, 'linux-wallpaperengine --playlist Mixer')).toBe(false)
  })

  it('never matches a per-screen backend running the same wallpaper or playlist', () => {
    const patterns = screenPatterns('default', { playlist: 'Mix', backgroundId: '/wp/a' })

    expect(matches(patterns, 'linux-wallpaperengine --screen-root eDP-1 --bg /wp/a')).toBe(false)
    expect(matches(patterns, 'linux-wallpaperengine --screen-root eDP-1 --playlist Mix')).toBe(
      false,
    )
  })
})

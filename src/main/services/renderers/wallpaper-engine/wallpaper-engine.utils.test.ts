import { describe, expect, it } from 'vite-plus/test'
import { hostProgramArgPattern, screenPattern } from './wallpaper-engine.utils'

describe('hostProgramArgPattern', () => {
  it('does not let a shorter screen name match a prefixed one', () => {
    const pattern = new RegExp(hostProgramArgPattern('--screen-root', 'DP-1'))
    expect(pattern.test('linux-wallpaperengine --screen-root DP-1 --bg /wp')).toBe(true)
    expect(pattern.test('linux-wallpaperengine --screen-root DP-10 --bg /wp')).toBe(false)
  })

  it('matches the value as a full argument, not a prefix', () => {
    const pattern = new RegExp(hostProgramArgPattern('--playlist', 'Mix'))
    expect(pattern.test('linux-wallpaperengine --playlist Mix --fps 60')).toBe(true)
    expect(pattern.test('linux-wallpaperengine --playlist Mixer --fps 60')).toBe(false)
  })
})

describe('screenPattern', () => {
  it('finds a real screen by its --screen-root', () => {
    expect(screenPattern('DP-1', { backgroundId: '/wp/a' })).toBe(
      hostProgramArgPattern('--screen-root', 'DP-1'),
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

  it('never matches a per-screen host program running the same wallpaper or playlist', () => {
    const playlist = new RegExp(screenPattern('default', { playlist: 'Mix' }) ?? '^$')
    const wallpaper = new RegExp(screenPattern('default', { backgroundId: '/wp/a' }) ?? '^$')

    expect(wallpaper.test('linux-wallpaperengine --screen-root eDP-1 --bg /wp/a')).toBe(false)
    expect(playlist.test('linux-wallpaperengine --screen-root eDP-1 --playlist Mix')).toBe(false)
  })
})

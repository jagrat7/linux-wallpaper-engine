import { createHash } from 'node:crypto'
import * as path from 'node:path'
import fc from 'fast-check'
import { describe, expect, it } from 'vite-plus/test'
import { params } from '#test/helpers/arbitraries'
import {
  awwwCacheDir,
  awwwCacheHome,
  awwwClearArgs,
  awwwDaemonArgs,
  awwwDaemonPattern,
  awwwEnv,
  awwwImgArgs,
  awwwNamespace,
  awwwQueryArgs,
  awwwResize,
  screensByCallback,
} from './awww.utils'

// The pure parts of the awww renderer (ADR 0013): its namespace, cache folder and
// environment, and the arguments it gives awww. awww.test.ts runs the renderer itself.

/** A cache home a machine could have: absolute, with spaces, unicode and shell characters. */
const cacheHome = fc
  .array(fc.constantFrom('home', 'u', 'a b', 'ünï', '$(x)', '.cache', 'c+(1)'), {
    minLength: 1,
    maxLength: 4,
  })
  .map((parts) => `/${parts.join('/')}`)

/** A variable of the user's own awww setup, or systemd's, which the app's awww never gets. */
const userAwww = (key: string) =>
  key.startsWith('AWWW_') || key === 'INVERT_Y' || key === 'NOTIFY_SOCKET'

const hash8 = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 8)

describe('awwwNamespace', () => {
  it('is wallpaperx- and the first 8 hex digits of the SHA-256 of the cache folder', () => {
    expect(awwwNamespace({ XDG_CACHE_HOME: '/home/u/.cache' })).toBe(
      `wallpaperx-${hash8('/home/u/.cache/linux-wallpaper-engine')}`,
    )
  })

  it('is the same on every launch with one cache home, and differs between two', () => {
    fc.assert(
      fc.property(cacheHome, cacheHome, (a, b) => {
        const one = awwwNamespace({ XDG_CACHE_HOME: a })
        expect(one).toMatch(/^wallpaperx-[0-9a-f]{8}$/)
        expect(awwwNamespace({ XDG_CACHE_HOME: a })).toBe(one)
        if (a !== b) expect(awwwNamespace({ XDG_CACHE_HOME: b })).not.toBe(one)
      }),
      params(100),
    )
  })

  it('is never the fixed wallpaperx a copy of the app before it used', () => {
    fc.assert(
      fc.property(cacheHome, (home) => {
        expect(awwwNamespace({ XDG_CACHE_HOME: home })).not.toBe('wallpaperx')
      }),
      params(50),
    )
  })
})

describe('the cache folder and environment', () => {
  it("keeps awww's cache under the app's own folder, never the user's ~/.cache/awww", () => {
    expect(awwwCacheHome({ XDG_CACHE_HOME: '/c' })).toBe('/c/linux-wallpaper-engine')
    expect(awwwCacheDir({ XDG_CACHE_HOME: '/c' })).toBe('/c/linux-wallpaper-engine/awww')
    // An empty XDG_CACHE_HOME means the default, as the spec says
    expect(awwwCacheHome({ XDG_CACHE_HOME: '' })).toMatch(/\/\.cache\/linux-wallpaper-engine$/)
  })

  it("drops the user's AWWW_* variables, INVERT_Y and NOTIFY_SOCKET, keeps the rest, and sets the cache home", () => {
    const name = fc.oneof(
      fc.constantFrom(
        'AWWW_TRANSITION',
        'AWWW_TRANSITION_FPS',
        'AWWW_TRANSITION_STEP',
        'INVERT_Y',
        'NOTIFY_SOCKET',
        'PATH',
        'HOME',
        'WAYLAND_DISPLAY',
        'SWWW_TRANSITION',
        'MY_AWWW_THING',
        'XDG_CACHE_HOME',
      ),
      fc.stringMatching(/^[A-Z_][A-Z0-9_]{0,12}$/),
    )
    fc.assert(
      fc.property(fc.dictionary(name, fc.string()), (env) => {
        const scrubbed = awwwEnv(env)
        for (const key of Object.keys(scrubbed)) expect(userAwww(key)).toBe(false)
        for (const [key, value] of Object.entries(env)) {
          if (!userAwww(key) && key !== 'XDG_CACHE_HOME') expect(scrubbed[key]).toBe(value)
        }
        expect(scrubbed.XDG_CACHE_HOME).toBe(awwwCacheHome(env))
      }),
      params(100),
    )
  })
})

describe('the arguments awww gets', () => {
  const NS = awwwNamespace()

  it('starts the daemon in the app’s namespace with no cache, and asks it whether it answers', () => {
    expect(awwwDaemonArgs()).toEqual(['--namespace', NS, '--no-cache'])
    expect(awwwQueryArgs()).toEqual(['query', '--namespace', NS])
  })

  it('draws one screen with a fade, with --no-cache only for an awww that takes it', () => {
    expect(awwwImgArgs('DP-1', '/p/a b.png', 'crop', true)).toEqual([
      'img',
      '--namespace',
      NS,
      '--outputs',
      'DP-1',
      '--no-cache',
      '--resize',
      'crop',
      '--transition-type',
      'fade',
      '/p/a b.png',
    ])
    expect(awwwImgArgs('DP-1', '/p/x.gif', 'fit', false)).not.toContain('--no-cache')
  })

  it('clears screens to transparent', () => {
    expect(awwwClearArgs(['DP-1', 'HDMI-A-1'])).toEqual([
      'clear',
      '--namespace',
      NS,
      '--outputs',
      'DP-1,HDMI-A-1',
      '00000000',
    ])
  })

  it("maps the app's scaling to awww's resize: fill and default crop", () => {
    expect(awwwResize('fit')).toBe('fit')
    expect(awwwResize('stretch')).toBe('stretch')
    expect(awwwResize('fill')).toBe('crop')
    expect(awwwResize('default')).toBe('crop')
    expect(awwwResize(undefined)).toBe('crop')
  })
})

describe('awwwDaemonPattern', () => {
  it("matches only a daemon in the app's own namespace, never the user's or another copy's", () => {
    const pattern = new RegExp(awwwDaemonPattern())
    const ns = awwwNamespace()
    expect(pattern.test(`awww-daemon --namespace ${ns} --no-cache`)).toBe(true)
    for (const other of [
      'awww-daemon',
      'awww-daemon --no-cache',
      'awww-daemon --namespace wallpaperx --no-cache',
      `awww-daemon --namespace ${ns}x --no-cache`,
      `awww-daemon --namespace other-${ns} --no-cache`,
      `swww-daemon --namespace ${ns} --no-cache`,
      `vim awww-daemon --namespace ${ns} --no-cache`,
      `${path.join('/usr/bin', 'awww-daemon')}x --namespace ${ns} --no-cache`,
    ]) {
      expect({ other, matches: pattern.test(other) }).toEqual({ other, matches: false })
    }
  })
})

describe('screensByCallback', () => {
  it('gives each callback every screen it was given, once', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.tuple(fc.string(), fc.constantFrom('a', 'b', 'c'))),
        (pairs) => {
          const screens = new Map(pairs)
          const grouped = screensByCallback(screens)
          expect([...grouped.values()].flat().toSorted()).toEqual([...screens.keys()].toSorted())
          for (const [callback, list] of grouped) {
            for (const screen of list) expect(screens.get(screen)).toBe(callback)
          }
        },
      ),
      params(50),
    )
  })
})

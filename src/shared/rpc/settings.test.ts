import fc from 'fast-check'
import { describe, it, expect } from 'vite-plus/test'
import { DEFAULT_SETTINGS } from '@wallpaperx/contracts/app'
import { params } from '#test/helpers/arbitraries'
import { Schema } from 'effect'
import { SettingsUpdate } from './settings'

// What RpcSerialization.json does to a settings.update payload on its way to main
const overTheWire = (update: unknown) => {
  const codec = Schema.toCodecJson(SettingsUpdate)
  const wire = JSON.stringify(Schema.encodeUnknownSync(codec)(update))
  return Schema.decodeUnknownSync(codec)(JSON.parse(wire))
}

describe('settings.update payload', () => {
  it('keeps a nullable setting that is left out', () => {
    expect(overTheWire({ fps: 30 })).toEqual({ fps: 30 })
  })

  it('clears a nullable setting that is null', () => {
    expect(overTheWire({ assetsDir: null, windowGeometry: null })).toEqual({
      assetsDir: null,
      windowGeometry: null,
    })
  })

  it('refuses undefined for a nullable setting instead of clearing it', () => {
    expect(() => overTheWire({ assetsDir: undefined })).toThrow()
    expect(() => overTheWire({ lastWallpaperId: undefined })).toThrow()
  })

  it('still checks a window geometry', () => {
    expect(overTheWire({ windowGeometry: '800x600' })).toEqual({ windowGeometry: '800x600' })
    expect(() => overTheWire({ windowGeometry: '800' })).toThrow()
  })
})

/** What main decodes from a payload a client sent as JSON, whatever made it. */
const fromWire = (json: unknown) =>
  Schema.decodeUnknownSync(Schema.toCodecJson(SettingsUpdate))(json)

const settingsUpdate = fc.record(
  {
    fps: fc.integer({ min: 1, max: 240 }),
    volume: fc.integer({ min: 0, max: 100 }),
    silent: fc.boolean(),
    defaultScaling: fc.constantFrom('default', 'fill', 'fit', 'stretch'),
    assetsDir: fc.option(fc.string({ unit: 'grapheme', maxLength: 12 }), { nil: null }),
    lastWallpaperScreen: fc.option(fc.string({ maxLength: 8 }), { nil: null }),
    windowGeometry: fc.option(
      fc
        .tuple(fc.integer({ min: 1, max: 9999 }), fc.integer({ min: 1, max: 9999 }))
        .map(([w, h]) => `${w}x${h}`),
      { nil: null },
    ),
    theme: fc.constantFrom('light', 'dark', 'steam', 'dusk', 'system', 'hard-light'),
    filterTags: fc.array(fc.string({ maxLength: 6 }), { maxLength: 3 }),
  },
  { requiredKeys: [] },
)

describe('settings.update payloads, generated', () => {
  it('carries any valid update across the wire unchanged, null clearing and absence keeping', () => {
    fc.assert(
      fc.property(settingsUpdate, (update) => {
        expect(overTheWire(update)).toEqual(update)
      }),
      params(200),
    )
  })

  it('trims a window geometry main receives, and refuses one that is not widthxheight', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 9999 }),
        fc.integer({ min: 1, max: 9999 }),
        fc.constantFrom(' ', '\t', ''),
        fc.constantFrom('0x600', '800', '800x', 'x600', '-1x5', '800X600', '8 x 6'),
        (width, height, pad, broken) => {
          expect(fromWire({ windowGeometry: `${pad}${width}x${height}${pad}` })).toEqual({
            windowGeometry: `${width}x${height}`,
          })
          expect(() => fromWire({ windowGeometry: broken })).toThrow()
          expect(() => overTheWire({ windowGeometry: broken })).toThrow()
        },
      ),
      params(100),
    )
  })

  it('refuses undefined for a clearable setting and a volume out of range, and drops unknown keys', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(
          'assetsDir',
          'lastWallpaperId',
          'lastWallpaperScreen',
          'dismissedUpdateVersion',
          'windowGeometry',
        ),
        fc.oneof(fc.integer({ max: -1 }), fc.integer({ min: 101 })),
        fc.string().filter((key) => !(key in DEFAULT_SETTINGS) && key !== '__proto__'),
        (clearable, volume, unknown) => {
          expect(() => overTheWire({ [clearable]: undefined })).toThrow()
          expect(() => overTheWire({ volume })).toThrow()
          expect(overTheWire({ [unknown]: 1, fps: 30 })).toEqual({ fps: 30 })
        },
      ),
      params(100),
    )
  })
})

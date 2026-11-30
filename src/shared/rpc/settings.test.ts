import { describe, it, expect } from 'vite-plus/test'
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

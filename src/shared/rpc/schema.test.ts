import { Schema } from 'effect'
import fc from 'fast-check'
import { describe, expect, it } from 'vite-plus/test'
import { params } from '#test/helpers/arbitraries'
import { ScreenTarget } from './schema'

const Target = Schema.Struct({ screen: ScreenTarget })

// What RpcSerialization.json does to a payload with a screen target on its way to main
const overTheWire = (value: unknown) => {
  const codec = Schema.toCodecJson(Target)
  const wire = JSON.stringify(Schema.encodeUnknownSync(codec)(value))
  return Schema.decodeUnknownSync(codec)(JSON.parse(wire))
}

describe('screen targets', () => {
  it('take one screen, several, or none for all', () => {
    fc.assert(
      fc.property(
        fc.option(fc.oneof(fc.string(), fc.array(fc.string(), { maxLength: 4 })), {
          nil: undefined,
        }),
        (screen) => {
          expect(overTheWire(screen === undefined ? {} : { screen })).toEqual(
            screen === undefined ? {} : { screen },
          )
        },
      ),
      params(100),
    )
  })
})

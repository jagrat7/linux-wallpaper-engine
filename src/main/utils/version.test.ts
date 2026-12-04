import fc from 'fast-check'
import { describe, expect, it } from 'vite-plus/test'
import { params } from '#test/helpers/arbitraries'
import { isNewerVersion, stripVersionPrefix } from './version'
describe('stripVersionPrefix', () => {
  it('removes a leading v', () => {
    expect(stripVersionPrefix('v1.2.3')).toBe('1.2.3')
  })

  it('leaves versions without a prefix unchanged', () => {
    expect(stripVersionPrefix('1.2.3')).toBe('1.2.3')
  })
})

describe('isNewerVersion', () => {
  it('returns true when latest is newer', () => {
    expect(isNewerVersion('0.5.0', '0.4.4')).toBe(true)
  })

  it('returns false when versions match', () => {
    expect(isNewerVersion('0.4.4', '0.4.4')).toBe(false)
  })

  it('returns false when current is newer than latest', () => {
    expect(isNewerVersion('0.4.4', '0.5.0')).toBe(false)
  })

  it('ranks a release above its own pre-releases', () => {
    expect(isNewerVersion('0.5.0', '0.5.0-beta.1')).toBe(true)
    expect(isNewerVersion('0.5.0-beta.1', '0.5.0')).toBe(false)
  })

  it('handles v-prefixed release tags', () => {
    expect(isNewerVersion('v0.5.0', '0.4.4')).toBe(true)
    expect(isNewerVersion('v0.4.4', '0.5.0')).toBe(false)
  })

  it('returns false for invalid versions', () => {
    expect(isNewerVersion('not-a-version', '0.4.4')).toBe(false)
    expect(isNewerVersion('0.5.0', 'not-a-version')).toBe(false)
  })
})

// ── Versions ───────────────────────────────────────────────────────────────

const version = fc.record({
  parts: fc.array(fc.nat(30), { minLength: 1, maxLength: 4 }),
  v: fc.boolean(),
  pre: fc.option(fc.nat(9), { nil: undefined }),
})
type Version = typeof version extends fc.Arbitrary<infer T> ? T : never
const text = ({ parts, v, pre }: Version) =>
  `${v ? 'v' : ''}${parts.join('.')}${pre === undefined ? '' : `-beta.${pre}`}`

/** -1, 0 or 1: numbers part by part, missing parts as 0, then a release above its pre-releases. */
const order = (a: Version, b: Version) => {
  for (let i = 0; i < Math.max(a.parts.length, b.parts.length); i++) {
    const diff = (a.parts[i] ?? 0) - (b.parts[i] ?? 0)
    if (diff !== 0) return Math.sign(diff)
  }
  const aPre = a.pre !== undefined
  const bPre = b.pre !== undefined
  return aPre === bPre ? 0 : aPre ? -1 : 1
}

describe('versions', () => {
  it('rank by their numbers, then a release above its pre-releases, with or without a v', () => {
    fc.assert(
      fc.property(version, version, (a, b) => {
        expect(isNewerVersion(text(a), text(b))).toBe(order(a, b) > 0)
        expect(isNewerVersion(text(a), text(a))).toBe(false)
        expect(stripVersionPrefix(text(a))).toBe(text({ ...a, v: false }))
      }),
      params(300),
    )
  })

  it('never call either of two versions newer when one does not parse', () => {
    fc.assert(
      fc.property(version, fc.constantFrom('', 'latest', '1..2', '1.x.0', 'v'), (a, junk) => {
        expect(isNewerVersion(text(a), junk)).toBe(false)
        expect(isNewerVersion(junk, text(a))).toBe(false)
      }),
      params(100),
    )
  })
})

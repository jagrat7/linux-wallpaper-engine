import fc from 'fast-check'
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'
import { params } from '#test/helpers/arbitraries'
import { halfAt, nextChange, sunHeight } from './day-night'

const zone = process.env.TZ
beforeAll(() => {
  process.env.TZ = 'America/New_York'
})
afterAll(() => {
  if (zone === undefined) delete process.env.TZ
  else process.env.TZ = zone
})

const TIMES = { source: 'times', sunrise: 7 * 60, sunset: 20 * 60 } as const
const SUN = { ...TIMES, source: 'sun' } as const
const at = (text: string) => new Date(text).getTime()

describe('the sun', () => {
  // From the US Naval Observatory's API (aa.usno.navy.mil/api/rstt/oneday), in UTC to the minute
  it.each([
    ['London, midsummer', 51.5074, -0.1278, '2024-06-20', '03:43', '20:21'],
    ['London, midwinter', 51.5074, -0.1278, '2024-12-21', '08:04', '15:54'],
    ['Sydney, midsummer', -33.8688, 151.2093, '2024-12-21', '18:41', '09:06'],
    ['Quito, the equator', -0.1807, -78.4678, '2024-03-20', '11:18', '23:24'],
  ])(
    'rises and sets over %s when the almanac says',
    (_name, latitude, longitude, day, rise, set) => {
      const place = { latitude, longitude }
      for (const time of [rise, set]) {
        const known = at(`${day}T${time}:00Z`)
        const change = nextChange(SUN, place, known - 30 * 60_000)
        expect(Math.abs((change ?? 0) - known)).toBeLessThan(60_000)
      }
    },
  )

  it('never sets under the midnight sun, nor rises in the polar night', () => {
    const tromso = { latitude: 69.65, longitude: 18.96 }
    expect(halfAt(SUN, tromso, at('2024-06-21T00:00Z'))).toBe('day')
    expect(nextChange(SUN, tromso, at('2024-06-21T00:00Z'))).toBeNull()
    expect(halfAt(SUN, tromso, at('2024-12-21T11:00Z'))).toBe('night')
    expect(nextChange(SUN, tromso, at('2024-12-21T11:00Z'))).toBeNull()
  })

  it('leaves the set times in charge while no place is known', () => {
    expect(halfAt(SUN, null, at('2024-06-20T06:59'))).toBe('night')
    expect(halfAt(SUN, null, at('2024-06-20T07:00'))).toBe('day')
  })
})

describe('set times', () => {
  it('change on the minute, also across midnight and a change of summer time', () => {
    expect(nextChange(TIMES, null, at('2024-06-20T12:00:30'))).toBe(at('2024-06-20T20:00'))
    expect(nextChange(TIMES, null, at('2024-06-20T20:00'))).toBe(at('2024-06-21T07:00'))
    // The clocks go forward at 2:00 that night, so 7:00 comes an hour sooner
    expect(nextChange(TIMES, null, at('2024-03-09T20:00'))).toBe(at('2024-03-10T07:00'))
    const nightShift = { ...TIMES, sunrise: 20 * 60, sunset: 7 * 60 }
    expect(halfAt(nightShift, null, at('2024-06-20T23:00'))).toBe('day')
    expect(halfAt(nightShift, null, at('2024-06-20T12:00'))).toBe('night')
    expect(nextChange({ ...TIMES, sunset: TIMES.sunrise }, null, 0)).toBeNull()
  })
})

it('stays the same until the next change, and is the other one from then on', () => {
  const minute = fc.integer({ min: 0, max: 1439 })
  fc.assert(
    fc.property(
      fc.record({
        source: fc.constantFrom('times' as const, 'sun' as const),
        sunrise: minute,
        sunset: minute,
      }),
      fc.record({
        latitude: fc.double({ min: -90, max: 90, noNaN: true }),
        longitude: fc.double({ min: -180, max: 180, noNaN: true }),
      }),
      fc.integer({ min: at('2000-01-01T00:00Z'), max: at('2060-01-01T00:00Z') }),
      fc.double({ min: 0, max: 0.999, noNaN: true }),
      (dayNight, place, from, part) => {
        const height = sunHeight(place, from)
        expect(height).toBeGreaterThanOrEqual(-90)
        expect(height).toBeLessThanOrEqual(90)
        const change = nextChange(dayNight, place, from)
        if (change === null) return
        const half = halfAt(dayNight, place, from)
        expect(halfAt(dayNight, place, change)).not.toBe(half)
        expect(change).toBeGreaterThan(from)
        const between = from + (change - 1000 - from) * part
        if (between > from) expect(halfAt(dayNight, place, between)).toBe(half)
      },
    ),
    params(100),
  )
})

import fc from 'fast-check'
import { expect, it } from 'vite-plus/test'
import { params } from '#test/helpers/arbitraries'
import { clockToMinutes, minutesToClock, sunTimes } from './day-night'

it('shows every minute of the day in a time field, and reads it back', () => {
  expect(minutesToClock(420)).toBe('07:00')
  expect(clockToMinutes('')).toBeNull()
  fc.assert(
    fc.property(fc.integer({ min: 0, max: 1439 }), (minutes) => {
      expect(clockToMinutes(minutesToClock(minutes))).toBe(minutes)
    }),
    params(100),
  )
})

it('says so where the sun does not set', () => {
  const tromso = { latitude: 69.65, longitude: 18.96 }
  expect(sunTimes(tromso, Date.parse('2024-06-21T12:00Z'))).toBe('The sun does not set there today')
  expect(sunTimes(tromso, Date.parse('2024-12-21T12:00Z'))).toBe(
    'The sun does not rise there today',
  )
  expect(sunTimes({ latitude: 0, longitude: 0 }, Date.now())).toMatch(/^Sunrise .+, sunset .+$/)
})

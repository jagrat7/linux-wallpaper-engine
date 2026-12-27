import fc from 'fast-check'
import { expect, it } from 'vite-plus/test'
import { params } from '#test/helpers/arbitraries'
import { clockToMinutes, formatPlace, minutesToClock, parsePlace, sunTimes } from './day-night'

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

it('reads a latitude and longitude, and nothing else', () => {
  expect(parsePlace(' 52.52, 13.41 ')).toEqual({ latitude: 52.52, longitude: 13.41 })
  expect(parsePlace('-33.9 151')).toEqual({ latitude: -33.9, longitude: 151 })
  for (const text of ['', 'Berlin', '52.52', '91, 0', '0, 181']) expect(parsePlace(text)).toBeNull()
  const place = { latitude: -0.5, longitude: 100.25 }
  expect(parsePlace(formatPlace(place))).toEqual(place)
})

it('says so where the sun does not set', () => {
  const tromso = { latitude: 69.65, longitude: 18.96 }
  expect(sunTimes(tromso, Date.parse('2024-06-21T12:00Z'))).toBe('The sun does not set there today')
  expect(sunTimes(tromso, Date.parse('2024-12-21T12:00Z'))).toBe(
    'The sun does not rise there today',
  )
  expect(sunTimes({ latitude: 0, longitude: 0 }, Date.now())).toMatch(/^Sunrise .+, sunset .+$/)
})

import type { GeoPoint } from '@wallpaperx/contracts/playlist'
import { halfAt, nextChange } from '@wallpaperx/playlist/day-night'

/** Minutes after midnight as a time field holds them, such as `07:00`. */
export const minutesToClock = (minutes: number): string =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`

/** What a time field holds as minutes after midnight; null while it is empty. */
export const clockToMinutes = (clock: string): number | null => {
  const [, hours, minutes] = /^(\d\d):(\d\d)/.exec(clock) ?? []
  return hours && minutes ? Number(hours) * 60 + Number(minutes) : null
}

/** A typed place, such as `52.52, 13.41`; null when it is not one. */
export const parsePlace = (text: string): GeoPoint | null => {
  const [, first, second] = /^\s*(-?\d+(?:\.\d+)?)[\s,;]+(-?\d+(?:\.\d+)?)\s*$/.exec(text) ?? []
  if (!first || !second) return null
  const [latitude, longitude] = [Number(first), Number(second)]
  return Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 ? { latitude, longitude } : null
}

export const formatPlace = ({ latitude, longitude }: GeoPoint): string =>
  `${latitude}, ${longitude}`

const clock = (at: number) =>
  new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

/** Today's sunrise and sunset over `place`, in words, in this machine's time. */
export const sunTimes = (place: GeoPoint, now: number): string => {
  const sun = { source: 'sun', sunrise: 0, sunset: 0 } as const
  const midnight = new Date(now).setHours(0, 0, 0, 0)
  const first = nextChange(sun, place, midnight)
  if (first === null) {
    return halfAt(sun, place, now) === 'day'
      ? 'The sun does not set there today'
      : 'The sun does not rise there today'
  }
  const second = nextChange(sun, place, first)
  const rises = halfAt(sun, place, first) === 'day'
  const times = [first, second ?? first].map(clock)
  const [rise, set] = rises ? times : times.toReversed()
  return `Sunrise ${rise}, sunset ${set}`
}

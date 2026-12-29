import type { DayNight, GeoPoint, PlaylistHalf } from '@wallpaperx/contracts/playlist'

// When a day and night playlist changes lists. Everything is worked out from the clock and a place,
// on this machine: nothing is looked up online.

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
/** The sun's middle is this far under the horizon when its edge shows, bent light included. */
const HORIZON_DEGREES = -0.833

const sin = (degrees: number) => Math.sin((degrees * Math.PI) / 180)
const cos = (degrees: number) => Math.cos((degrees * Math.PI) / 180)

/**
 * How high the sun stands at `at`, in degrees over the horizon: the Astronomical Almanac's
 * low-precision formula, good to about a hundredth of a degree, which is a few seconds of sunset.
 */
export const sunHeight = ({ latitude, longitude }: GeoPoint, at: number): number => {
  // Days since noon on 1 January 2000, UTC
  const days = at / (24 * HOUR_MS) - 10957.5
  const anomaly = 357.528 + 0.9856003 * days
  const ecliptic = 280.46 + 0.9856474 * days + 1.915 * sin(anomaly) + 0.02 * sin(2 * anomaly)
  const tilt = 23.439 - 0.0000004 * days
  const ascension = (Math.atan2(cos(tilt) * sin(ecliptic), cos(ecliptic)) * 180) / Math.PI
  const declination = (Math.asin(sin(tilt) * sin(ecliptic)) * 180) / Math.PI
  const sidereal = 280.46062 + 360.98564737 * days
  const hourAngle = sidereal + longitude - ascension
  return (
    (Math.asin(
      sin(latitude) * sin(declination) + cos(latitude) * cos(declination) * cos(hourAngle),
    ) *
      180) /
    Math.PI
  )
}

/**
 * Whether it is day or night at `at` by the clock: from the sun over `place`, or from the set
 * times where the playlist goes by them or no place is known. Equal times are always day.
 */
export const halfAt = (
  { source, sunrise, sunset }: Pick<DayNight, 'source' | 'sunrise' | 'sunset'>,
  place: GeoPoint | null,
  at: number,
): PlaylistHalf => {
  if (source === 'sun' && place) return sunHeight(place, at) > HORIZON_DEGREES ? 'day' : 'night'
  const date = new Date(at)
  const minute = date.getHours() * 60 + date.getMinutes()
  // Someone who works nights can have the day start after it ends
  const day =
    sunrise <= sunset ? minute >= sunrise && minute < sunset : minute >= sunrise || minute < sunset
  return day || sunrise === sunset ? 'day' : 'night'
}

/**
 * When `halfAt` next changes after `from`, to the second, within a day; null when it does not, as
 * under the midnight sun. Looking at every minute follows a change of summer time by itself. In autumn
 * an hour comes twice, so a set time inside it is passed twice, once a year.
 */
export const nextChange = (
  dayNight: Pick<DayNight, 'source' | 'sunrise' | 'sunset'>,
  place: GeoPoint | null,
  from: number,
): number | null => {
  const now = halfAt(dayNight, place, from)
  const minute = Math.floor(from / MINUTE_MS) * MINUTE_MS
  for (let step = 1; step <= 25 * 60; step++) {
    let after = minute + step * MINUTE_MS
    if (halfAt(dayNight, place, after) === now) continue
    let before = Math.max(from, after - MINUTE_MS)
    while (after - before > 1000) {
      const middle = Math.round((before + after) / 2)
      if (halfAt(dayNight, place, middle) === now) before = middle
      else after = middle
    }
    return after
  }
  return null
}

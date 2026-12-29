import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { Effect } from 'effect'
import type { AppSettings } from '@wallpaperx/contracts/app'
import type { DayNight, GeoPoint, Place } from '@wallpaperx/contracts/playlist'

// Where the machine is, near enough for a sunset, from the timezone it is set to. Every Linux
// system ships the list of timezones with the place of each one's city, so nothing is looked up online.

// TZDIR is where NixOS says it keeps them
const zoneFolders = () =>
  [process.env.TZDIR, '/usr/share/zoneinfo', '/etc/zoneinfo'].filter((dir) => dir !== undefined)

const readZoneFile = async (name: string): Promise<string> => {
  for (const folder of zoneFolders()) {
    const text = await fs.readFile(path.join(folder, name), 'utf8').catch(() => null)
    if (text !== null) return text
  }
  return ''
}

/** One half of an ISO 6709 place, such as `+404251` or `-0740023`, in degrees. */
const degrees = (text: string): number => {
  const digits = text.slice(1)
  // Seconds are there when the minutes are not the last two digits
  const long = digits.length > 5
  const seconds = long ? Number(digits.slice(-2)) : 0
  const minutes = Number(long ? digits.slice(-4, -2) : digits.slice(-2))
  const whole = Number(digits.slice(0, long ? -4 : -2))
  return (text.startsWith('-') ? -1 : 1) * (whole + minutes / 60 + seconds / 3600)
}

/** The city of `timezone` in `table` (`zone.tab`), under any of the names `links` (`tzdata.zi`) gives it. */
export const placeOf = (timezone: string, table: string, links: string): Place | null => {
  const names = new Set([timezone])
  // `L <name> <old name>`: an old name reaches the current one, and from there its other names
  const pairs = [...links.matchAll(/^L (\S+) (\S+)/gm)].map(([, target, alias]) => [target, alias])
  for (const [target, alias] of pairs) if (alias === timezone) names.add(target)
  for (const [target, alias] of pairs) if (names.has(target)) names.add(alias)
  const rows = table.split('\n').flatMap((line) => {
    const [, place, name] = line.startsWith('#') ? [] : line.split('\t')
    const [, latitude, longitude] = /^([+-]\d+)([+-]\d+)$/.exec(place ?? '') ?? []
    return name && latitude ? [{ name, latitude, longitude }] : []
  })
  // Its own name first, as one with several names can span more than one city
  const row = [...names].flatMap((name) => rows.find((entry) => entry.name === name) ?? [])[0]
  if (!row) return null
  return {
    city: (row.name.split('/').at(-1) ?? row.name).replaceAll('_', ' '),
    latitude: degrees(row.latitude),
    longitude: degrees(row.longitude),
  }
}

/** The city of the system's timezone; null for one without a city, such as UTC. */
export async function timezonePlace(): Promise<Place | null> {
  const { timeZone } = new Intl.DateTimeFormat().resolvedOptions()
  const [table, links] = await Promise.all([readZoneFile('zone.tab'), readZoneFile('tzdata.zi')])
  return placeOf(timeZone, table, links)
}

/** Where the sun is followed: the user's `city`, or the timezone's; null when nothing needs it, or no place is known. */
export const sunPlace = (
  { source }: Pick<DayNight, 'source'>,
  city: AppSettings['city'],
): Effect.Effect<GeoPoint | null> => {
  if (source !== 'sun') return Effect.succeed(null)
  return city === null || city === 'timezone' ? Effect.promise(timezonePlace) : Effect.succeed(city)
}

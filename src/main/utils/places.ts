import * as fs from 'node:fs/promises'
import { Schema } from 'effect'
import { Place } from '@wallpaperx/contracts/playlist'
import { timezonePlace } from './timezone'

// Where the user is, for sunrise and sunset: a city they type, from a list the app ships
// (scripts/cities.ts), or the one their internet address is in, looked up when they allow it.

const MOST_SHOWN = 8
/** Answers with the city of the address that asks. No key, and it keeps no log of who did. */
const LOCATE_URL = 'https://get.geojs.io/v1/ip/geo.json'
const LOCATE_TIMEOUT_MS = 8_000

const Located = Schema.Struct({
  city: Schema.NonEmptyString,
  region: Schema.optional(Schema.String),
  country: Schema.optional(Schema.String),
  latitude: Schema.NumberFromString,
  longitude: Schema.NumberFromString,
})

/** Text as cities are found by: lower case, without accents, and only spaces between words. */
export const foldText = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ')
    .trim()
    .normalize('NFC')

/**
 * The cities of `table` that `search` may mean. Those whose name starts with it come first, then
 * those with such a name in another language, then those where every word of it starts one of a
 * name's or of the region's or country's, as in `paris texas`. Each group has the largest first.
 */
export const findPlaces = (search: string, table: string): Place[] => {
  const wanted = foldText(search)
  if (!wanted) return []
  const words = wanted.split(' ')
  const ranks: [string[], string[], string[]] = [[], [], []]
  for (const line of table.split('\n')) {
    const keys = line.slice(line.lastIndexOf('\t') + 1)
    if (keys.startsWith(`|${wanted}`)) ranks[0].push(line)
    else if (keys.includes(`|${wanted}`)) ranks[1].push(line)
    else if (words.every((word) => keys.includes(` ${word}`) || keys.includes(`|${word}`)))
      ranks[2].push(line)
  }
  return ranks
    .flat()
    .slice(0, MOST_SHOWN)
    .map((line) => {
      const [city, area, latitude, longitude] = line.split('\t')
      return { city, area, latitude: Number(latitude), longitude: Number(longitude) }
    })
}

/**
 * The cities `search` may mean, from the list in `file`; for a blank one, the city of the system's
 * timezone, if it has one.
 */
export async function searchPlaces(search: string, file: string): Promise<Place[]> {
  if (search.trim()) return findPlaces(search, await fs.readFile(file, 'utf8'))
  const home = await timezonePlace()
  return home ? [home] : []
}

/** The city of this machine's internet address, which `url` is asked for; null when it is not known. */
export async function locate(url = LOCATE_URL): Promise<Place | null> {
  try {
    const answer = await fetch(url, { signal: AbortSignal.timeout(LOCATE_TIMEOUT_MS) })
    const { city, region, country, latitude, longitude } = Schema.decodeUnknownSync(Located)(
      await answer.json(),
    )
    const area = [region === city ? undefined : region, country].filter(Boolean).join(', ')
    return Schema.decodeUnknownSync(Place)({
      city,
      ...(area && { area }),
      latitude: Math.round(latitude * 100) / 100,
      longitude: Math.round(longitude * 100) / 100,
    })
  } catch {
    return null
  }
}

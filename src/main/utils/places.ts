import * as fs from 'node:fs/promises'
import type { Place } from '@wallpaperx/contracts/playlist'
import { timezonePlace } from './timezone'

// The cities a user can pick for sunrise and sunset, from a list the app ships (scripts/cities.ts),
// so nothing is looked up online.

const MOST_SHOWN = 8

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

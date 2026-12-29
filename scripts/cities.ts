// Writes assets/cities.tsv, the cities a user can pick for sunrise and sunset, from GeoNames'
// list of those with over 15,000 people. The app only reads the file, never GeoNames itself:
//
//   bun scripts/cities.ts <folder>
//
// The folder holds `cities15000.txt` (unzipped) and `admin1CodesASCII.txt`, both from
// https://download.geonames.org/export/dump/. One line a city, largest first:
// name, region and country, latitude, longitude, and what it is found by, its own name first.

import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { foldText } from '../src/main/utils/places.ts'

const [folder] = process.argv.slice(2)
if (!folder) throw new Error('Usage: bun scripts/cities.ts <folder>')

/** Cities this large are also found by their names in other languages, such as `München`. */
const KNOWN_ABROAD = 100_000
/** Parts of a city, and places that are abandoned, historical or destroyed. */
const LEFT_OUT = new Set(['PPLX', 'PPLH', 'PPLQ', 'PPLW'])
/** Longer names are descriptions, such as Jakarta's `New York van Java`. */
const MOST_WORDS = 3

const rows = (name: string) =>
  readFileSync(join(folder, name), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => line.split('\t'))

const regions = new Map(rows('admin1CodesASCII.txt').map(([code, name]) => [code, name]))
const countries = new Intl.DisplayNames('en', { type: 'region' })

const cities = rows('cities15000.txt')
  .filter((row) => !LEFT_OUT.has(row[7]))
  .map(([, name, ascii, others, latitude, longitude, , , country, , admin, , , , people]) => {
    const region = regions.get(`${country}.${admin}`)
    const area = [region === name ? undefined : region, countries.of(country)]
      .filter(Boolean)
      .join(', ')
    const abroad = Number(people) >= KNOWN_ABROAD ? others.split(',').map(foldText) : []
    const keys = new Set([
      foldText(ascii),
      foldText(name),
      ...abroad.filter((key) => key && key.split(' ').length <= MOST_WORDS),
    ])
    return {
      people: Number(people),
      line: [
        name,
        area,
        Number(latitude).toFixed(2),
        Number(longitude).toFixed(2),
        `|${[...keys].join('|')}| ${foldText(area)}`,
      ].join('\t'),
    }
  })
  .toSorted((a, b) => b.people - a.people)

const out = join(import.meta.dirname, '../assets/cities.tsv')
writeFileSync(out, `${cities.map(({ line }) => line).join('\n')}\n`)
console.log(`Wrote ${cities.length} cities to ${out}`)

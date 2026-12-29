import * as path from 'node:path'
import * as fs from 'node:fs'
import { expect, it } from 'vite-plus/test'
import * as http from 'node:http'
import { findPlaces, locate } from './places'

// The list the app ships
const TABLE = fs.readFileSync(path.join(import.meta.dirname, '../../../assets/cities.tsv'), 'utf8')
const first = (search: string) => {
  const [place] = findPlaces(search, TABLE)
  return place && `${place.city}, ${place.area}`
}

it('finds a city as people type it', () => {
  expect(first('new york')).toBe('New York City, New York, United States')
  expect(first('  ZURICH ')).toBe('Zürich, Zurich, Switzerland')
  expect(first('münchen')).toBe('Munich, Bavaria, Germany')
  expect(first('Москва')).toBe('Moscow, Russia')
  expect(first('st louis')).toBe('St. Louis, Missouri, United States')
})

it('tells cities of one name apart by their region or country', () => {
  expect(first('paris')).toBe('Paris, Île-de-France, France')
  expect(first('paris texas')).toBe('Paris, Texas, United States')
  expect(first('Springfield, Illinois')).toBe('Springfield, Illinois, United States')
})

it('puts a city before a larger one that only had its name once', () => {
  expect(first('philadelphia')).toBe('Philadelphia, Pennsylvania, United States')
})

it('says where the city is, and finds nothing for what is no city', () => {
  // London, from https://geohack.toolforge.org: 51.507, -0.128
  expect(findPlaces('london', TABLE)[0]).toMatchObject({
    latitude: expect.closeTo(51.5, 1),
    longitude: expect.closeTo(-0.1, 1),
  })
  for (const text of ['', ' ', '?!', 'qqxxzz']) expect(findPlaces(text, TABLE)).toEqual([])
})

/** What `locate` makes of `body`, answered by a server on this machine. */
const located = async (body: unknown, status = 200) => {
  const server = http.createServer((_request, response) => {
    response.writeHead(status).end(typeof body === 'string' ? body : JSON.stringify(body))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  try {
    return await locate(`http://127.0.0.1:${typeof address === 'object' && address?.port}/`)
  } finally {
    server.close()
  }
}

it('reads the city its address is in', async () => {
  // As https://get.geojs.io/v1/ip/geo.json answers, with numbers as text
  const answer = { country: 'Japan', latitude: '35.6893', longitude: '139.6899', ip: '192.0.2.1' }
  expect(await located({ ...answer, city: 'Shinjuku', region: 'Tokyo' })).toEqual({
    city: 'Shinjuku',
    area: 'Tokyo, Japan',
    latitude: 35.69,
    longitude: 139.69,
  })
  expect(await located({ ...answer, city: 'Tokyo', region: 'Tokyo' })).toMatchObject({
    area: 'Japan',
  })
})

it('finds no city in an answer without one, a refusal, or no answer', async () => {
  expect(await located({ country: 'Japan', latitude: '36', longitude: '138' })).toBeNull()
  expect(await located({ city: 'Nowhere', latitude: 'nil', longitude: 'nil' })).toBeNull()
  expect(await located('<h1>Too many requests</h1>', 429)).toBeNull()
  expect(await locate('http://127.0.0.1:1/')).toBeNull()
})

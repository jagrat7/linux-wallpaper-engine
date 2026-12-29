import * as path from 'node:path'
import * as fs from 'node:fs'
import { expect, it } from 'vite-plus/test'
import { findPlaces } from './places'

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

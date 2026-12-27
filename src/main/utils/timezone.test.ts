import { expect, it } from 'vite-plus/test'
import { placeOf } from './timezone'

// Lines as tzdata ships them
const TABLE = [
  '# comment\twith\ttabs',
  'US\t+404251-0740023\tAmerica/New_York\tEastern (most areas)',
  'IN\t+2232+08822\tAsia/Kolkata',
  'EC\t-0210-07950\tAmerica/Guayaquil\tEcuador (mainland)',
  'NO\t+5955+01045\tEurope/Oslo',
].join('\n')
const LINKS = ['# version', 'L America/New_York US/Eastern', 'L Asia/Kolkata Asia/Calcutta'].join(
  '\n',
)

it('finds the city of a timezone, with and without seconds', () => {
  expect(placeOf('America/New_York', TABLE, LINKS)).toEqual({
    city: 'New York',
    latitude: expect.closeTo(40.7142, 3),
    longitude: expect.closeTo(-74.0064, 3),
  })
  expect(placeOf('America/Guayaquil', TABLE, LINKS)).toMatchObject({
    latitude: expect.closeTo(-2.1667, 3),
    longitude: expect.closeTo(-79.8333, 3),
  })
})

it('knows a timezone by its old names, which is what the system may report', () => {
  expect(placeOf('Asia/Calcutta', TABLE, LINKS)?.city).toBe('Kolkata')
  expect(placeOf('US/Eastern', TABLE, LINKS)?.city).toBe('New York')
})

it('has no place for a timezone without a city, or a machine without the list', () => {
  expect(placeOf('UTC', TABLE, LINKS)).toBeNull()
  expect(placeOf('Europe/Oslo', '', '')).toBeNull()
})

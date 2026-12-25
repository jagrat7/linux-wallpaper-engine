import fc from 'fast-check'
import { describe, expect, it } from 'vite-plus/test'
import { APP_PAGE_ROUTES } from '@wallpaperx/contracts/app'
import { params } from '#test/helpers/arbitraries'
import { pageFromArgv, pageFromLaunchData } from './launch'
describe('pageFromArgv', () => {
  it.each(['installed', 'workshop', 'playlists', 'displays', 'settings'] as const)(
    'reads %s in both flag forms among Electron arguments',
    (page) => {
      expect(pageFromArgv(['electron', '.', '--no-sandbox', '--page', page])).toBe(page)
      expect(pageFromArgv(['wallpaperx', `--page=${page}`, '--enable-features=X'])).toBe(page)
    },
  )

  it.each([
    [],
    ['--page'],
    ['--page='],
    ['--page', 'unknown'],
    ['--page', '/workshop'],
    ['--page', 'constructor'],
    ['--page', "workshop';alert(1)//"],
    ['--', '--page', 'workshop'],
    ['--homepage=workshop'],
  ])('ignores a missing or unknown page in %j', (...argv) => {
    expect(pageFromArgv(argv)).toBeUndefined()
  })

  it('uses the first valid page when the flag is repeated', () => {
    expect(pageFromArgv(['--page=unknown', '--page', 'settings', '--page=workshop'])).toBe(
      'settings',
    )
  })
})

describe('pageFromLaunchData', () => {
  it('reads the page a second launch handed over', () => {
    expect(pageFromLaunchData({ page: 'workshop' })).toBe('workshop')
  })

  it.each([undefined, null, {}, { page: 'constructor' }, { page: '/settings' }, 'settings'])(
    'ignores invalid launch data: %j',
    (data) => {
      expect(pageFromLaunchData(data)).toBeUndefined()
    },
  )
})

// ── Opening a page from the command line ───────────────────────────────────

const PAGES = Object.keys(APP_PAGE_ROUTES).filter(
  (page): page is keyof typeof APP_PAGE_ROUTES => page in APP_PAGE_ROUTES,
)
const otherArg = fc.oneof(
  fc.constantFrom(
    '--no-sandbox',
    '--enable-logging',
    '--v=1',
    'library',
    '--pages',
    '--page-size=3',
  ),
  fc.string({ maxLength: 8 }).filter((arg) => arg !== '--' && !arg.startsWith('--page')),
)

describe('--page', () => {
  it('opens the first known page named before --, in either spelling', () => {
    fc.assert(
      fc.property(
        fc.array(otherArg, { maxLength: 4 }),
        fc.constantFrom(...PAGES),
        fc.boolean(),
        fc.array(
          fc.oneof(
            otherArg,
            fc.constantFrom(...PAGES).map((page) => `--page=${page}`),
          ),
          {
            maxLength: 3,
          },
        ),
        (before, page, joined, after) => {
          const named = joined ? [`--page=${page}`] : ['--page', page]
          expect(pageFromArgv([...before, ...named, ...after])).toBe(page)
          expect(pageFromArgv([...before, '--', ...named])).toBeUndefined()
          expect(pageFromArgv([...before, '--page=nowhere', ...named])).toBe(page)
          expect(pageFromLaunchData({ page })).toBe(page)
        },
      ),
      params(200),
    )
  })

  it('opens nothing for anything that is not a known page', () => {
    fc.assert(
      fc.property(fc.anything(), fc.string(), (data, name) => {
        fc.pre(!(PAGES as string[]).includes(name))
        expect(pageFromLaunchData(data)).toBe(
          typeof data === 'object' &&
            data !== null &&
            'page' in data &&
            (PAGES as unknown[]).includes(data.page)
            ? data.page
            : undefined,
        )
        expect(pageFromArgv(['--page', name])).toBeUndefined()
        expect(pageFromArgv([`--page=${name}`])).toBeUndefined()
      }),
      params(200),
    )
  })
})

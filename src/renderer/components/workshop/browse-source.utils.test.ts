import fc from 'fast-check'
import { describe, expect, it } from 'vite-plus/test'
import { PROVIDER_IDS } from '@wallpaperx/contracts/provider'
import { REMOTE_IDS, type RemoteId } from '@wallpaperx/contracts/remote'
import { params } from '#test/helpers/arbitraries'
import {
  looksForSomething,
  searchOn,
  selectionOn,
  topicsOf,
  type BrowseSearch,
} from './browse-source.utils'

describe('searchOn', () => {
  it('shows the search on the source it was typed for', () => {
    expect(searchOn({ remote: 'dharmx', query: 'forest' }, 'dharmx')).toBe('forest')
  })

  it('starts empty on another source', () => {
    expect(searchOn({ remote: 'dharmx', query: 'forest' }, 'bjarneo')).toBe('')
  })
})

describe('selectionOn', () => {
  const bjarneoItem = { id: 'b1', provider: 'bjarneo' as const }

  it('keeps a wallpaper picked on the shown source', () => {
    expect(selectionOn(bjarneoItem, 'bjarneo')).toBe(bjarneoItem)
  })

  it("drops a wallpaper picked on another source, so its Download cannot ask this source's remote", () => {
    expect(selectionOn(bjarneoItem, 'dharmx')).toBeNull()
  })

  it('is empty with nothing picked', () => {
    expect(selectionOn(null, 'steam')).toBeNull()
  })
})

describe('topicsOf', () => {
  it('makes a tag or a search of every section that is not a sort', () => {
    const tags = {
      key: 'tags',
      label: 'Tags',
      options: [{ label: 'Pixel Art', value: 'Pixel art' }],
    }
    const topics = topicsOf({
      sorts: [],
      filters: [tags],
      sections: [
        { id: 'trending', title: 'Trending', query: { sort: 'trend' } },
        { id: 'pixel', title: 'Pixel Art', query: { filters: { category: ['Pixel art'] } } },
        { id: 'nature', title: 'Nature', query: { search: 'nature' } },
      ],
    })
    expect(topics.map(({ pick }) => pick)).toEqual([
      { field: tags, value: 'Pixel art' },
      { search: 'nature' },
    ])
  })
})

describe('looksForSomething', () => {
  it('leaves the home view for a tag or a colour, not for a type or a rating', () => {
    expect(looksForSomething({ type: ['video'], ageRating: ['g'], tags: [] })).toBe(false)
    expect(looksForSomething({ ageRating: ['g'], tags: ['Anime'] })).toBe(true)
    expect(looksForSomething({ color: ['990000'] })).toBe(true)
  })
})

// ── One search box and one selection across Browse's sources ───────────────

type BrowseStep =
  | { kind: 'type'; query: string }
  /** A source picked from the dropdown. */
  | { kind: 'pick'; remote: RemoteId }
  /** Back, forward or a link reaching another source's page, past the dropdown. */
  | { kind: 'go'; remote: RemoteId }
  | { kind: 'select'; provider: (typeof PROVIDER_IDS)[number] }

const anyRemote = fc.constantFrom(...REMOTE_IDS)
const browseStep: fc.Arbitrary<BrowseStep> = fc.oneof(
  fc.string({ maxLength: 6 }).map((query) => ({ kind: 'type' as const, query })),
  anyRemote.map((remote) => ({ kind: 'pick' as const, remote })),
  anyRemote.map((remote) => ({ kind: 'go' as const, remote })),
  fc.constantFrom(...PROVIDER_IDS).map((provider) => ({ kind: 'select' as const, provider })),
)

describe('Browse across sources', () => {
  it('shows a search and a selection only on the source they were made on, never on another', () => {
    fc.assert(
      fc.property(fc.array(browseStep, { maxLength: 20 }), (steps) => {
        // The app's state: one search for every source, one selection, the page shown
        let search: BrowseSearch = { remote: 'steam', query: '' }
        let selected: { id: string; provider: (typeof PROVIDER_IDS)[number] } | null = null
        let shown: RemoteId = 'steam'
        const done: (BrowseStep & { on: RemoteId })[] = []

        for (const [index, step] of steps.entries()) {
          if (step.kind === 'type') search = { remote: shown, query: step.query }
          if (step.kind === 'pick') {
            search = { remote: step.remote, query: '' }
            shown = step.remote
          }
          if (step.kind === 'go') shown = step.remote
          if (step.kind === 'select') selected = { id: String(index), provider: step.provider }
          done.push({ ...step, on: shown })

          // The box shows the last text typed, if it was typed on this page and no
          // source was picked since
          const lastTyping = done.findLast(({ kind }) => kind === 'type' || kind === 'pick')
          expect(searchOn(search, shown)).toBe(
            lastTyping?.kind === 'type' && lastTyping.on === shown ? lastTyping.query : '',
          )
          // The details show the last wallpaper picked, only on its own source's page,
          // so a download never asks the wrong remote
          const picked = selectionOn(selected, shown)
          expect(picked).toBe(selected?.provider === shown ? selected : null)
        }
      }),
      params(200),
    )
  })
})

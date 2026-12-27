// What `steamworks.js` resolves to in `vp test` (see `test.alias` in vite.config.mts).
// The real package is a native client of the Steam app on this machine, so a test
// that loaded it could browse, subscribe and download as the user. This one is a
// Steam Workshop held in memory: a test fills `fakeSteam` with items and says
// whether Steam is running, and reads back what the app asked of it.

/** One Workshop item, as `getAllItems` returns it. */
export interface FakeWorkshopItem {
  publishedFileId: bigint
  title: string
  owner: { steamId64: bigint }
  tags: string[]
  previewUrl: string
}

export interface FakeSteam {
  /** Whether `init` connects, as it does only while the Steam app runs. */
  running: boolean
  items: FakeWorkshopItem[]
  /** How often `init` was called; the app must call it at most once per process. */
  inits: number
  /** Every subscribe, unsubscribe and download, in order, by item id. */
  calls: { call: 'subscribe' | 'unsubscribe' | 'download'; id: string }[]
  /** Bytes downloaded so far and in all, by item id; none once a download is done. */
  downloads: Map<string, { current: bigint; total: bigint }>
  /** Steam's EItemState bits, by item id. */
  states: Map<string, number>
}

/** Steam returns this many items per page. */
export const STEAM_PAGE_SIZE = 50

const blank = (): FakeSteam => ({
  running: false,
  items: [],
  inits: 0,
  calls: [],
  downloads: new Map(),
  states: new Map(),
})

// On globalThis, so the copy a test imports and the one the app's fresh modules load share it
declare global {
  var fakeSteamState: FakeSteam | undefined
}

/** The fake Steam every copy of this module shares. */
export const fakeSteam = (): FakeSteam => (globalThis.fakeSteamState ??= blank())

/** Forget every item, call and download, with Steam not running. */
export const resetFakeSteam = (): FakeSteam => (globalThis.fakeSteamState = blank())

const workshop = {
  async getAllItems(
    page: number,
    _queryType: number,
    _itemType: number,
    _creatorAppId: number,
    _consumerAppId: number,
    details?: { searchText?: string; requiredTags?: string[] },
  ) {
    const steam = fakeSteam()
    if (!steam.running) throw new Error('Steam is not running')
    const search = details?.searchText?.toLowerCase()
    const matching = steam.items.filter(
      (item) =>
        (details?.requiredTags ?? []).every((tag) => item.tags.includes(tag)) &&
        (!search || item.title.toLowerCase().includes(search)),
    )
    // Steam refuses a page past the end of a query
    if (page > 1 && (page - 1) * STEAM_PAGE_SIZE >= matching.length) {
      throw new Error('Invalid parameter')
    }
    const items = matching.slice((page - 1) * STEAM_PAGE_SIZE, page * STEAM_PAGE_SIZE)
    return {
      items,
      returnedResults: items.length,
      totalResults: matching.length,
      wasCached: false,
    }
  },
  async subscribe(id: bigint) {
    fakeSteam().calls.push({ call: 'subscribe', id: id.toString() })
  },
  async unsubscribe(id: bigint) {
    fakeSteam().calls.push({ call: 'unsubscribe', id: id.toString() })
  },
  download(id: bigint, _highPriority: boolean) {
    fakeSteam().calls.push({ call: 'download', id: id.toString() })
    return true
  },
  downloadInfo: (id: bigint) => fakeSteam().downloads.get(id.toString()) ?? null,
  state: (id: bigint) => fakeSteam().states.get(id.toString()) ?? 0,
}

export const init = (_appId?: number) => {
  const steam = fakeSteam()
  steam.inits++
  if (!steam.running) throw new Error('Steam is not running')
  return { workshop }
}

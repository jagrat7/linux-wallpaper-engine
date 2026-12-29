import { vi } from 'vite-plus/test'

// Steam's public pages that say who published a Workshop item. `fetch` is stubbed in the test
// process, so nothing leaves the machine.

const CREATOR = '76561198000000000'

/** Answers for the authors of Workshop items by id; any other request fails. */
export function startFakeSteamProfiles(authors: Record<string, string>) {
  const realFetch = globalThis.fetch
  let author = ''
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input)
    if (url.hostname === 'api.steampowered.com' && init?.body instanceof URLSearchParams) {
      author = authors[init.body.get('publishedfileids[0]') ?? ''] ?? ''
      const details = author ? [{ creator: CREATOR }] : [{ result: 9 }]
      return Response.json({ response: { publishedfiledetails: details } })
    }
    if (url.pathname === `/profiles/${CREATOR}`) {
      return new Response(`<profile><steamID><![CDATA[${author}]]></steamID></profile>`)
    }
    throw new TypeError(`fetch failed: ${url.hostname} is not reachable in tests`)
  })
  return { stop: () => vi.stubGlobal('fetch', realFetch) }
}

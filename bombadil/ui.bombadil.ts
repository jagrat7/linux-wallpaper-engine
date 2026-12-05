import { always, eventually } from '@antithesishq/bombadil'
import { isAction } from '@antithesishq/bombadil/actions'
import { extract, type ActionTemplate } from '@antithesishq/bombadil/browser'
import { defaultActions } from '@antithesishq/bombadil/browser/defaults'

// The UI checks of docs/testing.md. Bombadil bundles this file itself, outside Node and
// Bun, so it imports only from @antithesishq/bombadil.

export {
  noUncaughtExceptions,
  noUnhandledPromiseRejections,
  noConsoleErrors,
} from '@antithesishq/bombadil/browser/defaults'

// The second sidebar page is renamed Browse in #186, so only these four are named
const STABLE_PAGES = ['Installed', 'Playlists', 'Displays', 'Settings']
const SIDEBAR_PAGES = 5

const ROUTES = [
  '/',
  '/workshop',
  '/playlists',
  '/playlists/',
  '/playlists/editor',
  '/displays',
  '/settings',
]

const LEAVES_THE_MACHINE =
  /^(update now|restart to update|try again|view release|install|reinstall|uninstall|update|unsubscribe|download|open in steam|copy)\b/i

const ui = extract((state) => {
  const doc = state.document
  const buttons = [...doc.querySelectorAll('[data-sidebar="menu-button"]')]
  const labels = buttons.map((button) => button.textContent?.trim() ?? '')
  const routerErrorScreen = [...doc.querySelectorAll('strong, p')].some((element) => {
    const text = element.textContent?.trim() ?? ''
    return text.startsWith('Something went wrong') || text === 'Not Found'
  })
  const reactUnmounted =
    doc.readyState === 'complete' && (doc.getElementById('root')?.childElementCount ?? 1) === 0
  const active = buttons
    .filter((button) => button.getAttribute('data-active') === 'true')
    .map((button) => button.textContent?.trim() ?? '')
  return {
    mounted: buttons.length > 0,
    active,
    route: decodeURI(state.window.location.hash.replace(/^#/, '').split('?')[0] || '/'),
    menuButtons: buttons.length,
    stablePages: STABLE_PAGES.every((page) => labels.includes(page)),
    hasMain: doc.querySelector('main') !== null,
    h1s: doc.querySelectorAll('main h1').length,
    crashed: routerErrorScreen || reactUnmounted,
  }
})

const shellOk = () =>
  ui.current.menuButtons === SIDEBAR_PAGES && ui.current.stablePages && ui.current.hasMain

/** After any action, the sidebar with its five pages and the page area are back within 10 s. */
export const shellRendersAfterEveryAction = always(eventually(shellOk).within(10, 'seconds'))

/** The window only ever shows one of the app's own pages. */
export const routeIsKnown = always(() => !ui.current.mounted || ROUTES.includes(ui.current.route))

const PAGE_OF_ROUTE: Record<string, string> = {
  '/': 'Installed',
  '/playlists': 'Playlists',
  '/displays': 'Displays',
  '/settings': 'Settings',
}

/** The sidebar highlights one page at most, and on a stable page it is that page. */
export const sidebarHighlightsCurrentPage = always(() => {
  const { mounted, route, active } = ui.current
  const page = PAGE_OF_ROUTE[route]
  return !mounted || (active.length <= 1 && (page === undefined || active[0] === page))
})

/** A page has one title at most. */
export const atMostOneHeading = always(() => ui.current.h1s <= 1)

/** No router error or not-found screen, and React never unmounts the whole app. */
export const noRouterErrorScreen = always(() => !ui.current.crashed)

const label = (action: ActionTemplate): string => {
  if (!isAction(action, 'Click') && !isAction(action, 'DoubleClick')) return ''
  const { fingerprint } = 'Click' in action ? action.Click : action.DoubleClick
  return (fingerprint.accessibleName ?? fingerprint.textContent ?? '').trim()
}

/** Bombadil's default clicks, typing, scrolling and navigation, without the updater, Steam, installers or the clipboard. */
export const explore = defaultActions.filter((action) => !LEAVES_THE_MACHINE.test(label(action)))

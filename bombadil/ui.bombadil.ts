import { always, eventually, next } from '@antithesishq/bombadil'
import { actions, isAction } from '@antithesishq/bombadil/actions'
import { extract, type ActionTemplate } from '@antithesishq/bombadil/browser'
import { defaultActions } from '@antithesishq/bombadil/browser/defaults'

// The UI checks of docs/testing.md. Bombadil bundles this file itself, outside Node and
// Bun, so it imports only from @antithesishq/bombadil.

export {
  noUncaughtExceptions,
  noUnhandledPromiseRejections,
  noConsoleErrors,
} from '@antithesishq/bombadil/browser/defaults'

const STABLE_PAGES = ['Installed', 'Browse', 'Create', 'Playlists', 'Displays', 'Settings']
const BAR_PAGES = 6

// Browse's sources, in the order its menu lists them, and the providers in Settings
const SOURCES = ['Steam Wallpaper Engine', 'Wallhaven', 'dharmx', 'bjarneo']
const PROVIDERS = 5

const ROUTES = [
  '/',
  '/workshop',
  '/create',
  '/create/',
  '/create/editor',
  '/playlists',
  '/playlists/',
  '/playlists/editor',
  '/displays',
  '/settings',
]

const LEAVES_THE_MACHINE =
  /^(update now|restart to update|try again|view release|install|reinstall|uninstall|update|unsubscribe|download|open in steam|copy|how to install)\b/i

const ui = extract((state) => {
  const doc = state.document
  const buttons = [...doc.querySelectorAll('nav[aria-label="Pages"] button')]
  const labels = buttons.map((button) => button.getAttribute('aria-label') ?? '')
  const routerErrorScreen = [...doc.querySelectorAll('strong, p')].some((element) => {
    const text = element.textContent?.trim() ?? ''
    return text.startsWith('Something went wrong') || text === 'Not Found'
  })
  const reactUnmounted =
    doc.readyState === 'complete' && (doc.getElementById('root')?.childElementCount ?? 1) === 0
  const active = buttons
    .filter((button) => button.getAttribute('aria-current') === 'page')
    .map((button) => button.getAttribute('aria-label') ?? '')
  // Browse's source, from its menu button, and its search box, which render together
  const sourceButton = doc.querySelector('main button[aria-label^="Provider: "]')
  const search = doc.querySelector<HTMLInputElement>('main input[placeholder^="Search "]')
  const menuItems = [...doc.querySelectorAll('[role="menu"] [role="menuitem"]')].map(
    (item) => item.textContent?.trim() ?? '',
  )
  const providerRows = [...doc.querySelectorAll('#providers div.justify-between')]
  return {
    mounted: buttons.length > 0,
    active,
    route: decodeURI(state.window.location.hash.replace(/^#/, '').split('?')[0] || '/'),
    menuButtons: buttons.length,
    stablePages: STABLE_PAGES.every((page) => labels.includes(page)),
    hasMain: doc.querySelector('main') !== null,
    leavesEditor: [...doc.querySelectorAll('main button')].some(
      (button) =>
        (button.getAttribute('aria-label') ?? button.textContent?.trim()) === 'All projects',
    ),
    h1s: doc.querySelectorAll('main h1').length,
    crashed: routerErrorScreen || reactUnmounted,
    source: sourceButton?.getAttribute('aria-label')?.slice('Provider: '.length) ?? null,
    search: sourceButton ? (search?.value ?? null) : null,
    // The open menu's items when it is Browse's source menu
    sourceMenu: menuItems.includes(SOURCES[0]) && menuItems.includes(SOURCES[1]) ? menuItems : null,
    providerRows: providerRows.length,
    // The buttons in each provider row: Configure, Install, Update, Cancel and the rest
    rowButtons: providerRows.map((row) => row.querySelectorAll(':scope > div button').length),
  }
})

// The project editor fills the window, with a way back to the projects instead of the bottom bar
const shellOk = () =>
  ui.current.hasMain &&
  (ui.current.route === '/create/editor'
    ? ui.current.leavesEditor
    : ui.current.menuButtons === BAR_PAGES && ui.current.stablePages)

/** After any action, the page area and a way to the other pages are back within 10 s. */
export const shellRendersAfterEveryAction = always(eventually(shellOk).within(10, 'seconds'))

/** The window only ever shows one of the app's own pages. */
export const routeIsKnown = always(() => !ui.current.mounted || ROUTES.includes(ui.current.route))

const PAGE_OF_ROUTE: Record<string, string> = {
  '/': 'Installed',
  '/workshop': 'Browse',
  '/create': 'Create',
  '/playlists': 'Playlists',
  '/displays': 'Displays',
  '/settings': 'Settings',
}

/** The bottom bar highlights one page at most, and on a stable page it is that page. */
export const barHighlightsCurrentPage = always(() => {
  const { mounted, route, active } = ui.current
  const page = PAGE_OF_ROUTE[route]
  return !mounted || (active.length <= 1 && (page === undefined || active[0] === page))
})

/** A page has one title at most. */
export const atMostOneHeading = always(() => ui.current.h1s <= 1)

/** No router error or not-found screen, and React never unmounts the whole app. */
export const noRouterErrorScreen = always(() => !ui.current.crashed)

/** Browse's source menu lists its four sources, in order, and only them. */
export const browseListsItsSources = always(
  () => ui.current.sourceMenu === null || ui.current.sourceMenu.join('|') === SOURCES.join('|'),
)

/**
 * A search typed on one source is never shown on another: right after Browse
 * shows a different source, by its menu, the bottom bar or Back, the box is empty.
 */
export const newSourceStartsWithNoSearch = always(() => {
  const before = ui.current.source
  return next(() => {
    const { source, search } = ui.current
    return before === null || source === null || source === before || search === ''
  })
})

/** Settings lists every provider once it has loaded them, each with one button. */
export const providersHaveOneButtonEach = always(
  () =>
    (ui.current.providerRows === 0 || ui.current.providerRows === PROVIDERS) &&
    ui.current.rowButtons.every((count) => count === 1),
)

const label = (action: ActionTemplate): string => {
  if (!isAction(action, 'Click') && !isAction(action, 'DoubleClick')) return ''
  const { fingerprint } = 'Click' in action ? action.Click : action.DoubleClick
  return (fingerprint.accessibleName ?? fingerprint.textContent ?? '').trim()
}

/**
 * Bombadil's default clicks, typing, scrolling and navigation, without the updater,
 * Steam, installers, install docs or the clipboard. Wallhaven, dharmx and bjarneo stay
 * clickable: the runner refuses every request off the machine, so they can't be reached.
 */
export const explore = defaultActions.filter((action) => !LEAVES_THE_MACHINE.test(label(action)))

/**
 * The defaults wait only once in a row, so a page still blank after a reload would leave
 * nothing to do and end the run. `shellRendersAfterEveryAction` bounds how long it may stay so.
 */
export const waitWhileBlank = actions<ActionTemplate>(() => (ui.current.mounted ? [] : ['Wait']))

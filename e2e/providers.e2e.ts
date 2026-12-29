import { expect } from 'e2e'
import { test } from './fixture.ts'

// Settings → Providers: a row for every provider, and Browse's sources. The
// network is refused, so Wallhaven, dharmx and bjarneo can't be reached.

const PROVIDERS = [
  'Steam Wallpaper Engine',
  'Wallhaven',
  'dharmx',
  'bjarneo',
  'Local folders',
  'Desktop themes',
]
const SOURCES = PROVIDERS.slice(0, 4)

test('lists every provider with Configure, and nothing to install', async ({
  screen,
  electron,
}) => {
  await screen.getByRole('button', 'Settings', { exact: true }).tap()
  const rows = electron.locator('#providers div.justify-between')
  await expect(rows).toHaveCount(PROVIDERS.length)
  // Ready ones first, then Local folders, which has no folders yet, and the desktop's themes, which has none
  const texts = await rows.allTextContents()
  expect(texts.map((text) => PROVIDERS.find((label) => text.startsWith(label)))).toEqual(PROVIDERS)
  await expect(rows.filter({ hasText: 'Local folders' })).toContainText('No folders added yet')
  for (const label of PROVIDERS) {
    const row = rows.filter({ hasText: label })
    await expect(row.getByRole('button')).toHaveCount(1)
    await expect(row.getByRole('button', `Configure ${label}`)).toBeVisible()
  }

  await rows.getByRole('button', 'Configure Wallhaven').tap()
  const dialog = screen.getByRole('dialog')
  await expect(dialog.getByRole('heading', 'Wallhaven')).toBeVisible()
  await expect(dialog).toContainText('Wallpapers')
  await expect(dialog.getByRole('combobox')).toHaveCount(0)
})

test('Browse lists its four sources, and a source starts with no search', async ({
  screen,
  machine,
}) => {
  await screen.getByRole('button', 'Browse', { exact: true }).tap()
  await expect(screen.getByRole('heading', 'Browse')).toBeVisible()
  await expect(screen.getByRole('button', 'Provider: Steam Wallpaper Engine')).toBeVisible()
  // No Steam client on this machine
  await expect(screen.getByText('Steam client not found')).toBeVisible({ timeout: 20_000 })

  await screen.getByRole('textbox', 'Search workshop...').fill('forest')
  await screen.getByRole('button', 'Provider: Steam Wallpaper Engine').tap()
  const items = screen.getByRole('menuitem')
  await expect(items).toHaveCount(4)
  expect(await items.allTextContents()).toEqual(SOURCES)
  await screen.getByRole('menuitem', 'Wallhaven').tap()

  await expect(screen.getByRole('button', 'Provider: Wallhaven')).toBeVisible()
  const wallhavenSearch = screen.getByRole('textbox', 'Search Wallhaven...')
  await expect(wallhavenSearch).toHaveValue('')
  // The proxy refused it, as every request off the machine
  await expect(screen.getByText("Wallhaven can't be reached")).toBeVisible({ timeout: 20_000 })
  expect(machine.refused()).toContain('wallhaven.cc:443')

  await wallhavenSearch.fill('lake')
  await screen.getByRole('button', 'Provider: Wallhaven').tap()
  await screen.getByRole('menuitem', 'dharmx').tap()
  await expect(screen.getByRole('textbox', 'Search dharmx...')).toHaveValue('')
  await screen.getByRole('button', 'Provider: dharmx').tap()
  await screen.getByRole('menuitem', 'Steam Wallpaper Engine').tap()
  await expect(screen.getByRole('textbox', 'Search workshop...')).toHaveValue('')
})

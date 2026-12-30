import { expect } from 'e2e'
import { test } from './fixture.ts'

// Settings → Providers: a row for every provider, and Browse's sources. The
// network is refused, so Wallhaven, dharmx and bjarneo can't be reached.

const PROVIDERS = ['Steam Wallpaper Engine', 'Wallhaven', 'dharmx', 'bjarneo', 'Local folders']
const SOURCES = PROVIDERS.slice(0, 4)

test('lists every provider with Configure, and nothing to install', async ({
  screen,
  electron,
}) => {
  await screen.getByRole('button', 'Settings', { exact: true }).tap()
  const rows = electron.locator('#providers div.justify-between')
  await expect(rows).toHaveCount(5)
  // Ready ones first, then Local folders, which has no folders yet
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
  const sources = screen.getByRole('group', 'Source')
  // Steam's name ends in ", start Steam" while it is closed
  const source = (label: string) => sources.getByRole('button', new RegExp(`^${label}`))
  await expect(sources.getByRole('button')).toHaveCount(SOURCES.length)
  for (const label of SOURCES) await expect(source(label)).toBeVisible()

  // No Steam client on this machine, so Browse opens on Wallhaven, which the proxy refuses
  await expect(source('Wallhaven')).toHaveAttribute('aria-pressed', 'true', { timeout: 20_000 })
  await expect(screen.getByText("Wallhaven can't be reached")).toBeVisible({ timeout: 20_000 })
  expect(machine.refused()).toContain('wallhaven.cc:443')

  await screen.getByRole('textbox', 'Search Wallhaven...').fill('lake')
  await source('dharmx').tap()
  await expect(source('dharmx')).toHaveAttribute('aria-pressed', 'true')
  const dharmxSearch = screen.getByRole('textbox', 'Search dharmx...')
  await expect(dharmxSearch).toHaveValue('')

  await dharmxSearch.fill('forest')
  await source('Steam Wallpaper Engine').tap()
  await expect(screen.getByText('Steam client not found')).toBeVisible()
  await expect(screen.getByRole('textbox', 'Search workshop...')).toHaveValue('')
})

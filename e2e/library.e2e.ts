import { expect } from 'e2e'
import { SAMPLE_WALLPAPERS, detailsPanel, openDetails, settingRow, test } from './fixture.ts'

const [aurora, neon, lanterns] = SAMPLE_WALLPAPERS

test('lists, searches and opens the installed wallpapers', async ({ screen, electron }) => {
  for (const { title } of SAMPLE_WALLPAPERS) {
    await expect(screen.getByRole('heading', title, { level: 3 })).toBeVisible()
  }

  const search = screen.getByRole('textbox', 'Search wallpapers...')
  await search.fill('harbor')
  await expect(screen.getByRole('heading', neon.title, { level: 3 })).toBeVisible()
  await expect(screen.getByRole('heading', aurora.title, { level: 3 })).toBeHidden()
  await expect(screen.getByRole('heading', lanterns.title, { level: 3 })).toBeHidden()
  await search.fill('')
  await expect(screen.getByRole('heading', lanterns.title, { level: 3 })).toBeVisible()

  await openDetails({ screen, electron }, aurora)
  const panel = detailsPanel({ electron })
  await expect(panel.getByRole('button', /^Apply/)).toBeEnabled()
  await expect(panel).toContainText('Landscape')
  // The custom properties of its project.json, with their authored defaults
  await expect(settingRow({ electron }, 'Show clock', '#wallpaper-details')).toBeVisible()
  await expect(
    settingRow({ electron }, 'Show clock', '#wallpaper-details').getByRole('switch'),
  ).toBeChecked()
  await expect(settingRow({ electron }, 'Snow speed', '#wallpaper-details')).toBeVisible()
})

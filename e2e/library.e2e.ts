import * as fs from 'node:fs'
import * as path from 'node:path'
import { expect } from 'e2e'
import {
  SAMPLE_WALLPAPERS,
  detailsPanel,
  machineTest,
  openDetails,
  openPicture,
  settingRow,
  test,
} from './fixture.ts'

const [aurora, neon, lanterns] = SAMPLE_WALLPAPERS

test('lists, searches and opens the installed wallpapers', async ({ screen, electron }) => {
  for (const { title } of SAMPLE_WALLPAPERS) {
    await expect(screen.getByRole('heading', title, { level: 3 })).toBeVisible()
  }

  const search = screen.getByRole('textbox', 'Search wallpapers...')
  // A typed # opens the tags and plain text closes them, which must leave the search focused
  await search.tap()
  const filters = screen.getByRole('dialog', 'Filters')
  await expect(filters).toHaveCount(0)
  await electron.keyboard.type('#')
  await expect(filters).toBeVisible()
  await electron.keyboard.press('Backspace')
  await electron.keyboard.type('h')
  await expect(filters).toHaveCount(0)
  await expect(search).toBeFocused()
  await search.fill('harbor')
  await expect(screen.getByRole('heading', neon.title, { level: 3 })).toBeVisible()
  await expect(screen.getByRole('heading', aurora.title, { level: 3 })).toBeHidden()
  await expect(screen.getByRole('heading', lanterns.title, { level: 3 })).toBeHidden()
  await search.fill('')
  await expect(screen.getByRole('heading', lanterns.title, { level: 3 })).toBeVisible()

  await openDetails({ screen, electron }, aurora)
  const panel = detailsPanel({ electron })
  await expect(openPicture({ electron }, aurora).getByRole('button', /^Apply/)).toBeEnabled()
  await expect(panel).toContainText('Landscape')
  // The custom properties of its project.json, with their authored defaults
  await expect(settingRow({ electron }, 'Show clock', '#wallpaper-details')).toBeVisible()
  await expect(
    settingRow({ electron }, 'Show clock', '#wallpaper-details').getByRole('switch'),
  ).toBeChecked()
  await expect(settingRow({ electron }, 'Snow speed', '#wallpaper-details')).toBeVisible()
})

const BLINKING_GIF = Buffer.from(
  'R0lGODlhCAAIAPAAAP8AAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQACgAAACwAAAAACAAIAAACB4SPqcvtXQAAIfkEAAoAAAAsAAAAAAgACACAAAD/AAAAAgeEj6nL7V0AADs=',
  'base64',
)

const previewTest = machineTest({}, (env) => {
  const setPreview = (wallpaper: (typeof SAMPLE_WALLPAPERS)[number], bytes: Buffer) => {
    const folder = env.steam.folderOf(wallpaper)
    const projectFile = path.join(folder, 'project.json')
    const project = JSON.parse(fs.readFileSync(projectFile, 'utf8'))
    fs.writeFileSync(path.join(folder, 'preview.gif'), bytes)
    fs.writeFileSync(projectFile, JSON.stringify({ ...project, preview: 'preview.gif' }))
  }
  setPreview(aurora, BLINKING_GIF)
  setPreview(neon, Buffer.from('not an image'))
})

previewTest(
  'keeps an animated preview still until its card is hovered or focused',
  async ({ screen, electron }) => {
    const preview = (title: string) => electron.locator(`main img[alt="${title}"]`)
    const card = screen.getByRole('button', aurora.title, { exact: true })
    const still = /^data:image\/webp/
    const original = /^local-file:.*preview\.gif$/

    await expect(preview(aurora.title)).toHaveAttribute('src', still)
    // A picture that does not load gives way to the wallpaper's name
    await expect(
      electron.locator(`main .cv-auto:has(button[aria-label="${neon.title}"]) span[dir="auto"]`),
    ).toHaveText(neon.title)
    await expect(preview(neon.title)).toHaveCount(0)

    await card.hover()
    await expect(preview(aurora.title)).toHaveAttribute('src', original)
    await screen.getByRole('textbox', 'Search wallpapers...').hover()
    await expect(preview(aurora.title)).toHaveAttribute('src', still)

    await card.press('Enter')
    const picture = openPicture({ electron }, aurora)
    await expect(picture).toBeFocused()
    await expect(
      electron.locator(`main [role="group"][aria-label="${aurora.title}"] img`),
    ).toHaveAttribute('src', original)
    await picture.getByRole('button', 'Close').press('Enter')
    await expect(card).toBeFocused()
    await expect(preview(aurora.title)).toHaveAttribute('src', original)
  },
)

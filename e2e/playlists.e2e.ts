import * as fs from 'node:fs'
import { expect } from 'e2e'
import { SAMPLE_WALLPAPERS, flagValue, isAlive, test } from './fixture.ts'

const [aurora, neon] = SAMPLE_WALLPAPERS
const NAME = 'Evening rotation'

test('creates, applies and deletes a playlist', async ({ app, screen, electron, machine }) => {
  await screen.getByRole('button', 'Playlists').tap()
  await screen.getByRole('button', 'New Playlist').tap()
  await expect(screen.getByRole('heading', 'New Playlist')).toBeVisible()
  await screen.getByRole('textbox', 'Playlist Name').fill(NAME)
  await screen.getByRole('heading', aurora.title, { level: 3 }).tap()
  await screen.getByRole('heading', neon.title, { level: 3 }).tap()
  await screen.getByRole('button', 'Save Playlist').tap()

  const row = screen.getByRole('heading', NAME)
  await expect(row).toBeVisible()
  const items = () =>
    machine.sql(
      `SELECT i.wallpaper_id FROM playlist_items i JOIN playlists p ON p.id = i.playlist_id
       WHERE p.name = ? ORDER BY i.position`,
      NAME,
    )
  await expect
    .poll(() => items().map(({ wallpaper_id }) => String(wallpaper_id).split(':').at(-1)))
    .toEqual([aurora.id, neon.id])
  // It survives a relaunch
  await app.restart()
  await screen.getByRole('button', 'Playlists').tap()
  await expect(row).toBeVisible()

  // The row's first menu button is the Apply chevron, the second its actions
  const menus = electron.locator('main button[aria-haspopup="menu"]')
  await menus.nth(0).tap()
  await screen.getByRole('menuitem', new RegExp(`^${machine.screenA}`)).tap()
  await expect.poll(() => machine.backendsOn(machine.screenA)).toHaveLength(1)
  const shown = () => flagValue(machine.backendsOn(machine.screenA)[0]?.args ?? [], '--bg')
  expect(shown()).toBe(machine.folderOf(aurora))

  const footer = screen.getByRole('contentinfo')
  await expect(footer.getByRole('button', NAME)).toBeVisible()
  await expect(footer.getByRole('button', aurora.title)).toBeVisible()
  await expect
    .poll(() => machine.sql('SELECT playlist_id FROM screen_state'))
    .toEqual([{ playlist_id: expect.any(String) }])

  // Next shows the next wallpaper at once, with one backend, and pausing holds it
  await footer.getByRole('button', 'Next wallpaper').tap()
  await expect.poll(shown).toBe(machine.folderOf(neon))
  await expect(footer.getByRole('button', neon.title)).toBeVisible()
  expect(machine.backendsOn(machine.screenA)).toHaveLength(1)
  const rotation = () => machine.sql('SELECT phase, position FROM playlist_rotations')
  await expect.poll(rotation).toEqual([{ phase: 'waiting', position: 1 }])
  await footer.getByRole('button', 'Pause wallpaper').tap()
  await expect.poll(rotation).toEqual([{ phase: 'paused', position: 1 }])
  await footer.getByRole('button', 'Resume wallpaper').tap()
  await expect.poll(rotation).toEqual([{ phase: 'waiting', position: 1 }])
  // The app plays it itself, so Wallpaper Engine's config is never written
  expect(fs.existsSync(machine.env.steam.configPath)).toBe(false)

  const [backend] = machine.backendsOn(machine.screenA)
  await footer.getByRole('button', 'Stop wallpaper').tap()
  await expect.poll(() => isAlive(backend?.pid ?? 0)).toBe(false)
  await expect(footer).toContainText('No active wallpaper')
  await expect.poll(rotation).toEqual([])

  await menus.nth(1).tap()
  await screen.getByRole('menuitem', 'Delete').tap()
  await expect(row).toBeHidden()
  await expect.poll(() => machine.sql('SELECT * FROM playlists')).toEqual([])
  await expect.poll(items).toEqual([])
})

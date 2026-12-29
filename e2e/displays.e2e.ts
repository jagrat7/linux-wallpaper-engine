import * as fs from 'node:fs'
import * as path from 'node:path'
import { expect } from 'e2e'
import type { AppSettings } from '@wallpaperx/contracts/app'
import { SAMPLE_WALLPAPERS, flagValue, machineTest, test } from './fixture.ts'

import { liveDaemons } from '../test/helpers/fake-commands.ts'
const [aurora, neon] = SAMPLE_WALLPAPERS

test('picks, pauses and stops wallpapers per display and on all of them', async ({
  screen,
  electron,
  machine,
}) => {
  const map = screen.getByRole('group', 'Monitor layout')
  const main = electron.locator('main')
  const pick = async (title: string) => {
    await main.getByRole('button', 'Choose wallpaper').tap()
    const dialog = screen.getByRole('dialog', 'Choose a wallpaper')
    await dialog.getByRole('heading', title, { level: 3 }).tap()
    await expect(dialog).not.toBeVisible()
  }
  const shown = (name: string) =>
    machine.backendsOn(name).map(({ args, stopped }) => [flagValue(args, '--bg'), stopped])

  await screen.getByRole('button', 'Displays').tap()

  // The primary display is selected first
  await pick(aurora.title)
  await expect.poll(() => shown(machine.screenA)).toEqual([[machine.folderOf(aurora), false]])
  expect(shown(machine.screenB)).toEqual([])

  await map.getByRole('button', new RegExp(`^${machine.screenB}`)).tap()
  await pick(neon.title)
  await expect.poll(() => shown(machine.screenB)).toEqual([[machine.folderOf(neon), false]])

  // Only the selected display pauses
  await main.getByRole('button', 'Pause').tap()
  await expect(map.getByRole('button', `${machine.screenB}, ${neon.title}, paused`)).toBeVisible()
  await expect.poll(() => shown(machine.screenB)).toEqual([[machine.folderOf(neon), true]])
  expect(shown(machine.screenA)).toEqual([[machine.folderOf(aurora), false]])

  await main.getByRole('button', 'All displays').tap()
  await main.getByRole('button', 'Stop').tap()
  await expect.poll(() => machine.backends()).toEqual([])
  await expect(map.getByRole('button', `${machine.screenA}, No wallpaper`)).toBeVisible()
})

test('agrees with the bottom bar about displays that pause together', async ({
  screen,
  electron,
  machine,
}) => {
  const map = screen.getByRole('group', 'Monitor layout')
  const main = electron.locator('main')
  const onBar = (name: string) => screen.getByRole('contentinfo').getByRole('group', name)
  const expectBoth = async (state: string, button: string) => {
    for (const name of [machine.screenA, machine.screenB]) {
      await expect(map.getByRole('button', `${name}, ${aurora.title}${state}`)).toBeVisible()
      await expect(onBar(name).getByRole('button', button)).toBeVisible()
    }
  }

  await screen.getByRole('button', 'Displays').tap()
  await main.getByRole('button', 'All displays').tap()
  await main.getByRole('button', 'Choose wallpaper').tap()
  await screen.getByRole('dialog').getByRole('heading', aurora.title, { level: 3 }).tap()
  await expectBoth('', 'Pause wallpaper')

  await map.getByRole('button', new RegExp(`^${machine.screenA}`)).tap()
  await main.getByRole('button', 'Pause').tap()
  await expectBoth(', paused', 'Resume wallpaper')
  await expect(main.getByRole('status')).toContainText(`${machine.screenB} paused too`)

  // The page must not go on saying they are paused
  await onBar(machine.screenB).getByRole('button', 'Resume wallpaper').tap()
  await expectBoth('', 'Pause wallpaper')
  await expect(main.getByRole('status')).toBeHidden()
  await expect(main.getByRole('button', 'Pause')).toBeVisible()
})

test('keeps a deleted playlist playing, without settings that would stop it', async ({
  screen,
  electron,
  machine,
}) => {
  const main = electron.locator('main')
  await screen.getByRole('button', 'Playlists').tap()
  await screen.getByRole('button', 'New playlist').tap()
  await screen.getByRole('textbox', 'Playlist Name').fill('Evening rotation')
  await screen.getByRole('heading', aurora.title, { level: 3 }).tap()
  await screen.getByRole('button', 'Save').tap()
  await expect(screen.getByRole('heading', 'Evening rotation')).toBeVisible()

  await screen.getByRole('button', 'Displays').tap()
  await main.getByRole('button', 'Playlist').tap()
  await screen.getByRole('menuitem', /^Evening rotation/).tap()
  await expect(main.getByRole('link', 'Edit playlist')).toBeVisible()
  await expect.poll(() => machine.backendsOn(machine.screenA)).toHaveLength(1)

  await screen.getByRole('button', 'Playlists').tap()
  await electron.locator('main button[aria-haspopup="menu"]').nth(1).tap()
  await screen.getByRole('menuitem', 'Delete').tap()
  await expect.poll(() => machine.sql('SELECT * FROM playlists')).toEqual([])

  await screen.getByRole('button', 'Displays').tap()
  await expect(main.getByRole('link', 'Edit playlist')).toBeHidden()
  await expect(main.getByRole('button', 'Stop')).toBeEnabled()
  await expect(main.getByText('Scaling')).toBeHidden()
  expect(machine.backendsOn(machine.screenA)).toHaveLength(1)

  await main.getByRole('button', 'Stop').tap()
  await expect.poll(() => machine.backends()).toEqual([])
})

// One Steam wallpaper and one still image, with nothing on PATH that draws images
const imageTest = machineTest({ wallpapers: [aurora] }, (env) => {
  fs.mkdirSync(path.join(env.home, 'Pictures'))
  fs.writeFileSync(path.join(env.home, 'Pictures', 'sea.png'), 'not really an image')
  for (const name of ['swaybg', 'awww', 'awww-daemon']) {
    fs.rmSync(path.join(env.bin.binDir, name), { force: true })
  }
  // Images are drawn on Wayland only, and CI has just X. The app itself stays on X11
  return { WAYLAND_DISPLAY: 'wayland-lwe-test', GDK_BACKEND: 'x11' }
})

imageTest(
  'names the image backend after Random, and lists no images in window mode',
  async ({ app, screen, electron, machine }) => {
    const main = electron.locator('main')
    const dialog = screen.getByRole('dialog')
    const card = (title: string) => dialog.getByRole('heading', title, { level: 3 })
    const relaunchWith = async (settings: Partial<AppSettings>) => {
      const file = path.join(machine.userData, 'settings.json')
      fs.writeFileSync(file, JSON.stringify({ ...machine.settings(), ...settings }))
      await app.restart()
      await screen.getByRole('button', 'Displays').tap()
    }

    await relaunchWith({ localFolders: [path.join(machine.env.home, 'Pictures')] })
    await main.getByRole('button', 'Choose wallpaper').tap()
    await expect(card('sea')).toBeVisible()
    await card(aurora.title).tap()
    // On Wayland one engine draws every screen
    const drawn = () => liveDaemons(machine.env.bin).flatMap(({ screens }) => Object.keys(screens))
    await expect.poll(drawn).toEqual([machine.screenA])

    // Only the image is not showing yet, so Random picks it
    await electron
      .locator('[aria-label="Monitor layout"]')
      .getByRole('button', new RegExp(`^${machine.screenB}`))
      .tap()
    await main.getByRole('button', 'Random').tap()
    await expect(dialog.getByRole('heading', /^(swaybg|awww) is missing$/)).toBeVisible()
    await dialog.getByRole('button', 'Dismiss').tap()

    await relaunchWith({ windowMode: true })
    await expect.poll(() => machine.backends()).toHaveLength(1)
    await main.getByRole('button', 'Choose wallpaper').tap()
    await expect(card(aurora.title)).toBeVisible()
    await expect(card('sea')).toBeHidden()
    await card(aurora.title).tap()
    await main.getByRole('button', 'Random').tap()
    await expect(main.getByRole('button', `Window, ${aurora.title}`)).toBeVisible()
    await expect.poll(() => machine.backends()).toHaveLength(1)
  },
)

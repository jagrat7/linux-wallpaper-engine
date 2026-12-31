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
    await dialog.getByRole('button', title, { exact: true }).tap()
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
  await screen.getByRole('dialog').getByRole('button', aurora.title, { exact: true }).tap()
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
  await screen.getByRole('button', aurora.title, { exact: true }).tap()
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

// One Steam wallpaper and one picture
const imageTest = machineTest({ wallpapers: [aurora], wayland: true }, (env) => {
  fs.mkdirSync(path.join(env.home, 'Pictures'))
  fs.writeFileSync(path.join(env.home, 'Pictures', 'sea.png'), 'not really an image')
  // CI has just X, so the app itself stays on X11
  return { GDK_BACKEND: 'x11' }
})

imageTest(
  'draws pictures with the engine that draws the rest, on the screens and in the window',
  async ({ app, screen, electron, machine }) => {
    const main = electron.locator('main')
    const card = (title: string) =>
      screen.getByRole('dialog').getByRole('button', title, { exact: true })
    const relaunchWith = async (settings: Partial<AppSettings>) => {
      const file = path.join(machine.userData, 'settings.json')
      fs.writeFileSync(file, JSON.stringify({ ...machine.settings(), ...settings }))
      await app.restart()
      await screen.getByRole('button', 'Displays').tap()
    }
    const sea = path.join(machine.env.home, 'Pictures', 'sea.png')

    await relaunchWith({ localFolders: [path.dirname(sea)] })
    await main.getByRole('button', 'Choose wallpaper').tap()
    await card(aurora.title).tap()
    const drawn = () =>
      liveDaemons(machine.env.bin).map(({ screens }) =>
        Object.fromEntries(Object.entries(screens).map(([name, { path: shown }]) => [name, shown])),
      )
    await expect.poll(drawn).toEqual([{ [machine.screenA]: machine.folderOf(aurora) }])

    // Only the picture is not showing yet, so Random picks it
    await electron
      .locator('[aria-label="Monitor layout"]')
      .getByRole('button', new RegExp(`^${machine.screenB}`))
      .tap()
    await main.getByRole('button', 'Random').tap()
    await expect
      .poll(drawn)
      .toEqual([{ [machine.screenA]: machine.folderOf(aurora), [machine.screenB]: sea }])

    await relaunchWith({ windowMode: true })
    await main.getByRole('button', 'Choose wallpaper').tap()
    await card('sea').tap()
    await expect(main.getByRole('button', 'Window, sea')).toBeVisible()
    await expect
      .poll(() => machine.backends().map(({ args }) => flagValue(args, '--bg')))
      .toEqual([sea])
  },
)

import { expect } from 'e2e'
import { SAMPLE_WALLPAPERS, flagValue, test } from './fixture.ts'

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

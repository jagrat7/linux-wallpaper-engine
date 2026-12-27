import { expect } from 'e2e'
import { SAMPLE_WALLPAPERS, detailsPanel, machineTest, openDetails } from './fixture.ts'

const [aurora] = SAMPLE_WALLPAPERS

// No linux-wallpaperengine anywhere on PATH, as on a fresh install
const test = machineTest({ noHostProgram: true })

test('explains how to install a missing host program', async ({ screen, electron, machine }) => {
  const dialog = screen.getByRole('dialog')

  // From the wallpaper's tile, and from its details
  await screen.getByRole('button', `Apply ${aurora.title}`).tap()
  await expect(dialog.getByRole('heading', 'linux-wallpaperengine is missing')).toBeVisible()
  await dialog.getByRole('button', 'Dismiss').tap()
  await expect(dialog).toBeHidden()

  await openDetails({ screen, electron }, aurora)
  await detailsPanel({ electron })
    .getByRole('button', /^Apply/)
    .tap()
  await expect(dialog.getByRole('heading', 'linux-wallpaperengine is missing')).toBeVisible()
  // Install where this host has a route (#186), else the install docs; never pressed here
  await expect(dialog.getByRole('button', /^(Install|How to install)$/)).toBeVisible()
  await dialog.getByRole('button', 'Dismiss').tap()
  await expect(dialog).toBeHidden()

  await expect(screen.getByRole('contentinfo')).toContainText('No active wallpaper')
  await expect(detailsPanel({ electron }).getByRole('button', /^Apply/)).toBeEnabled()
  expect(machine.hostPrograms()).toEqual([])
  expect(machine.sql('SELECT * FROM screen_state')).toEqual([])
  // The app keeps working
  await screen.getByRole('button', 'Settings', { exact: true }).tap()
  await expect(screen.getByRole('heading', 'Settings')).toBeVisible()
})

import { expect } from 'e2e'
import { SAMPLE_WALLPAPERS, detailsPanel, machineTest, openDetails } from './fixture.ts'

const [aurora] = SAMPLE_WALLPAPERS

// A machine the engine does not run on, such as one with an older glibc
const test = machineTest({ noBackend: true })

test('says so when the engine does not run, and keeps working', async ({
  screen,
  electron,
  machine,
}) => {
  await openDetails({ screen, electron }, aurora)
  await detailsPanel({ electron })
    .getByRole('button', /^Apply/)
    .tap()
  await expect(detailsPanel({ electron })).toContainText('Lovely could not start')

  await expect(screen.getByRole('contentinfo')).toContainText('No active wallpaper')
  await expect(detailsPanel({ electron }).getByRole('button', /^Apply/)).toBeEnabled()
  expect(machine.backends()).toEqual([])
  expect(machine.sql('SELECT * FROM screen_state')).toEqual([])
  await screen.getByRole('button', 'Settings', { exact: true }).tap()
  await expect(screen.getByRole('heading', 'Settings')).toBeVisible()
})

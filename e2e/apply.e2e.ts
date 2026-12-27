import { expect } from 'e2e'
import {
  SAMPLE_WALLPAPERS,
  applyFromDetails,
  detailsPanel,
  openDetails,
  settingRow,
  test,
} from './fixture.ts'

const [aurora] = SAMPLE_WALLPAPERS

test('applies a wallpaper to one screen with its override', async ({
  screen,
  electron,
  machine,
}) => {
  const footer = screen.getByRole('contentinfo')
  await expect(footer).toContainText('No active wallpaper')
  expect(machine.sql('SELECT * FROM screen_state')).toEqual([])

  await openDetails({ screen, electron }, aurora)
  // A per-wallpaper override of a project.json property, saved before the host program starts
  const showClock = settingRow({ electron }, 'Show clock', '#wallpaper-details').getByRole('switch')
  await showClock.tap()
  await expect(showClock).not.toBeChecked()
  await expect
    .poll(() =>
      machine.sql(
        'SELECT overrides FROM wallpaper_overrides WHERE wallpaper_id LIKE ?',
        `%${aurora.id}`,
      ),
    )
    .toEqual([{ overrides: expect.stringContaining('"showclock":"0"') }])

  await applyFromDetails({ screen, electron }, machine.screenA)

  await expect.poll(() => machine.hostPrograms()).toHaveLength(1)
  const [hostProgram] = machine.hostPrograms()
  expect(hostProgram?.args).toEqual([
    '--screen-root',
    machine.screenA,
    '--bg',
    machine.folderOf(aurora),
    // The default settings, written out: volume 100, 60 FPS and Fill scaling
    '--volume',
    '100',
    '--fps',
    '60',
    '--scaling',
    'fill',
    '--assets-dir',
    machine.env.steam.assetsDir,
    '--set-property',
    'showclock=0',
  ])

  await expect(footer.getByRole('button', aurora.title)).toBeVisible()
  await expect(footer.getByRole('button', 'Stop wallpaper')).toBeEnabled()
  await expect(detailsPanel({ electron }).getByRole('button', /^Stop/).first()).toBeVisible()
  await expect
    .poll(() => machine.sql('SELECT screen, wallpaper_id, playlist_id, paused FROM screen_state'))
    .toEqual([
      {
        screen: machine.screenA,
        wallpaper_id: expect.stringContaining(aurora.id),
        playlist_id: null,
        paused: 0,
      },
    ])
  const [stamped] = machine.sql(
    'SELECT last_applied_at FROM wallpapers WHERE id LIKE ?',
    `%${aurora.id}`,
  )
  expect(Number(stamped?.last_applied_at)).toBeGreaterThan(0)
  // Nothing was started on the other monitor
  expect(machine.hostProgramsOn(machine.screenB)).toEqual([])
})

test('applies and stops a wallpaper from its tile', async ({ screen, electron, machine }) => {
  const apply = screen.getByRole('button', `Apply ${aurora.title}`)
  const stop = screen.getByRole('button', `Stop ${aurora.title}`)

  await screen.getByRole('heading', aurora.title, { level: 3 }).hover()
  await apply.tap()
  await expect(stop).toBeVisible()
  const [hostProgram] = machine.hostPrograms()
  // No screen was ever picked for it, so it goes on every one
  expect(hostProgram?.args).toEqual(
    expect.arrayContaining([machine.screenA, machine.screenB, machine.folderOf(aurora)]),
  )
  // The button is not the tile: the details stay closed
  await expect(detailsPanel({ electron })).toBeHidden()

  await stop.press('Enter')
  await expect(apply).toBeVisible()
  await expect.poll(() => machine.hostPrograms()).toHaveLength(0)
})

import { expect } from 'e2e'
import {
  SAMPLE_WALLPAPERS,
  applyFromDetails,
  openDetails,
  openPicture,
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
  // A per-wallpaper override of a project.json property, saved before the backend starts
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

  await applyFromDetails({ screen, electron }, aurora, machine.screenA)

  await expect.poll(() => machine.backends()).toHaveLength(1)
  const [backend] = machine.backends()
  expect(backend?.args).toEqual([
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
  await expect(
    openPicture({ electron }, aurora).getByRole('button', `Stop ${aurora.title}`),
  ).toBeVisible()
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
  expect(machine.backendsOn(machine.screenB)).toEqual([])
})

test('applies and stops a wallpaper from its tile', async ({ screen, electron, machine }) => {
  const apply = screen.getByRole('button', `Apply ${aurora.title}`)
  const stop = screen.getByRole('button', `Stop ${aurora.title}`)

  await screen.getByRole('button', aurora.title, { exact: true }).hover()
  await apply.tap()
  await expect(stop).toBeVisible()
  const [backend] = machine.backends()
  // No screen was ever picked for it, so it goes on every one
  expect(backend?.args).toEqual(
    expect.arrayContaining([machine.screenA, machine.screenB, machine.folderOf(aurora)]),
  )
  // The button is not the tile: the wallpaper stays closed
  await expect(openPicture({ electron }, aurora)).toBeHidden()

  await stop.press('Enter')
  await expect(apply).toBeVisible()
  await expect.poll(() => machine.backends()).toHaveLength(0)
})

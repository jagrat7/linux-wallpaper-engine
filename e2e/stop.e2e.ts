import { expect } from 'e2e'
import { SAMPLE_WALLPAPERS, applyWallpaper, isAlive, test } from './fixture.ts'

const [aurora, neon] = SAMPLE_WALLPAPERS

test('stopping one screen leaves every other process alone', async ({
  screen,
  electron,
  machine,
}) => {
  const onA = await applyWallpaper({ screen, electron, machine }, aurora, machine.screenA)
  const onB = await applyWallpaper({ screen, electron, machine }, neon, machine.screenB)

  // Processes the app did not start: a host program on a lookalike screen, a windowed
  // host program, and another program that names the same screen. The app stops a
  // screen with `pkill -f`, so a loose pattern would reach them
  const { env } = machine
  const decoys = [
    env.spawn(
      `linux-wallpaperengine --screen-root ${machine.screenA}0 --bg ${machine.folderOf(aurora)}`,
    ),
    env.spawn(`linux-wallpaperengine --window 0x0x640x480 --bg ${machine.folderOf(aurora)}`),
    env.spawn(`notes-app --screen-root ${machine.screenA} --bg ${machine.folderOf(aurora)}`),
  ]

  const footer = screen.getByRole('contentinfo')
  await expect(footer.getByRole('button', aurora.title)).toBeVisible()
  await footer.getByRole('group', machine.screenA).getByRole('button', 'Stop wallpaper').tap()

  await expect.poll(() => isAlive(onA.pid)).toBe(false)
  await expect(footer.getByRole('group', machine.screenA)).toContainText('No active wallpaper')
  await expect(
    footer.getByRole('group', machine.screenB).getByRole('button', neon.title),
  ).toBeVisible()
  expect(isAlive(onB.pid)).toBe(true)
  expect(machine.hostPrograms().map(({ pid }) => pid)).toContain(onB.pid)
  for (const pid of decoys) expect(isAlive(pid)).toBe(true)
  expect(machine.hostProgramsOn(machine.screenA)).toEqual([])
  await expect
    .poll(() => machine.sql('SELECT screen FROM screen_state'))
    .toEqual([{ screen: machine.screenB }])
})

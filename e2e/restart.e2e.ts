import { expect } from 'e2e'
import { SAMPLE_WALLPAPERS, applyWallpaper, isAlive, test } from './fixture.ts'

const [aurora, neon] = SAMPLE_WALLPAPERS

test('a relaunch restores the surviving screen and forgets the dead one', async ({
  app,
  screen,
  electron,
  machine,
}) => {
  const onA = await applyWallpaper({ screen, electron, machine }, aurora, machine.screenA)
  const onB = await applyWallpaper({ screen, electron, machine }, neon, machine.screenB)
  const savedScreens = () => machine.sql('SELECT screen FROM screen_state ORDER BY screen')
  await expect.poll(savedScreens).toHaveLength(2)

  // B's host program dies by itself: the app forgets B at once, so a relaunch does not bring it back
  process.kill(onB.pid, 'SIGKILL')
  await expect.poll(savedScreens).toEqual([{ screen: machine.screenA }])
  const footer = screen.getByRole('contentinfo')
  await expect(footer.getByRole('group', machine.screenB)).toContainText('No active wallpaper')

  // A host program on A that the app does not know of, as a crashed run leaves behind
  const leftover = machine.env.spawn(
    `linux-wallpaperengine --screen-root ${machine.screenA} --bg ${machine.folderOf(aurora)}`,
  )

  await app.restart()

  // The app's own host program died with it; the leftover is cleared and A starts once, as it was
  expect(isAlive(onA.pid)).toBe(false)
  await expect.poll(() => isAlive(leftover)).toBe(false)
  await expect.poll(() => machine.hostProgramsOn(machine.screenA)).toHaveLength(1)
  const [restored] = machine.hostProgramsOn(machine.screenA)
  expect(restored?.args).toEqual(onA.args)
  expect(machine.hostProgramsOn(machine.screenB)).toEqual([])
  await expect(
    footer.getByRole('group', machine.screenA).getByRole('button', aurora.title),
  ).toBeVisible()
  await expect(footer.getByRole('group', machine.screenB)).toContainText('No active wallpaper')
  expect(savedScreens()).toEqual([{ screen: machine.screenA }])
})

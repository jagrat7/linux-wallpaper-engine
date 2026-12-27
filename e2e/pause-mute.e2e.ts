import { expect } from 'e2e'
import { SAMPLE_WALLPAPERS, applyWallpaper, flagValue, isAlive, test } from './fixture.ts'

const [aurora] = SAMPLE_WALLPAPERS

test('pauses, resumes and mutes the running host program', async ({
  screen,
  electron,
  machine,
}) => {
  const hostProgram = await applyWallpaper({ screen, electron, machine }, aurora, machine.screenA)
  const footer = screen.getByRole('contentinfo')
  const pausedMark = () =>
    machine.sql('SELECT paused FROM screen_state').map(({ paused }) => paused)
  const stopped = () => machine.hostPrograms().find(({ pid }) => pid === hostProgram.pid)?.stopped

  // Pause holds the process with SIGSTOP, and the mark is saved for the next launch
  await footer.getByRole('button', 'Pause wallpaper').tap()
  await expect(footer.getByRole('button', 'Resume wallpaper')).toBeVisible()
  await expect.poll(stopped).toBe(true)
  await expect.poll(pausedMark).toEqual([1])

  await footer.getByRole('button', 'Resume wallpaper').tap()
  await expect(footer.getByRole('button', 'Pause wallpaper')).toBeVisible()
  await expect.poll(stopped).toBe(false)
  await expect.poll(pausedMark).toEqual([0])

  // Mute is a setting: the host program starts again with --silent in place of its volume
  await footer.getByRole('button', 'Mute', { exact: true }).tap()
  await expect(footer.getByRole('button', 'Unmute')).toBeVisible()
  await expect.poll(() => machine.settings().silent).toBe(true)
  await expect.poll(() => isAlive(hostProgram.pid)).toBe(false)
  await expect.poll(() => machine.hostProgramsOn(machine.screenA)).toHaveLength(1)
  const [muted] = machine.hostProgramsOn(machine.screenA)
  expect(muted?.args).toContain('--silent')
  expect(flagValue(muted?.args ?? [], '--volume')).toBeUndefined()
  expect(flagValue(muted?.args ?? [], '--bg')).toBe(machine.folderOf(aurora))

  await footer.getByRole('button', 'Unmute').tap()
  await expect(footer.getByRole('button', 'Mute', { exact: true })).toBeVisible()
  await expect.poll(() => machine.settings().silent).toBe(false)
  await expect
    .poll(() =>
      machine.hostProgramsOn(machine.screenA).map(({ args }) => args.includes('--silent')),
    )
    .toEqual([false])
})

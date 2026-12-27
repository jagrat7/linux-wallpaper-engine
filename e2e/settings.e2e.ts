import * as fs from 'node:fs'
import * as path from 'node:path'
import { expect } from 'e2e'
import { executablePath } from '../e2e.config.ts'
import { SAMPLE_WALLPAPERS, applyWallpaper, flagValue, settingRow, test } from './fixture.ts'

const [, neon] = SAMPLE_WALLPAPERS

// The program a desktop entry's Exec= starts, without its quotes
const execOf = (entry: string) => /^Exec="?([^"\n]+)"?/m.exec(entry)?.[1]

test('saves settings across a relaunch and writes the autostart entry', async ({
  app,
  screen,
  electron,
  machine,
}) => {
  const autostartDir = path.join(machine.env.home, '.config/autostart')
  const entries = () => (fs.existsSync(autostartDir) ? fs.readdirSync(autostartDir) : [])
  const launchOnStartup = settingRow({ electron }, 'Launch on startup').getByRole('switch')
  const fps = settingRow({ electron }, 'Maximum FPS').getByRole('combobox')
  const scaling = settingRow({ electron }, 'Scaling').getByRole('combobox')

  await screen.getByRole('button', 'Settings', { exact: true }).tap()
  await expect(screen.getByRole('heading', 'Settings')).toBeVisible()
  await expect(launchOnStartup).not.toBeChecked()
  expect(entries()).toEqual([])

  await launchOnStartup.tap()
  await expect(launchOnStartup).toBeChecked()
  await fps.tap()
  await screen.getByRole('option', '30 FPS').tap()
  await scaling.tap()
  await screen.getByRole('option', 'Fit').tap()
  await expect
    .poll(() => {
      const saved = machine.settings()
      return { launchOnLogin: saved.launchOnLogin, fps: saved.fps, scaling: saved.defaultScaling }
    })
    .toEqual({ launchOnLogin: true, fps: 30, scaling: 'fit' })

  // The entry starts this very binary, with no PATH lookup
  await expect.poll(entries).toHaveLength(1)
  const entryFile = path.join(autostartDir, entries()[0] ?? '')
  const exec = execOf(fs.readFileSync(entryFile, 'utf8'))
  expect(exec && fs.realpathSync(exec)).toBe(fs.realpathSync(executablePath))

  await app.restart()
  await screen.getByRole('button', 'Settings', { exact: true }).tap()
  await expect(launchOnStartup).toBeChecked()
  await expect(fps).toHaveText('30 FPS')
  await expect(scaling).toHaveText('Fit')
  expect(fs.existsSync(entryFile)).toBe(true)

  // A wallpaper started after the relaunch plays with the saved settings
  const hostProgram = await applyWallpaper({ screen, electron, machine }, neon, machine.screenA)
  expect(flagValue(hostProgram.args, '--fps')).toBe('30')
  expect(flagValue(hostProgram.args, '--scaling')).toBe('fit')

  await screen.getByRole('button', 'Settings', { exact: true }).tap()
  await launchOnStartup.tap()
  await expect(launchOnStartup).not.toBeChecked()
  await expect.poll(entries).toEqual([])
})

test('stores the opposite of what Mouse interaction shows, and sizes tiles from the sort menu', async ({
  screen,
  machine,
}) => {
  await screen.getByRole('button', 'Settings', { exact: true }).tap()
  const mouse = screen.getByRole('switch', 'Mouse interaction')
  await expect(mouse).toBeChecked()
  await mouse.tap()
  await expect(mouse).not.toBeChecked()
  await expect.poll(() => machine.settings().disableMouse).toBe(true)

  await screen.getByRole('button', 'Installed', { exact: true }).tap()
  await screen.getByRole('button', 'Name', { exact: true }).tap()
  const compact = screen.getByRole('menuitemradio', 'Compact')
  await compact.tap()
  await expect(compact).toHaveAttribute('aria-checked', 'true')
  await expect.poll(() => machine.settings().wallpaperGridDensity).toBe('compact')
})

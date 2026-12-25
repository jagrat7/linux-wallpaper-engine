import * as fs from 'node:fs'
import * as path from 'node:path'
import type { Electron } from '@e2e-dev/electron'
import { expect } from 'e2e'
import {
  BACKEND_HELP,
  writeFakeAwww,
  writeFakeSwaybg,
  type StubAnswer,
} from '../test/helpers/fake-commands.ts'
import type { TestEnv } from '../test/helpers/test-env.ts'
import { machineTest, test } from './fixture.ts'

// Settings → Providers (#186): a row for every provider with its one button, the
// Renderer picker in an image provider's Configure, and Browse's sources. Nothing
// is installed: Install and Update are only looked at, never pressed, and the
// network is refused, so Wallhaven, dharmx and bjarneo can't be reached.

const PROVIDERS = [
  'Steam Wallpaper Engine',
  'Wallhaven',
  'dharmx',
  'bjarneo',
  'Local folders',
  'Desktop themes',
]
const IMAGE_PROVIDERS = PROVIDERS.slice(1)
const SOURCES = PROVIDERS.slice(0, 4)

/** The help without the lines that list `flags`: a version too old for the app. */
const withoutFlags = (help: string, flags: readonly string[]) =>
  help
    .split('\n')
    .filter(
      (line) => !flags.some((flag) => new RegExp(`(^|[\\s,])${flag}(?=[\\s,=<]|$)`).test(line)),
    )
    .join('\n')

/** pacman's answers when each of `owned` (command → package and version) came from a repository. */
const ownedByPacman = (env: TestEnv, owned: Record<string, string>): StubAnswer[] =>
  Object.entries(owned).flatMap(([command, version]) => {
    const file = path.join(fs.realpathSync(env.bin.binDir), command)
    return [
      { args: `-Qo ${file}`, stdout: `${file} is owned by ${command} ${version}-1\n` },
      { args: `-Qmq ${command}`, exitCode: 1 },
    ]
  })

const providerRows = (electron: Electron) => electron.locator('#providers div.justify-between')

// A Wayland session for the renderer checks, while the window itself stays on X11.
// swaybg 1.2.1 from pacman works, awww 0.11 from pacman is too old, and ps lists hyprpaper
const pickerTest = machineTest({}, (env) => {
  writeFakeSwaybg(env.bin, BACKEND_HELP.swaybgArgNames)
  writeFakeAwww(env.bin, withoutFlags(BACKEND_HELP.awwwImgNoCache, ['--outputs']))
  env.stub('pacman', ownedByPacman(env, { swaybg: '1.2.1', awww: '0.11.0' }))
  env.stub('ps', [{ args: '-e -ww -o pid=,ppid=,args=', stdout: '7000 1 hyprpaper\n' }])
  return { WAYLAND_DISPLAY: 'wayland-lwe-test', GDK_BACKEND: 'x11' }
})

pickerTest(
  'lists every provider with its button, and Configure picks the renderer the image providers share',
  async ({ screen, electron, machine }) => {
    await screen.getByRole('button', 'Settings', { exact: true }).tap()
    const rows = providerRows(electron)
    await expect(rows).toHaveCount(PROVIDERS.length)
    // Ready ones first, then Local folders, which has no folders yet, and the desktop's themes, which has none
    const texts = await rows.allTextContents()
    expect(texts.map((text) => PROVIDERS.find((label) => text.startsWith(label)))).toEqual(
      PROVIDERS,
    )
    await expect(rows.filter({ hasText: 'Local folders' })).toContainText('No folders added yet')
    for (const label of PROVIDERS) {
      await expect(rows.filter({ hasText: label }).getByRole('button', 'Configure')).toBeVisible()
    }

    await rows.filter({ hasText: 'Wallhaven' }).getByRole('button', 'Configure').tap()
    const dialog = screen.getByRole('dialog')
    await expect(dialog.getByRole('heading', 'Wallhaven')).toBeVisible()
    const picker = dialog.getByRole('combobox', 'Image renderer')
    await expect(picker).toHaveText('Automatic · swaybg')
    await expect(dialog).toContainText(
      "hyprpaper is also drawing the desktop background, so it may cover the app's wallpaper or show through it. The app leaves it running.",
    )

    // Each renderer with its version and source, or what is wrong with it
    await picker.tap()
    await expect(screen.getByRole('option')).toHaveCount(3)
    expect(await screen.getByRole('option').allTextContents()).toEqual([
      'Automatic',
      'swaybg · 1.2.1 · pacman',
      'awww · too old',
    ])
    await screen.getByRole('option', 'awww · too old').tap()
    await expect.poll(() => machine.settings().imageRenderer).toBe('awww')
    await expect(picker).toHaveText('awww')
    await expect(dialog).toContainText(
      'awww is a version the app cannot use, so swaybg draws still images.',
    )
    // The app updates awww through pacman; the button is never pressed here
    await expect(dialog.getByRole('button', 'Update')).toBeVisible()

    await picker.tap()
    await screen.getByRole('option', 'Automatic').tap()
    await expect.poll(() => machine.settings().imageRenderer ?? null).toBe(null)
    await expect(picker).toHaveText('Automatic · swaybg')
    await expect(dialog.getByRole('button', 'Update')).toBeHidden()
    await electron.keyboard.press('Escape')
    await expect(dialog).toBeHidden()

    // Steam's backend, with where it came from
    await rows.filter({ hasText: 'Steam Wallpaper Engine' }).getByRole('button', 'Configure').tap()
    await expect(dialog.getByRole('heading', 'Steam Wallpaper Engine')).toBeVisible()
    await expect(dialog).toContainText('linux-wallpaperengine')
    await expect(dialog).toContainText('not from a package')
  },
)

// swaybg 1.0 from pacman, too old for the app, and no awww
const updateTest = machineTest({}, (env) => {
  writeFakeSwaybg(env.bin, withoutFlags(BACKEND_HELP.swaybgArgNames, ['--image']))
  fs.rmSync(path.join(env.bin.binDir, 'awww'))
  env.stub('pacman', ownedByPacman(env, { swaybg: '1.0' }))
  return { WAYLAND_DISPLAY: 'wayland-lwe-test', GDK_BACKEND: 'x11' }
})

updateTest(
  'offers Update on every image provider while the renderer they share is too old',
  async ({ screen, electron, machine }) => {
    await screen.getByRole('button', 'Settings', { exact: true }).tap()
    const rows = providerRows(electron)
    await expect(rows).toHaveCount(PROVIDERS.length)
    await expect(
      rows.filter({ hasText: 'Steam Wallpaper Engine' }).getByRole('button', 'Configure'),
    ).toBeVisible()
    for (const label of IMAGE_PROVIDERS) {
      const row = rows.filter({ hasText: label })
      await expect(row.getByRole('button', 'Update')).toBeVisible()
      await expect(row).toContainText('This version of swaybg cannot be used')
      await expect(row.getByRole('button', 'Configure')).toBeHidden()
    }
    expect(machine.env.calls('pkexec')).toEqual([])
  },
)

test('Browse lists its four sources, and a source starts with no search', async ({
  screen,
  machine,
}) => {
  await screen.getByRole('button', 'Browse', { exact: true }).tap()
  await expect(screen.getByRole('heading', 'Browse')).toBeVisible()
  await expect(screen.getByRole('button', 'Provider: Steam Wallpaper Engine')).toBeVisible()
  // No Steam client on this machine
  await expect(screen.getByText('Steam client not found')).toBeVisible({ timeout: 20_000 })

  await screen.getByRole('textbox', 'Search workshop...').fill('forest')
  await screen.getByRole('button', 'Provider: Steam Wallpaper Engine').tap()
  const items = screen.getByRole('menuitem')
  await expect(items).toHaveCount(4)
  expect(await items.allTextContents()).toEqual(SOURCES)
  await screen.getByRole('menuitem', 'Wallhaven').tap()

  await expect(screen.getByRole('button', 'Provider: Wallhaven')).toBeVisible()
  const wallhavenSearch = screen.getByRole('textbox', 'Search Wallhaven...')
  await expect(wallhavenSearch).toHaveValue('')
  // The proxy refused it, as every request off the machine
  await expect(screen.getByText("Wallhaven can't be reached")).toBeVisible({ timeout: 20_000 })
  expect(machine.refused()).toContain('wallhaven.cc:443')

  await wallhavenSearch.fill('lake')
  await screen.getByRole('button', 'Provider: Wallhaven').tap()
  await screen.getByRole('menuitem', 'dharmx').tap()
  await expect(screen.getByRole('textbox', 'Search dharmx...')).toHaveValue('')
  await screen.getByRole('button', 'Provider: dharmx').tap()
  await screen.getByRole('menuitem', 'Steam Wallpaper Engine').tap()
  await expect(screen.getByRole('textbox', 'Search workshop...')).toHaveValue('')
})

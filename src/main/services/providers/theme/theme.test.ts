import * as fs from 'node:fs'
import * as path from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vite-plus/test'
import { bootApp, onInvalidate, type TestApp } from '#test/helpers/app'
import { waitFor } from '#test/helpers/fake-commands'
import { addOmarchyTheme, setOmarchyTheme, writeImage } from '#test/helpers/omarchy'
import { createTestEnv } from '#test/helpers/test-env'
import { SystemThemeService } from '../../system-theme/system-theme'
import { ProviderService } from '../provider'

// The desktop's themes as a source of wallpapers, and the theme's name, on a
// Hyprland desktop: Omarchy's folders as Omarchy leaves them, and the file any
// other system describes its themes in.

const env = createTestEnv({ desktop: 'Hyprland' })
afterAll(() => env.dispose())

const SOURCE = path.join(env.configDir, 'wallpaperx', 'theme.json')
const writeSource = (source: unknown) => {
  fs.mkdirSync(path.dirname(SOURCE), { recursive: true })
  fs.writeFileSync(SOURCE, typeof source === 'string' ? source : JSON.stringify(source))
}

let app: TestApp
beforeEach(async () => {
  for (const folder of ['.config/omarchy', '.config/wallpaperx', '.local/state/omarchy', 'walls']) {
    fs.rmSync(path.join(env.home, folder), { recursive: true, force: true })
  }
  fs.rmSync(env.dbPath, { force: true })
})
afterEach(() => app.quit())

const boot = async () => {
  app = await bootApp(env)
}

/** The library's theme wallpapers, by id, with the file each is at. */
const themeWallpapers = async () =>
  Object.fromEntries(
    (await app.run(app.service(ProviderService).readLibrary({ settled: true })))
      .filter(({ provider }) => provider === 'theme')
      .map(({ id, path: file }) => [id, file]),
  )
const themeName = async () =>
  (await app.run(app.service(SystemThemeService).getTheme({ fresh: true }))).name
/** The current theme's name, and every theme's. */
const readThemes = async () => {
  const theme = await app.run(app.service(SystemThemeService).getTheme({ fresh: true }))
  return [theme.name, theme.themes]
}
const status = async () => {
  const { providers } = await waitFor(
    () => app.run(app.service(ProviderService).readCatalog()),
    (catalog) => catalog.providers.length > 0,
  )
  return providers.find(({ id }) => id === 'theme')?.built?.status
}

describe('on Omarchy', () => {
  it('lists every theme’s images once, the user’s own before the theme’s, and names the current theme', async () => {
    const [trees, logo] = addOmarchyTheme(env, 'everforest', ['1-tree-tops.webp', 'omarchy.webp'])
    const [waves] = addOmarchyTheme(env, 'tokyo-night', ['1-waves.jpg', 'notes.txt'])
    addOmarchyTheme(env, 'everforest', ['intros/1-tree-tops.webp', '.hidden.png'])
    const own = path.join(env.home, '.config/omarchy/backgrounds/everforest')
    const lake = writeImage(path.join(own, 'lake.png'))
    const replaced = writeImage(path.join(own, 'omarchy.webp'))
    setOmarchyTheme(env, 'everforest')
    await boot()

    expect(await themeWallpapers()).toEqual({
      'everforest/1-tree-tops.webp': trees,
      'everforest/lake.png': lake,
      'everforest/omarchy.webp': replaced,
      'tokyo-night/1-waves.jpg': waves,
    })
    expect(logo).not.toBe(replaced)
    expect(await themeName()).toBe('everforest')
    expect(await status()).toEqual({ state: 'ready' })

    const library = await app.run(app.service(ProviderService).readLibrary())
    expect(library.find(({ path: file }) => file === trees)).toMatchObject({
      kind: 'image',
      title: 'Tree tops',
      author: 'everforest',
      tags: ['everforest'],
      resolution: { width: 640, height: 480 },
    })
  })

  it('announces a switch of theme once its name changes, and finds a theme installed since', async () => {
    addOmarchyTheme(env, 'everforest', ['1-tree-tops.webp'])
    setOmarchyTheme(env, 'everforest')
    await boot()
    await themeWallpapers()
    expect(await themeName()).toBe('everforest')
    const announced: string[] = []
    onInvalidate(app.runtime, (key) => announced.push(key))

    addOmarchyTheme(env, 'gruvbox', ['1-dunes.png'])
    await waitFor(themeWallpapers, (found) => 'gruvbox/1-dunes.png' in found)
    // One that brings no wallpaper is a theme to choose too
    addOmarchyTheme(env, 'nord', ['1-aurora.mp4'])
    const readTheme = () => app.run(app.service(SystemThemeService).getTheme())
    await waitFor(readTheme, ({ themes }) => themes.length === 3)
    expect(await readTheme()).toMatchObject({
      name: 'everforest',
      themes: ['everforest', 'gruvbox', 'nord'],
    })
    announced.length = 0
    setOmarchyTheme(env, 'gruvbox')
    await waitFor(
      () => announced,
      (keys) => keys.includes('settings.systemTheme'),
    )
    expect((await readTheme()).name).toBe('gruvbox')
    // The other themes' wallpapers are still there
    expect(Object.keys(await themeWallpapers()).toSorted()).toEqual([
      'everforest/1-tree-tops.webp',
      'gruvbox/1-dunes.png',
    ])
  })

  it('refuses to remove a theme’s wallpaper', async () => {
    const [trees] = addOmarchyTheme(env, 'everforest', ['1-tree-tops.webp'])
    setOmarchyTheme(env, 'everforest')
    await boot()
    await themeWallpapers()
    const id = 'theme:everforest/1-tree-tops.webp'
    await expect(
      app.run(app.service(ProviderService).mutate({ kind: 'remove', id })),
    ).rejects.toThrow('belongs to one of your desktop')
    expect(fs.existsSync(trees)).toBe(true)
  })
})

describe('on any other desktop', () => {
  it('says where to describe the themes, and picks the file up once it is written', async () => {
    await boot()
    expect(await themeWallpapers()).toEqual({})
    expect(await themeName()).toBeNull()
    expect(await status()).toEqual({
      state: 'unavailable',
      message: `No desktop themes found. Describe yours in ${SOURCE}`,
    })

    const nord = writeImage(path.join(env.home, 'walls/theme-nord.d/fjord.png'))
    const rose = writeImage(path.join(env.home, 'walls/theme-rose.d/petals.png'))
    writeImage(path.join(env.home, 'walls/other/skipped.png'))
    fs.writeFileSync(path.join(env.home, 'walls/current'), 'nord\nset by the switcher\n')
    writeSource({ name: { file: '~/walls/current' }, wallpapers: ['~/walls/theme-{name}.d'] })

    // The folder is new, so what sees it is the theme's own watch
    await waitFor(themeWallpapers, (found) => Object.keys(found).length > 0)
    expect(await themeWallpapers()).toEqual({ 'nord/fjord.png': nord, 'rose/petals.png': rose })
    expect(await themeName()).toBe('nord')

    fs.writeFileSync(path.join(env.home, 'walls/current'), 'rose')
    await waitFor(
      () => app.run(app.service(SystemThemeService).getTheme()),
      ({ name }) => name === 'rose',
    )
  })

  // Regression: #272 review, the file naming the current theme was offered as one of the themes
  it('names the themes’ folders or images, and no other file beside them', async () => {
    const walls = path.join(env.home, 'walls')
    writeImage(path.join(walls, 'dawn/wallpapers/1.png'))
    fs.mkdirSync(path.join(walls, 'dusk'))
    fs.symlinkSync(path.join(walls, 'dusk'), path.join(walls, 'noon'))
    fs.writeFileSync(path.join(walls, 'current'), 'dawn')
    const name = { file: '~/walls/current' }
    writeSource({ name, wallpapers: ['~/walls/{name}/wallpapers'] })
    await boot()
    expect(await readThemes()).toEqual(['dawn', ['dawn', 'dusk', 'noon']])
    writeSource({ name, wallpapers: ['~/walls/{name}'] })
    expect(await readThemes()).toEqual(['dawn', ['dawn', 'dusk', 'noon']])

    writeImage(path.join(walls, 'files/dawn.png'))
    writeImage(path.join(walls, 'files/dusk.png'))
    writeSource({ name, wallpapers: ['~/walls/files/{name}.png'] })
    expect(await readThemes()).toEqual(['dawn', ['dawn', 'dusk']])
  })

  it('takes a theme written out in full, as a theming tool rewrites it on each switch', async () => {
    const dawn = writeImage(path.join(env.home, 'walls/dawn.png'))
    const dusk = writeImage(path.join(env.home, 'walls/dusk/1.png'))
    writeSource({ name: 'dawn', wallpapers: ['~/walls/dawn.png', '~/walls/missing'] })
    await boot()
    expect(await themeWallpapers()).toEqual({ 'dawn/dawn.png': dawn })
    expect(await themeName()).toBe('dawn')

    writeSource({ name: 'dusk', wallpapers: [path.dirname(dusk)] })
    await waitFor(themeWallpapers, (found) => 'dusk/1.png' in found)
    // Dawn's stays while its file does, for a playlist that names it, over a relaunch too
    expect(await themeWallpapers()).toEqual({ 'dawn/dawn.png': dawn, 'dusk/1.png': dusk })
    expect(await themeName()).toBe('dusk')
    await app.quit()
    await boot()
    expect(await themeWallpapers()).toEqual({ 'dawn/dawn.png': dawn, 'dusk/1.png': dusk })

    // What the source says of the current theme is all there is of it
    const noon = writeImage(path.join(env.home, 'walls/noon.png'))
    writeSource({ name: 'dusk', wallpapers: ['~/walls/noon.png'] })
    await waitFor(themeWallpapers, (found) => 'dusk/noon.png' in found)
    expect(await themeWallpapers()).toEqual({ 'dawn/dawn.png': dawn, 'dusk/noon.png': noon })
    fs.rmSync(dawn)
    await app.run(app.service(ProviderService).refreshLibrary())
    await waitFor(themeWallpapers, (found) => !('dawn/dawn.png' in found))
  })

  it('gives an image to every theme that names it', async () => {
    const shared = writeImage(path.join(env.home, 'walls/shared/hills.png'))
    writeSource({ name: 'dawn', wallpapers: ['~/walls/shared', '~/walls/{name}'] })
    await boot()
    expect(await themeWallpapers()).toEqual({
      'dawn/hills.png': shared,
      'shared/hills.png': shared,
    })
  })

  it('finds the theme’s name and images that are only saved after the app started', async () => {
    const late = path.join(env.home, 'walls/late.png')
    writeSource({ name: { file: '~/walls/state/current' }, wallpapers: ['~/walls/late.png'] })
    await boot()
    expect(await themeWallpapers()).toEqual({})
    expect(await themeName()).toBeNull()

    fs.mkdirSync(path.join(env.home, 'walls/state'), { recursive: true })
    fs.writeFileSync(path.join(env.home, 'walls/state/current'), 'dawn')
    await waitFor(
      () => app.run(app.service(SystemThemeService).getTheme()),
      ({ name }) => name === 'dawn',
    )
    expect(await themeWallpapers()).toEqual({})
    writeImage(late)
    await waitFor(themeWallpapers, (found) => 'dawn/late.png' in found)
  })

  it('wins over Omarchy, and says what is wrong with a file it cannot read', async () => {
    addOmarchyTheme(env, 'everforest', ['1-tree-tops.webp'])
    setOmarchyTheme(env, 'everforest')
    writeSource('{ "name": 3 }')
    await boot()
    expect(await themeWallpapers()).toEqual({})
    expect(await themeName()).toBeNull()
    const problem = await status()
    expect(problem?.state).toBe('unavailable')
    expect(problem?.message).toContain(SOURCE)
    expect(problem?.message).toContain('name')

    // One that is there and cannot be read at all is no reason to fall back either
    fs.rmSync(SOURCE)
    fs.mkdirSync(SOURCE)
    await waitFor(status, (found) => found?.message?.includes('EISDIR') ?? false)
    expect(await themeWallpapers()).toEqual({})

    // Taking the file away gives Omarchy's back
    fs.rmdirSync(SOURCE)
    await waitFor(themeWallpapers, (found) => 'everforest/1-tree-tops.webp' in found)
  })
})

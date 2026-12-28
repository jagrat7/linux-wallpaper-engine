import * as fs from 'node:fs'
import * as path from 'node:path'
import { expect } from 'e2e'
import { puppetMdl, writeMaterial, writeModelFile } from '../test/helpers/models.ts'
import { test } from './fixture.ts'

// Create: a puppet is added from where its file is on disk, which only the app window can tell

test('adds a puppet with the picture beside it, and picks its animation', async ({
  screen,
  electron,
  machine,
}) => {
  const source = path.join(machine.env.root, 'made-elsewhere')
  writeMaterial(source, 'Hero', [255, 0, 0])
  // The shader its material draws with, which Wallpaper Engine brings
  const shaders = path.join(machine.env.steam.assetsDir, 'shaders')
  fs.mkdirSync(shaders, { recursive: true })
  for (const name of ['genericimage4', 'generic4']) {
    for (const stage of ['vert', 'frag'])
      fs.writeFileSync(path.join(shaders, `${name}.${stage}`), '')
  }
  const model = writeModelFile(source, 'Hero_puppet.mdl', puppetMdl('materials/Hero.json', 64))

  await screen.getByRole('button', 'Create').tap()
  await electron
    .locator('input[type="file"]')
    .setInputFiles(path.resolve(import.meta.dirname, '../assets/transparent-logo.png'))
  await electron.locator('input[accept*=".mdl"]').setInputFiles(model)

  const animation = electron.locator('[aria-label="Animation 1"]')
  await expect(animation).toContainText('Right')
  await animation.getByRole('combobox').tap()
  await screen.getByRole('option', 'Down').tap()

  const project = path.join(path.dirname(machine.env.steam.assetsDir), 'projects/myprojects')
  const [folder] = fs.readdirSync(project)
  const layer = () =>
    JSON.parse(fs.readFileSync(path.join(project, folder, 'scene.json'), 'utf8')).objects[1]
  await expect.poll(() => layer()?.animationlayers?.[0]?.name).toBe('Down')
  expect(fs.existsSync(path.join(project, folder, 'materials/hero.tex'))).toBe(true)
})

test('creates a scene with a path and exposes path animation controls', async ({
  screen,
  electron,
}) => {
  await screen.getByRole('button', 'Create').tap()
  await screen.getByRole('button', 'New 2D scene').tap()
  const dialog = electron.locator('[role="dialog"]')
  await dialog.getByRole('textbox', 'Project name').fill('Path parity')
  await dialog.getByRole('button', 'Create scene').tap()

  await screen.getByRole('button', 'Quick add').tap()
  await screen.getByRole('menuitem', 'Path').tap()
  await expect(electron.locator('button').filter({ hasText: 'Path editing' })).toBeVisible()
  await expect(electron.locator('button').filter({ hasText: 'Finish editing path' })).toBeVisible()
  // The menu fades out; pressed before that, Quick add closes instead of opening
  await expect(electron.locator('[role="menu"]')).not.toBeVisible()

  await screen.getByRole('button', 'Quick add').tap()
  await screen.getByRole('menuitem', 'Caption').tap()
  await screen.getByRole('combobox', 'Follow path').tap()
  await screen.getByRole('option', 'Path').tap()
  await expect(screen.getByRole('combobox', 'Follow path')).toContainText('Path')
  await screen.getByRole('button', 'Animate').tap()
  await expect(screen.getByRole('button', 'Animate path following')).toBeVisible()
})

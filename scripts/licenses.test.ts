import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test'
import { collectLicenses } from './licenses.ts'

let root: string

const writePackage = (dir: string, pkg: object, files: Record<string, string> = {}) => {
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify(pkg))
  for (const [name, content] of Object.entries(files)) {
    fs.writeFileSync(path.join(dir, name), content)
  }
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'licenses-'))
  const modules = path.join(root, 'node_modules')
  writePackage(root, {
    name: 'app',
    version: '1.0.0',
    dependencies: { a: '^1', '@wallpaperx/contracts': 'workspace:*' },
    devDependencies: { electron: '39', vitest: '^1' },
  })
  writePackage(
    path.join(modules, 'a'),
    {
      name: 'a',
      version: '1.0.0',
      license: 'MIT',
      repository: 'git+https://github.com/owner/a.git',
      dependencies: { b: '^2' },
    },
    { LICENSE: 'MIT text\n' },
  )
  // A nested copy wins over the hoisted one, as in Node's resolution
  writePackage(path.join(modules, 'a', 'node_modules', 'b'), {
    name: 'b',
    version: '2.0.0',
    licenses: [{ type: 'ISC' }],
    repository: { url: 'git@github.com:owner/b.git' },
  })
  writePackage(path.join(modules, 'b'), { name: 'b', version: '1.0.0', license: 'MIT' })
  writePackage(path.join(root, 'packages', 'contracts'), {
    name: '@wallpaperx/contracts',
    version: '0.0.0',
    dependencies: { c: '^1' },
  })
  fs.mkdirSync(path.join(modules, '@wallpaperx'))
  fs.symlinkSync(
    path.join(root, 'packages', 'contracts'),
    path.join(modules, '@wallpaperx', 'contracts'),
  )
  writePackage(path.join(modules, 'c'), { name: 'c', version: '1.0.0', license: 'BSD-3-Clause' })
  writePackage(
    path.join(modules, 'electron'),
    { name: 'electron', version: '39.7.0', license: 'MIT', dependencies: { installer: '^1' } },
    { LICENSE: 'Electron MIT' },
  )
  writePackage(path.join(modules, 'installer'), { name: 'installer', version: '1.0.0' })
  writePackage(path.join(modules, 'vitest'), { name: 'vitest', version: '1.0.0' })
})

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true })
})

describe('collectLicenses', () => {
  it('lists shipped packages, walking through workspaces but not dev dependencies', () => {
    expect(collectLicenses(root).map(({ name, version }) => `${name}@${version}`)).toEqual([
      'a@1.0.0',
      'b@2.0.0',
      'c@1.0.0',
      'electron@39.7.0',
    ])
  })

  it('reads the license, its text and a browsable source link', () => {
    const [a, b] = collectLicenses(root)
    expect(a).toEqual({
      name: 'a',
      version: '1.0.0',
      license: 'MIT',
      text: 'MIT text',
      url: 'https://github.com/owner/a',
    })
    expect(b).toMatchObject({ license: 'ISC', text: null, url: 'https://github.com/owner/b' })
  })
})

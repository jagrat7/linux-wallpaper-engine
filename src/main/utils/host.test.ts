import fc from 'fast-check'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterAll, afterEach, describe, expect, it } from 'vite-plus/test'
import { params } from '#test/helpers/arbitraries'
import { hostCommandExists, resolveHostCommand } from './host'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lwe-host-'))
const folder = (name: string) => {
  const dir = path.join(root, name)
  fs.mkdirSync(dir, { recursive: true })
  return dir
}
const write = (dir: string, mode: number) => {
  const file = path.join(dir, 'lwe-host-program')
  fs.writeFileSync(file, '#!/bin/sh\n', { mode })
  return file
}

const savedPath = process.env.PATH
afterEach(() => {
  process.env.PATH = savedPath
})
afterAll(() => fs.rmSync(root, { recursive: true, force: true }))

describe('hostCommandExists', () => {
  it('finds an executable on PATH', async () => {
    const dir = folder('runnable')
    write(dir, 0o755)
    process.env.PATH = dir
    expect(await hostCommandExists('lwe-host-program')).toBe(true)
  })

  it('passes over a copy without execute permission', async () => {
    const dir = folder('not-runnable')
    write(dir, 0o644)
    process.env.PATH = dir
    expect(await hostCommandExists('lwe-host-program')).toBe(false)
  })

  it('keeps looking after a copy it cannot run', async () => {
    const blocked = folder('first')
    const runnable = folder('second')
    write(blocked, 0o644)
    write(runnable, 0o755)
    process.env.PATH = [blocked, runnable].join(path.delimiter)
    expect(await hostCommandExists('lwe-host-program')).toBe(true)
  })

  it('checks a path as it is, and never counts a folder', async () => {
    const dir = folder('direct')
    expect(await hostCommandExists(write(dir, 0o755))).toBe(true)
    process.env.PATH = root
    expect(await hostCommandExists('direct')).toBe(false)
  })
})

describe('resolveHostCommand', () => {
  it('answers the first file on PATH this process can run, as spawn would', async () => {
    const folders = folder('path-check')
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.constantFrom('runnable', 'not-runnable', 'folder', 'none'), {
          minLength: 1,
          maxLength: 5,
        }),
        async (entries) => {
          fs.rmSync(folders, { recursive: true, force: true })
          const dirs = entries.map((entry, index) => {
            const dir = path.join(folders, String(index))
            fs.mkdirSync(dir, { recursive: true })
            const file = path.join(dir, 'lwe-tool')
            if (entry === 'runnable') fs.writeFileSync(file, '#!/bin/sh\n', { mode: 0o755 })
            if (entry === 'not-runnable') fs.writeFileSync(file, '#!/bin/sh\n', { mode: 0o644 })
            if (entry === 'folder') fs.mkdirSync(file)
            return dir
          })
          process.env.PATH = dirs.join(path.delimiter)
          const first = entries.indexOf('runnable')
          expect(await resolveHostCommand('lwe-tool')).toBe(
            first === -1 ? undefined : path.join(dirs[first], 'lwe-tool'),
          )
        },
      ),
      params(30),
    )
  })
})

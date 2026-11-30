import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterAll, afterEach, describe, expect, it } from 'vite-plus/test'
import { hostCommandExists, resolveHostCommand } from './host'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lwe-host-'))
const folder = (name: string) => {
  const dir = path.join(root, name)
  fs.mkdirSync(dir, { recursive: true })
  return dir
}
const write = (dir: string, mode: number) => {
  const file = path.join(dir, 'lwe-backend')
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
    expect(await hostCommandExists('lwe-backend')).toBe(true)
  })

  it('passes over a copy without execute permission', async () => {
    const dir = folder('not-runnable')
    write(dir, 0o644)
    process.env.PATH = dir
    expect(await hostCommandExists('lwe-backend')).toBe(false)
  })

  it('keeps looking after a copy it cannot run', async () => {
    const blocked = folder('first')
    const runnable = folder('second')
    write(blocked, 0o644)
    write(runnable, 0o755)
    process.env.PATH = [blocked, runnable].join(path.delimiter)
    expect(await hostCommandExists('lwe-backend')).toBe(true)
  })

  it('checks a path as it is, and never counts a folder', async () => {
    const dir = folder('direct')
    expect(await hostCommandExists(write(dir, 0o755))).toBe(true)
    process.env.PATH = root
    expect(await hostCommandExists('direct')).toBe(false)
  })
})

describe('resolveHostCommand', () => {
  it('answers the first runnable copy on PATH', async () => {
    const blocked = folder('resolve-first')
    const runnable = folder('resolve-second')
    write(blocked, 0o644)
    const file = write(runnable, 0o755)
    process.env.PATH = [blocked, runnable].join(path.delimiter)
    expect(await resolveHostCommand('lwe-backend')).toBe(file)
  })

  it('is undefined when no copy can run', async () => {
    process.env.PATH = folder('resolve-empty')
    expect(await resolveHostCommand('lwe-backend')).toBeUndefined()
  })
})

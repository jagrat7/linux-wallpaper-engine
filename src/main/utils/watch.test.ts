import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vite-plus/test'
import { waitFor } from '#test/helpers/fake-commands'
import { watchPaths } from './watch'

// The watch on real folders, some of which do not exist yet when it starts.

let root: string
let changes: number
let close: () => void
const at = (...parts: string[]) => path.join(root, ...parts)

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'lwe-watch-'))
  changes = 0
  close = () => {}
})
afterEach(() => {
  close()
  fs.rmSync(root, { recursive: true, force: true })
})

const start = (...targets: string[]) => {
  close = watchPaths(targets, () => changes++)
}

/** Runs `act` and waits until the watch has seen it, and nothing more comes. */
const seen = async (act: () => void) => {
  const before = changes
  act()
  await waitFor(
    () => changes,
    (now) => now > before,
  )
  await quiet()
}
const quiet = async () => {
  let last = -1
  while (last !== changes) {
    last = changes
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

it('sees a file whose folders are made one at a time, then every change of it', async () => {
  const file = at('a', 'b', 'current')
  start(file)
  await seen(() => fs.mkdirSync(at('a')))
  await seen(() => fs.mkdirSync(at('a', 'b')))
  await seen(() => fs.writeFileSync(file, 'dawn'))
  await seen(() => fs.writeFileSync(file, 'dusk'))
  await seen(() => {
    fs.writeFileSync(at('a', 'b', 'next'), 'noon')
    fs.renameSync(at('a', 'b', 'next'), file)
  })
  await seen(() => fs.rmSync(at('a'), { recursive: true }))
  await seen(() => {
    fs.mkdirSync(at('a', 'b'), { recursive: true })
    fs.writeFileSync(file, 'dawn')
  })
  await seen(() => fs.writeFileSync(file, 'dusk'))
})

it('sees what a folder gets, also after the folder was replaced', async () => {
  const folder = at('walls')
  fs.mkdirSync(folder)
  start(folder)
  await seen(() => fs.writeFileSync(path.join(folder, '1.png'), ''))
  await seen(() => {
    fs.rmSync(folder, { recursive: true })
    fs.mkdirSync(folder)
  })
  await seen(() => fs.writeFileSync(path.join(folder, '2.png'), ''))
})

it('leaves the files beside a target alone', async () => {
  fs.writeFileSync(at('current'), 'dawn')
  start(at('current'), at('missing', 'current'))
  fs.writeFileSync(at('other'), 'noise')
  fs.mkdirSync(at('more'))
  await quiet()
  expect(changes).toBe(0)
  await seen(() => fs.writeFileSync(at('current'), 'dusk'))
})

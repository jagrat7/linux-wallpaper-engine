import * as fs from 'node:fs'
import * as path from 'node:path'
import fc from 'fast-check'
import { afterAll, beforeAll, expect, it } from 'vite-plus/test'
import {
  BROKEN_PATTERNS,
  COMPAT_IGNORE_PATTERNS,
  COMPATIBILITY_STATUSES,
  MINOR_PATTERNS,
  type CompatibilityStatus,
} from '@wallpaperx/contracts/compatibility'
import { bootApp, type TestApp } from '#test/helpers/app'
import { params, timeout } from '#test/helpers/arbitraries'
import { createTestEnv } from '#test/helpers/test-env'
import { CompatibilityService } from './compatibility'
import { RendererService } from './renderers/renderer'

// The compatibility service on real SQLite: the user's marks and scans in any
// order. A scan probes each wallpaper with the Wallpaper Engine renderer's own
// probe, which starts the fake host program; each wallpaper folder tells the fake what
// to write to stderr and whether to die. A probe that dies returns at once; one
// that keeps running takes the probe's full five seconds, so only one test waits.

const IDS = ['600000001', '600000002', '600000003', '600000004']
const env = createTestEnv({ wallpapers: IDS.map((id) => ({ id })) })
const folderOf = (id: string) => env.steam.folderOf({ id })
let app: TestApp

/** Makes the fake host program write `stderr` for wallpaper `id`, then die or keep running. */
const scriptHostProgram = (id: string, stderr: string, dies: boolean) => {
  fs.writeFileSync(path.join(folderOf(id), 'host-program-stderr.txt'), stderr)
  const exits = path.join(folderOf(id), 'host-program-exits')
  if (dies) fs.writeFileSync(exits, '')
  else fs.rmSync(exits, { force: true })
}

let service: CompatibilityService['Service']
/** The probe the app hands a scan: the Wallpaper Engine renderer's. */
let probe: Parameters<typeof service.scanAll>[1]

const WALLPAPERS = IDS.map((id) => ({
  id,
  provider: 'steam' as const,
  title: id,
  path: folderOf(id),
}))

beforeAll(async () => {
  app = await bootApp(env)
  await app.seedLibrary(
    WALLPAPERS.map((wallpaper) => ({ id: `steam:${wallpaper.id}`, path: wallpaper.path })),
  )
  service = app.service(CompatibilityService)
  const renderer = app.service(RendererService)
  probe = (wallpaperPath) => renderer.probe(wallpaperPath)
})
afterAll(async () => {
  await app.quit()
  env.dispose()
})

const LINES = [
  'Segmentation fault (core dumped)',
  'GLFW error 65543: GLX: Failed to create context',
  'Missing texture materials/clouds.png',
  'WARNING: shader effects/blur not supported',
  'SceneScript: unknown function',
  'The platform does not provide the window position',
  'Loading scene.pkg',
  'fps: 60',
  '',
  '   ',
]
const stderrOutput = fc
  .array(fc.constantFrom(...LINES), { maxLength: 4 })
  .map((lines) => lines.join('\n'))

/** The status and errors host program output gives, as the classification rules say. */
const classify = (stderr: string, exitedEarly: boolean) => {
  const lines = stderr
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !COMPAT_IGNORE_PATTERNS.some((p) => p.test(line)))
  const broken = lines.find((line) => BROKEN_PATTERNS.some((p) => p.test(line)))
  if (broken !== undefined) return { status: 'broken' as const, errors: [broken] }
  if (exitedEarly) return { status: 'broken' as const, errors: ['Process exited unexpectedly'] }
  const minor = lines.filter((line) => MINOR_PATTERNS.some((p) => p.test(line)))
  return minor.length > 0
    ? { status: 'minor' as const, errors: minor }
    : { status: 'perfect' as const, errors: [] }
}

type Model = Map<
  string,
  { status: CompatibilityStatus; source: 'scan' | 'manual'; errors: string[] }
>

const check = async (model: Model) => {
  const report = await app.run(service.getScanReport)
  expect(
    report
      .map(({ wallpaperId, status, source, errors }) => ({ wallpaperId, status, source, errors }))
      .toSorted((a, b) => (a.wallpaperId < b.wallpaperId ? -1 : 1)),
  ).toEqual(
    [...model]
      .map(([wallpaperId, result]) => ({ wallpaperId, ...result }))
      .toSorted((a, b) => (a.wallpaperId < b.wallpaperId ? -1 : 1)),
  )
  expect(await app.run(service.getCompatibilityMap)).toEqual(
    Object.fromEntries([...model].map(([id, { status }]) => [id, status])),
  )
}

class Mark implements fc.AsyncCommand<Model, null> {
  constructor(
    readonly id: string,
    readonly status: CompatibilityStatus,
  ) {}
  check = () => true
  async run(model: Model) {
    await app.run(service.setCompatibility(`steam:${this.id}`, this.status))
    model.set(`steam:${this.id}`, { status: this.status, source: 'manual', errors: [] })
    await check(model)
  }
  toString = () => `mark(${this.id}, ${this.status})`
}

// Every host program here dies after writing its stderr, so a scan takes no time
class Scan implements fc.AsyncCommand<Model, null> {
  constructor(readonly outputs: string[]) {}
  check = () => true
  async run(model: Model) {
    IDS.forEach((id, index) => scriptHostProgram(id, this.outputs[index] ?? '', true))
    const untested = IDS.filter((id) => !model.has(`steam:${id}`))

    const result = await app.run(service.scanAll(WALLPAPERS, probe))

    expect(result).toEqual({ total: untested.length, scanned: untested.length })
    IDS.forEach((id, index) => {
      if (!untested.includes(id)) return
      model.set(`steam:${id}`, { source: 'scan', ...classify(this.outputs[index] ?? '', true) })
    })
    expect(service.getScanProgress()).toMatchObject({ running: false, total: 0, scanned: 0 })
    await check(model)
  }
  toString = () => `scan(${JSON.stringify(this.outputs)})`
}

it(
  'keeps every mark the user set, and scans only what has no result, classifying its output',
  async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.commands(
          [
            fc
              .tuple(fc.constantFrom(...IDS), fc.constantFrom(...COMPATIBILITY_STATUSES))
              .map(([id, status]) => new Mark(id, status)),
            fc
              .array(stderrOutput, { minLength: IDS.length, maxLength: IDS.length })
              .map((outputs) => new Scan(outputs)),
          ],
          { maxCommands: 8 },
        ),
        async (cmds) => {
          await app.sql('DELETE FROM compatibility')
          await fc.asyncModelRun(() => ({ model: new Map(), real: null }), cmds)
        },
      ),
      params(20),
    )
  },
  timeout(20_000),
)

it(
  "scans a host program that keeps running for the probe's five seconds, by what it wrote",
  async () => {
    await app.sql('DELETE FROM compatibility')
    const outputs = [
      'Loading scene.pkg\nfps: 60',
      'Missing texture materials/clouds.png\nLoading scene.pkg',
      'Segmentation fault (core dumped)',
    ]
    outputs.forEach((stderr, index) => scriptHostProgram(IDS[index], stderr, false))
    await app.run(service.setCompatibility(`steam:${IDS[3]}`, 'major'))

    // Three probes run at once, so the scan takes one probe's time
    expect(await app.run(service.scanAll(WALLPAPERS, probe))).toEqual({ total: 3, scanned: 3 })

    const map = await app.run(service.getCompatibilityMap)
    expect(outputs.map((_, index) => map[`steam:${IDS[index]}`])).toEqual(
      outputs.map((stderr) => classify(stderr, false).status),
    )
    expect(outputs.map((stderr) => classify(stderr, false).status)).toEqual([
      'perfect',
      'minor',
      'broken',
    ])
    expect(env.liveHostPrograms()).toEqual([])
  },
  timeout(15_000),
)

it('refuses a mark on a wallpaper the library has no row for', async () => {
  await expect(
    app.run(service.setCompatibility('steam:not-in-library', 'perfect')),
  ).rejects.toThrow()
  expect(await app.run(service.getCompatibilityMap)).not.toHaveProperty('steam:not-in-library')
})

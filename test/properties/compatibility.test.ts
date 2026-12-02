import fc from 'fast-check'
import { afterAll, beforeAll, expect, it } from 'vite-plus/test'
import {
  BROKEN_PATTERNS,
  COMPAT_IGNORE_PATTERNS,
  COMPATIBILITY_STATUSES,
  MINOR_PATTERNS,
  type CompatibilityStatus,
} from '@wallpaperx/contracts/compatibility'
import { bootApp, type TestApp } from '../helpers/app'
import { params, timeout } from '../helpers/arbitraries'
import { createTestEnv } from '../helpers/test-env'

// The compatibility service on real SQLite: the user's marks and scans in any
// order. A scan probes through the function its caller hands in, here one that
// answers with generated backend output, so no backend runs for five seconds.

const env = createTestEnv()
const IDS = ['600000001', '600000002', '600000003', '600000004']
let app: TestApp

const loadCompatibility = async (of: TestApp) =>
  (await of.load('compatibility')).compatibilityService
let service: Awaited<ReturnType<typeof loadCompatibility>>

beforeAll(async () => {
  app = await bootApp(env)
  await app.seedLibrary(IDS.map((id) => ({ id: `steam:${id}`, path: `/library/${id}` })))
  service = await loadCompatibility(app)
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
const probeOutput = fc.record({
  stderr: fc.array(fc.constantFrom(...LINES), { maxLength: 4 }).map((lines) => lines.join('\n')),
  exitedEarly: fc.boolean(),
})
type ProbeOutput = typeof probeOutput extends fc.Arbitrary<infer T> ? T : never

/** The status and errors backend output gives, as the classification rules say. */
const classify = ({ stderr, exitedEarly }: ProbeOutput) => {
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
  const report = await service.getScanReport()
  expect(
    report
      .map(({ wallpaperId, status, source, errors }) => ({ wallpaperId, status, source, errors }))
      .toSorted((a, b) => (a.wallpaperId < b.wallpaperId ? -1 : 1)),
  ).toEqual(
    [...model]
      .map(([wallpaperId, result]) => ({ wallpaperId, ...result }))
      .toSorted((a, b) => (a.wallpaperId < b.wallpaperId ? -1 : 1)),
  )
  expect(await service.getCompatibilityMap()).toEqual(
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
    await service.setCompatibility(`steam:${this.id}`, this.status)
    model.set(`steam:${this.id}`, { status: this.status, source: 'manual', errors: [] })
    await check(model)
  }
  toString = () => `mark(${this.id}, ${this.status})`
}

class Scan implements fc.AsyncCommand<Model, null> {
  constructor(readonly outputs: ProbeOutput[]) {}
  check = () => true
  async run(model: Model) {
    const wallpapers = IDS.map((id) => ({
      id,
      provider: 'steam' as const,
      title: id,
      path: `/library/${id}`,
    }))
    const outputs = new Map(
      wallpapers.map((wallpaper, index) => [wallpaper.path, this.outputs[index]]),
    )
    const untested = wallpapers.filter((wallpaper) => !model.has(`steam:${wallpaper.id}`))

    const result = await service.scanAll(wallpapers, async (path) => outputs.get(path))

    expect(result).toEqual({ total: untested.length, scanned: untested.length })
    for (const wallpaper of untested) {
      const output = outputs.get(wallpaper.path)
      if (output) model.set(`steam:${wallpaper.id}`, { source: 'scan', ...classify(output) })
    }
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
              .array(probeOutput, { minLength: IDS.length, maxLength: IDS.length })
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

it('refuses a mark on a wallpaper the library has no row for', async () => {
  await expect(service.setCompatibility('steam:not-in-library', 'perfect')).rejects.toThrow()
  expect(await service.getCompatibilityMap()).not.toHaveProperty('steam:not-in-library')
})

import * as fs from 'node:fs'
import * as path from 'node:path'
import fc from 'fast-check'
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'
import type { WallpaperKey } from '@wallpaperx/contracts/provider'
import { pickRandomWallpaper } from '@wallpaperx/contracts/utils/wallpaper-key'
import { bootApp, type TestApp } from '#test/helpers/app'
import { params, timeout, wallpaperOverrides } from '#test/helpers/arbitraries'
import { createTestEnv } from '#test/helpers/test-env'
import { CompatibilityService } from '../compatibility'
import { ProviderService } from './provider'

// The library the providers keep in SQLite: scans of a Steam library whose
// folders come and go, the lookups a screen item's id leads to, and each
// wallpaper's overrides, read back the way the renderer reads them at start.

const IDS = ['700000001', '700000002', '700000003', '700000004', '700000005']
const keyOf = (id: string): WallpaperKey => `steam:${id}`
const env = createTestEnv()
let app: TestApp

let providers: ProviderService['Service']

beforeAll(async () => {
  app = await bootApp(env)
  providers = app.service(ProviderService)
})
afterAll(async () => {
  await app.quit()
  env.dispose()
})

/** Puts exactly `present` on disk, then has every provider scan afresh, as the Refresh button does. */
const scan = async (present: ReadonlySet<string>) => {
  for (const id of IDS) {
    if (present.has(id)) env.steam.add({ id, title: `Wallpaper ${id}` })
    else env.steam.remove({ id })
  }
  await app.run(providers.refreshLibrary())
  return app.run(providers.readLibrary({ settled: true }))
}

describe('the library', () => {
  it(
    'lists what is on disk now, and keeps a wallpaper that went with its history until it comes back',
    async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.array(fc.subarray(IDS), { minLength: 1, maxLength: 5 }),
          fc.subarray(IDS),
          async (states, stamped) => {
            await app.sql('DELETE FROM wallpapers')
            const seen = new Set<string>()
            const applied = new Map<string, number>()
            for (const state of states) {
              const present = new Set(state)
              const library = await scan(present)
              for (const id of present) seen.add(id)

              expect(library.map((wallpaper) => wallpaper.id).toSorted()).toEqual(
                [...present].toSorted(),
              )
              expect(library.map((wallpaper) => wallpaper.title)).toEqual(
                library.map((wallpaper) => wallpaper.title).toSorted((a, b) => a.localeCompare(b)),
              )

              // Every wallpaper ever scanned is still found, in the order asked, off disk or not
              const asked = [...IDS, '404'].toReversed().map(keyOf)
              const found = await app.run(providers.findWallpapers(asked))
              expect(found.map(({ id, onDisk }) => ({ id, onDisk }))).toEqual(
                asked
                  .filter((key) => seen.has(key.slice('steam:'.length)))
                  .map((key) => ({ id: key, onDisk: present.has(key.slice('steam:'.length)) })),
              )

              // What was applied before, on disk since or not, is still known
              for (const wallpaper of library) {
                expect(wallpaper.lastAppliedAt).toBe(applied.get(wallpaper.id))
              }
              for (const id of stamped.filter((one) => present.has(one))) {
                await app.run(providers.stampApplied(keyOf(id)))
                const [row] = await app.sql<{ last_applied_at: number }>(
                  'SELECT last_applied_at FROM wallpapers WHERE id = ?',
                  [keyOf(id)],
                )
                applied.set(id, row.last_applied_at)
              }
            }
          },
        ),
        params(10),
      )
    },
    timeout(20_000),
  )

  it('probes a video once, over relaunches too, and again when its files change or the probe failed', async () => {
    fs.rmSync(path.join(env.bin.binDir, 'ffprobe'), { force: true })
    env.stub('ffprobe', [{ script: 'read -r size < "${@: -1}"; echo "$size"' }])
    const id = '700000009'
    const folder = env.steam.add({ id, title: 'First', type: 'video' })
    const video = path.join(folder, 'clip.mp4')
    const read = async () => {
      await app.run(providers.refreshLibrary())
      const library = await app.run(providers.readLibrary({ settled: true }))
      const found = library.find((wallpaper) => wallpaper.id === id)
      return { title: found?.title, resolution: found?.resolution, size: found?.fileSize }
    }
    const project = fs.statSync(path.join(folder, 'project.json')).size
    const hd = { width: 1920, height: 1080 }

    fs.writeFileSync(video, 'moov atom not found\n')
    expect((await read()).resolution).toEqual({ width: 0, height: 0 })
    fs.writeFileSync(video, '1920,1080\n'.padEnd(20))
    expect(await read()).toEqual({ title: 'First', resolution: hd, size: project + 20 })

    const probes = env.calls('ffprobe').length
    await app.quit()
    app = await bootApp(env)
    providers = app.service(ProviderService)
    expect((await read()).resolution).toEqual(hd)
    env.steam.add({ id, title: 'Again', type: 'video' })
    expect(await read()).toEqual({ title: 'Again', resolution: hd, size: project + 20 })
    expect(env.calls('ffprobe')).toHaveLength(probes)

    const { mtimeMs } = fs.statSync(folder)
    fs.writeFileSync(video, '3840,2160\n'.padEnd(30))
    expect(fs.statSync(folder).mtimeMs).toBe(mtimeMs)
    expect(await read()).toEqual({
      title: 'Again',
      resolution: { width: 3840, height: 2160 },
      size: project + 30,
    })

    const sameSize = path.join(env.root, 'same-size.mp4')
    fs.writeFileSync(sameSize, '2560,1440\n'.padEnd(30))
    fs.renameSync(sameSize, video)
    expect(await read()).toEqual({
      title: 'Again',
      resolution: { width: 2560, height: 1440 },
      size: project + 30,
    })

    fs.mkdirSync(path.join(folder, 'sounds'))
    fs.writeFileSync(path.join(folder, 'sounds', 'rain.ogg'), 'rain')
    expect((await read()).size).toBe(project + 34)

    const outside = path.join(env.root, 'outside.mp4')
    fs.writeFileSync(outside, '1280,720\n')
    fs.rmSync(video)
    fs.symlinkSync(outside, video)
    expect((await read()).resolution).toEqual({ width: 1280, height: 720 })
    fs.writeFileSync(outside, '1920,1080\n')
    expect((await read()).resolution).toEqual(hd)

    const moved = path.join(env.root, 'moved')
    fs.renameSync(folder, moved)
    fs.symlinkSync(moved, folder)
    fs.rmSync(video)
    fs.writeFileSync(video, '1280,720\n')
    expect((await read()).resolution).toEqual({ width: 1280, height: 720 })
    fs.writeFileSync(video, '1920,1080\n')
    expect((await read()).resolution).toEqual(hd)

    env.steam.remove({ id })
    expect((await read()).title).toBeUndefined()
  })

  it('picks a random wallpaper away from the ones the screens show, unless they show them all', async () => {
    await app.sql('DELETE FROM wallpapers')
    const wallpapers = await scan(new Set(IDS))
    fc.assert(
      fc.property(fc.subarray(IDS), (showing) => {
        const picked = pickRandomWallpaper(wallpapers, new Set(showing.map(keyOf)))
        if (showing.length < IDS.length) expect(showing).not.toContain(picked.id)
        else expect(IDS).toContain(picked.id)
      }),
      params(50),
    )
  })
})

describe('one wallpaper', () => {
  it(
    'is named by its folder: a saved one by its id, a Workshop folder no scan saved by the id its path gives, any other none',
    async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.subarray(IDS),
          fc.stringMatching(/^[1-9][0-9]{8,9}$/),
          fc.constantFrom('/tmp/elsewhere/123456789', '/', 'relative/700000001'),
          async (present, unsaved, outside) => {
            await app.sql('DELETE FROM wallpapers')
            await scan(new Set(present))
            for (const id of present) {
              expect(await app.run(providers.claimWallpaper(env.steam.folderOf({ id })))).toEqual({
                id: keyOf(id),
                kind: 'wallpaper-engine',
              })
            }

            // A folder applied right after it downloaded, before a scan, gets a row
            const fresh = IDS.includes(unsaved) ? `${unsaved}0` : unsaved
            const folder = path.join(env.steam.workshopDir, fresh)
            expect(await app.run(providers.claimWallpaper(folder))).toEqual({
              id: keyOf(fresh),
              kind: 'wallpaper-engine',
            })
            expect(await app.run(providers.findWallpapers([keyOf(fresh)]))).toEqual([
              expect.objectContaining({ id: keyOf(fresh), folder }),
            ])

            expect(await app.run(providers.claimWallpaper(outside))).toBeNull()
          },
        ),
        params(10),
      )
    },
    timeout(20_000),
  )

  it(
    'keeps the overrides saved last, clears them when none are saved, and leaves compatibility alone',
    async () => {
      const compatibilityService = app.service(CompatibilityService)
      await app.sql('DELETE FROM wallpapers')
      await scan(new Set(IDS))
      const key = keyOf(IDS[0])
      await app.run(compatibilityService.setCompatibility(key, 'minor'))

      await fc.assert(
        fc.asyncProperty(
          fc.array(wallpaperOverrides, { minLength: 1, maxLength: 4 }),
          async (saves) => {
            for (const overrides of saves) await app.run(providers.saveOverrides(key, overrides))
            expect(await app.run(providers.readOverrides(key))).toEqual(saves.at(-1))

            await app.run(providers.saveOverrides(key, {}))
            expect(await app.run(providers.readOverrides(key))).toEqual({})
            expect((await app.run(compatibilityService.getCompatibilityMap))[key]).toBe('minor')
          },
        ),
        params(20),
      )

      await expect(app.run(providers.saveOverrides(keyOf('404'), { volume: 5 }))).rejects.toThrow()
      expect(await app.run(providers.readOverrides(keyOf('404')))).toEqual({})
    },
    timeout(20_000),
  )

  it('reads overrides of the wrong type as none, rather than passing them to the backend', async () => {
    await app.sql('DELETE FROM wallpapers')
    await scan(new Set(IDS))
    const key = keyOf(IDS[1])
    await fc.assert(
      fc.asyncProperty(
        fc.oneof(
          fc.record({ volume: fc.string() }),
          fc.record({ scaling: fc.constantFrom('zoom', 7, null) }),
          fc.record({ customProperties: fc.constant({ speed: 3 }) }),
          fc.constant('not json'),
        ),
        async (bad) => {
          await app.sql(
            `INSERT INTO wallpaper_overrides (wallpaper_id, overrides, updated_at) VALUES (?, ?, 0)
             ON CONFLICT (wallpaper_id) DO UPDATE SET overrides = excluded.overrides`,
            [key, typeof bad === 'string' ? bad : JSON.stringify(bad)],
          )
          expect(await app.run(providers.readOverrides(key))).toEqual({})
        },
      ),
      params(20),
    )
  })
})

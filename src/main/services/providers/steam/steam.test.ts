import * as fs from 'node:fs'
import { join } from 'node:path'
import { Effect, Exit, Scope } from 'effect'
import { STEAM_PROJECTS_FOLDER } from '@wallpaperx/contracts/utils/wallpaper-key'
import fc from 'fast-check'
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'
import { AGE_RATINGS, AGE_RATING_VALUES } from '@wallpaperx/contracts/wallpaper'
import { bootApp, onInvalidate, type TestApp } from '#test/helpers/app'
import { anyTitle, params, timeout, workshopId as anyWorkshopId } from '#test/helpers/arbitraries'
import { waitFor } from '#test/helpers/fake-commands'
import type { FakeWallpaper } from '#test/helpers/steam-library'
import { createTestEnv } from '#test/helpers/test-env'
import { InvalidationService } from '../../invalidation'
import { PlaylistService } from '../../playlists/playlist'
import { RemoteService } from '../../remotes/remote'
import { SteamProvider } from './steam'

// The Steam provider on a Steam library fast-check writes to disk.

const env = createTestEnv()
let app: TestApp

// Where the providers these tests build keep their watches, as the provider service's layer does
const scope = Effect.runSync(Scope.make())

/** A Steam provider wired as the provider service wires its own: the app's libraries, remote and invalidation. */
const steamProviderOf = (of: TestApp) => {
  const playlist = of.service(PlaylistService)
  const remotes = of.service(RemoteService)
  const invalidation = of.service(InvalidationService)
  return of.run(
    SteamProvider.make({
      roots: playlist.resolveSteamLibraryPaths(),
      saved: Effect.succeed([]),
      remote: () => remotes.remoteFor('steam'),
      announce: () => invalidation.emit('wallpaper.getWallpapers'),
    }).pipe(Scope.provide(scope)),
  )
}

beforeAll(async () => {
  app = await bootApp(env)
})
afterAll(async () => {
  await Effect.runPromise(Scope.close(scope, Exit.void))
  await app.quit()
  env.dispose()
})

const byBytes = (a: string, b: string) => Buffer.compare(Buffer.from(a), Buffer.from(b))

// ── The Steam provider ─────────────────────────────────────────────────────

const presetName = fc
  .string({ unit: 'grapheme', minLength: 1, maxLength: 12 })
  .filter((name) => !name.includes('/') && name !== '.' && name !== '..' && !name.includes('\0'))

const fakeWallpaper: fc.Arbitrary<FakeWallpaper> = fc.record({
  preset: fc.boolean(),
  id: fc.oneof(anyWorkshopId, presetName),
  title: anyTitle,
  type: fc.constantFrom('scene', 'Video', 'WEB', 'application', 'hologram'),
  tags: fc.array(fc.string({ maxLength: 6 }), { maxLength: 3 }),
  contentrating: fc.constantFrom('Everyone', 'Questionable', 'Mature', 'Unrated'),
  project: fc.constantFrom('ok', 'ok', 'ok', 'missing', 'corrupt'),
})

const KNOWN_TYPES = ['scene', 'video', 'web', 'application']

/** What the provider must read from `wallpapers`: Workshop folders first, the first readable of an id wins. */
const expectedLibrary = (wallpapers: readonly FakeWallpaper[]) => {
  const ordered = [
    ...wallpapers.filter((wallpaper) => !wallpaper.preset),
    ...wallpapers.filter((wallpaper) => wallpaper.preset),
  ]
  const seen = new Set<string>()
  const read = []
  for (const wallpaper of ordered) {
    if (seen.has(wallpaper.id) || wallpaper.project !== 'ok') continue
    seen.add(wallpaper.id)
    const type = wallpaper.type?.toLowerCase() ?? 'scene'
    read.push({
      id: wallpaper.id,
      workshopId: wallpaper.preset ? undefined : wallpaper.id,
      title: wallpaper.title,
      type: KNOWN_TYPES.includes(type) ? type : 'scene',
      tags: wallpaper.tags,
      ageRating: AGE_RATING_VALUES.find(
        (rating) => AGE_RATINGS[rating].workshopTag === wallpaper.contentrating,
      ),
      path: env.steam.folderOf(wallpaper),
      installed: true,
    })
  }
  return read.toSorted((a, b) => byBytes(a.path, b.path))
}

describe('the Steam provider', () => {
  it(
    'reads exactly the readable wallpapers of a generated library',
    async () => {
      const steamProvider = await steamProviderOf(app)
      await fc.assert(
        fc.asyncProperty(
          fc.uniqueArray(fakeWallpaper, {
            maxLength: 6,
            selector: (wallpaper) => `${wallpaper.preset}/${wallpaper.id}`,
          }),
          async (wallpapers) => {
            fs.rmSync(env.steam.workshopDir, { recursive: true, force: true })
            fs.rmSync(env.steam.presetsDir, { recursive: true, force: true })
            fs.mkdirSync(env.steam.workshopDir, { recursive: true })
            fs.mkdirSync(env.steam.presetsDir, { recursive: true })
            for (const wallpaper of wallpapers) env.steam.add(wallpaper)

            const read = await app.run(steamProvider.query({ fresh: true }))

            expect(
              read
                .map(({ id, workshopId, title, type, tags, ageRating, path, installed }) => ({
                  id,
                  workshopId,
                  title,
                  type,
                  tags,
                  ageRating,
                  path,
                  installed,
                }))
                .toSorted((a, b) => byBytes(a.path ?? '', b.path ?? '')),
            ).toEqual(expectedLibrary(wallpapers))
            expect(read.every((wallpaper) => wallpaper.provider === 'steam')).toBe(true)
            expect(steamProvider.status()).toEqual({ state: 'ready' })
          },
        ),
        params(12),
      )
    },
    timeout(20_000),
  )

  it('answers from its last scan until the folders change, then announces the change', async () => {
    const steamProvider = await steamProviderOf(app)
    env.steam.add({ id: 'kept-preset', preset: true })
    const before = await app.run(steamProvider.query({ fresh: true }))
    const announced: string[] = []
    const unsubscribe = onInvalidate(app.runtime, (key) => announced.push(key))

    env.steam.add({ id: '400000001' })
    expect(await app.run(steamProvider.query())).toBe(before)
    await waitFor(
      () => announced,
      (keys) => keys.includes('wallpaper.getWallpapers'),
    )
    expect((await app.run(steamProvider.query())).map((wallpaper) => wallpaper.id)).toContain(
      '400000001',
    )
    unsubscribe()

    // A preset has no Workshop item, so it is refused without asking Steam
    expect(
      await app.run(Effect.flip(steamProvider.mutate({ kind: 'remove', id: 'kept-preset' }))),
    ).toMatchObject({
      _tag: 'ProviderRejected',
      message: 'Presets that ship with Wallpaper Engine cannot be removed',
    })
  })

  it('lists a saved scene project without a Workshop item, and leaves deleting it to the Create page', async () => {
    const steamProvider = await steamProviderOf(app)
    const folder = join(env.steam.root, STEAM_PROJECTS_FOLDER, 'wpx-dusk')
    fs.mkdirSync(folder, { recursive: true })
    fs.writeFileSync(
      join(folder, 'project.json'),
      JSON.stringify({ title: 'Dusk', type: 'scene', file: 'scene.json', preview: 'preview.jpg' }),
    )

    const project = (await app.run(steamProvider.query({ fresh: true }))).find(
      ({ id }) => id === 'wpx-dusk',
    )
    expect(project).toMatchObject({ title: 'Dusk', type: 'scene', path: folder })
    expect(project?.workshopId).toBeUndefined()
    expect(project?.thumbnail).toBe(join(folder, 'preview.jpg'))
    expect(
      await app.run(Effect.flip(steamProvider.mutate({ kind: 'remove', id: 'wpx-dusk' }))),
    ).toMatchObject({
      _tag: 'ProviderRejected',
      message: 'Delete your own projects on the Create page',
    })
  })
})

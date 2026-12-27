import * as fs from 'node:fs'
import fc from 'fast-check'
import { Effect } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'
import type { PlaylistDraft, PlaylistSettings } from '@wallpaperx/contracts/playlist'
import type { WallpaperKey } from '@wallpaperx/contracts/provider'
import type { RenderSession, StartError } from '@wallpaperx/contracts/renderer'
import { bootApp, type TestApp } from '#test/helpers/app'
import { anyTitle, params, timeout } from '#test/helpers/arbitraries'
import { waitFor } from '#test/helpers/fake-commands'
import { createTestEnv } from '#test/helpers/test-env'
import { engineFlags } from '#test/helpers/engine-flags'
import { RendererService } from '../renderers/renderer'
import { PlaylistService } from './playlist'

// The playlist service on real SQLite, and the playlist runner starting the fake
// host program through the Wallpaper Engine renderer, writing Wallpaper Engine's config.json.

const env = createTestEnv()
let app: TestApp

/** A renderer's start, run: its sessions, or why it failed and the message, if it has one. */
const startResult = (start: Effect.Effect<RenderSession[], StartError>) =>
  app.run(
    start.pipe(
      Effect.map((sessions) => ({ ok: true as const, sessions })),
      Effect.catch(({ reason, message }) =>
        Effect.succeed({ ok: false as const, reason, ...(message && { message }) }),
      ),
    ),
  )

beforeAll(async () => {
  app = await bootApp(env)
})
afterAll(async () => {
  await app.quit()
  env.dispose()
})

const byBytes = (a: string, b: string) => Buffer.compare(Buffer.from(a), Buffer.from(b))

// ── Playlists in SQLite ────────────────────────────────────────────────────

// The library: 1–4 on disk, 5–6 saved but their files gone
const LIBRARY = ['1', '2', '3', '4', '5', '6'].map((id) => ({
  key: `steam:30000000${id}` as WallpaperKey,
  folder: env.steam.folderOf({ id: `30000000${id}` }),
  onDisk: Number(id) <= 4,
}))
const UNKNOWN = 'steam:404' as WallpaperKey

const seedLibrary = async () => {
  for (const { folder, onDisk } of LIBRARY) {
    if (onDisk) fs.mkdirSync(folder, { recursive: true })
  }
  await app.seedLibrary(
    LIBRARY.map(({ key, folder, onDisk }) => ({ id: key, path: folder, onDisk })),
  )
}

const settings: fc.Arbitrary<PlaylistSettings> = fc.record(
  {
    delay: fc.oneof(
      fc.integer({ min: 1, max: 600 }),
      fc.double({ min: 0.01, max: 600, noNaN: true }),
    ),
    timeunit: fc.constantFrom('seconds', 'minutes', 'hours'),
    mode: fc.constant('timer'),
    order: fc.constantFrom('sequential', 'random'),
    updateonpause: fc.boolean(),
    videosequence: fc.boolean(),
    overrides: fc.record(
      {
        volume: fc.integer({ min: 0, max: 100 }),
        audioProcessing: fc.boolean(),
        scaling: fc.constantFrom('default', 'fill', 'fit', 'stretch'),
        disableMouse: fc.boolean(),
        disableParallax: fc.boolean(),
        disableParticles: fc.boolean(),
      },
      { requiredKeys: [] },
    ),
  },
  { requiredKeys: ['delay', 'timeunit', 'mode', 'order', 'updateonpause', 'videosequence'] },
)

const NAMES = ['Evenings', 'Random Mix', 'Ünïcødé ✨', '日本語 🎌', `a"b'c`]
const playlistDraft = (keys: fc.Arbitrary<WallpaperKey>): fc.Arbitrary<PlaylistDraft> =>
  fc.record({
    name: fc.oneof(fc.constantFrom(...NAMES), anyTitle),
    items: fc.array(keys, { maxLength: 6 }),
    settings,
  })
const knownKey = fc.constantFrom(...LIBRARY.map(({ key }) => key))
const anyKey = fc.oneof(
  { weight: 8, arbitrary: knownKey },
  { weight: 1, arbitrary: fc.constant(UNKNOWN) },
)

/** The playlist routes on `of`, which answer a refusal as the editor shows it. */
const playlistCaller = async (of: TestApp) => {
  const { inProcessCaller } = await import('#test/helpers/rpc')
  const { PlaylistRpcs } = await import('../../../shared/rpc/playlist')
  const { PlaylistHandlers } = await import('../../rpc/routes/playlist')
  return inProcessCaller(PlaylistRpcs, PlaylistHandlers, of.runtime)
}

type Model = Map<string, PlaylistDraft>
interface Real {
  app: TestApp
  service: PlaylistService['Service']
  rpc: Awaited<ReturnType<typeof playlistCaller>>
}

/** What a write must answer for `draft` saved as `id` over `model`, by the documented checks in order. */
const refusal = (model: Model, id: string | null, next: PlaylistDraft) => {
  if (id !== null && !model.has(id)) return 'Playlist not found'
  if ([...model].some(([other, saved]) => other !== id && saved.name === next.name)) {
    return 'A playlist with this name already exists'
  }
  const unknown = [...new Set(next.items)].find((item) => item === UNKNOWN)
  return unknown === undefined ? null : `Wallpaper not in the library: ${unknown}`
}

const checkPlaylists = async (model: Model, real: Real) => {
  const saved = await real.app.run(real.service.getPlaylists)
  expect(
    saved.map(({ id, name, items, settings: s }) => ({ id, name, items, settings: s })),
  ).toEqual(
    [...model]
      .map(([id, playlist]) => ({ id, ...playlist }))
      .toSorted((a, b) => byBytes(a.name, b.name)),
  )
  for (const [id, playlist] of model) {
    expect(await real.app.run(real.service.getPlaylist({ id }))).toMatchObject({ id, ...playlist })
  }
}

class Create implements fc.AsyncCommand<Model, Real> {
  constructor(readonly draft: PlaylistDraft) {}
  check = () => true
  async run(model: Model, real: Real) {
    const result = await real.rpc('playlist.create', this.draft)
    const refused = refusal(model, null, this.draft)
    if (refused === null) {
      expect(result).toMatchObject({ success: true })
      model.set(String(result.id), structuredClone(this.draft))
    } else {
      expect(result).toEqual({ success: false, error: refused })
    }
    await checkPlaylists(model, real)
  }
  toString = () => `create(${JSON.stringify(this.draft.name)}, ${this.draft.items.length} items)`
}

class Update implements fc.AsyncCommand<Model, Real> {
  constructor(
    readonly pick: number,
    readonly draft: PlaylistDraft,
  ) {}
  check = () => true
  async run(model: Model, real: Real) {
    const ids = [...model.keys()]
    // Past the end names a playlist that is not there
    const id = ids[this.pick] ?? 'gone'
    const result = await real.rpc('playlist.update', { id, playlist: this.draft })
    const refused = refusal(model, id, this.draft)
    if (refused === null) {
      expect(result).toEqual({ success: true })
      model.set(id, structuredClone(this.draft))
    } else {
      expect(result).toEqual({ success: false, error: refused })
    }
    await checkPlaylists(model, real)
  }
  toString = () => `update(#${this.pick}, ${JSON.stringify(this.draft.name)})`
}

class Delete implements fc.AsyncCommand<Model, Real> {
  constructor(readonly pick: number) {}
  check = () => true
  async run(model: Model, real: Real) {
    const id = [...model.keys()][this.pick] ?? 'gone'
    const result = await real.rpc('playlist.delete', { id })
    if (model.delete(id)) expect(result).toEqual({ success: true })
    else expect(result).toEqual({ success: false, error: 'Playlist not found' })
    await checkPlaylists(model, real)
  }
  toString = () => `delete(#${this.pick})`
}

class Relaunch implements fc.AsyncCommand<Model, Real> {
  check = () => true
  async run(model: Model, real: Real) {
    await real.app.quit()
    real.app = app = await bootApp(env)
    real.service = real.app.service(PlaylistService)
    real.rpc = await playlistCaller(real.app)
    await checkPlaylists(model, real)
  }
  toString = () => 'relaunch'
}

describe('playlists', () => {
  it(
    'save, refuse, order and survive a relaunch as a model of the rules says',
    async () => {
      await seedLibrary()
      const real: Real = {
        app,
        service: app.service(PlaylistService),
        rpc: await playlistCaller(app),
      }
      await fc.assert(
        fc.asyncProperty(
          fc.commands(
            [
              playlistDraft(anyKey).map((next) => new Create(next)),
              playlistDraft(anyKey).map((next) => new Create(next)),
              fc
                .tuple(fc.nat(4), playlistDraft(anyKey))
                .map(([pick, next]) => new Update(pick, next)),
              fc.nat(4).map((pick) => new Delete(pick)),
              fc.constant(new Relaunch()),
            ],
            { maxCommands: 12, size: 'max' },
          ),
          async (cmds) => {
            await real.app.sql('DELETE FROM playlists')
            await fc.asyncModelRun(() => ({ model: new Map(), real }), cmds)
          },
        ),
        params(10),
      )
    },
    timeout(20_000),
  )
})

// ── The playlist runner ────────────────────────────────────────────────────

/** `value` with each object as its list of entries, so comparing two also compares their key order. */
const keyOrder = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(keyOrder)
    : typeof value === 'object' && value !== null
      ? Object.entries(value).map(([key, entry]) => [key, keyOrder(entry)])
      : value

const steamEntry = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.record({
      name: fc.oneof(fc.constantFrom(...NAMES), anyTitle),
      items: fc.array(fc.string({ maxLength: 10 }), { maxLength: 2 }),
      settings: fc.record(
        { delay: fc.integer({ min: 1, max: 9 }), transition: fc.string() },
        {
          requiredKeys: [],
        },
      ),
      // A field only Wallpaper Engine writes, which must be kept
      wallpaperEngineOnly: fc.string({ maxLength: 4 }),
    }),
  },
  { weight: 1, arbitrary: fc.constantFrom<unknown>(42, 'not a playlist', null) },
)

describe('the playlist runner', () => {
  it(
    "starts the host program on the playlist and writes it into Steam's config, keeping everything else",
    async () => {
      await seedLibrary()
      const playlistService = app.service(PlaylistService)
      const wallpaperEngineRenderer =
        app.service(RendererService).renderers['linux-wallpaperengine']
      const screens = [env.screen('DP-1'), env.screen('HDMI-A-1')]

      await fc.assert(
        fc.asyncProperty(
          playlistDraft(knownKey),
          fc.array(steamEntry, { maxLength: 4 }),
          async (playlist, others) => {
            // A failed run leaves its host program; the next one starts without it
            for (const { pid } of env.liveHostPrograms()) process.kill(pid, 'SIGKILL')
            await waitFor(env.liveHostPrograms, (live) => live.length === 0)
            await app.sql('DELETE FROM playlists')
            const created = await app.run(playlistService.createPlaylist(playlist))
            expect(created.success).toBe(true)
            const config = {
              '?installdirectory': 'Z:\\steam',
              steamuser: {
                general: { browser: { filter: 'all' }, playlists: others },
                wallpaperconfig: { selectedwallpapers: {} },
              },
            }
            env.steam.writeConfig(JSON.stringify(config, null, 2))

            const started = await startResult(
              wallpaperEngineRenderer.start({
                screens,
                item: {
                  kind: 'wallpaper-engine',
                  wallpaperId: playlist.items[0] ?? LIBRARY[0].key,
                  playlistId: created.id,
                },
                onExit: () => {},
              }),
            )

            const folders = playlist.items.flatMap((key) =>
              LIBRARY.filter((wallpaper) => wallpaper.key === key && wallpaper.onDisk).map(
                (w) => w.folder,
              ),
            )
            if (playlist.items.length === 0 || folders.length === 0) {
              expect(started).toEqual({
                ok: false,
                reason: 'failed',
                message:
                  playlist.items.length === 0
                    ? 'Playlist has no wallpapers'
                    : 'None of the playlist’s wallpapers are installed',
              })
              expect(env.steam.readConfig()).toEqual(config)
              return
            }
            expect(started).toEqual({ ok: true, sessions: expect.anything() })
            if (!started.ok) return

            // The command line: the screens, the playlist by name, the global settings with its overrides
            // A playlist start does not wait out the early-exit check, so the fake may still be starting
            const live = await waitFor(
              env.liveHostPrograms,
              (hostPrograms) => hostPrograms.length > 0,
            )
            expect(live).toHaveLength(1)
            expect(live[0].args).toEqual([
              ...screens.flatMap((screen) => ['--screen-root', screen]),
              '--playlist',
              playlist.name,
              ...engineFlags(playlist.settings.overrides),
              '--assets-dir',
              env.steam.assetsDir,
            ])

            // Steam's config: this playlist by name, every other entry and field as it was
            const ours = {
              items: folders,
              settings: {
                delay: playlist.settings.delay,
                timeunit: playlist.settings.timeunit,
                mode: playlist.settings.mode,
                order: playlist.settings.order,
                updateonpause: playlist.settings.updateonpause,
                videosequence: playlist.settings.videosequence,
              },
            }
            const index = others.findIndex(
              (entry) =>
                typeof entry === 'object' &&
                entry !== null &&
                'name' in entry &&
                entry.name === playlist.name,
            )
            const before: unknown = others[index]
            const playlists =
              typeof before === 'object' && before !== null
                ? others.with(index, {
                    ...before,
                    ...ours,
                    settings: {
                      ...('settings' in before && typeof before.settings === 'object'
                        ? before.settings
                        : {}),
                      ...ours.settings,
                    },
                  })
                : [...others, { name: playlist.name, ...ours }]
            const written = env.steam.readConfig()
            const expected = {
              ...config,
              steamuser: {
                ...config.steamuser,
                general: { ...config.steamuser.general, playlists },
              },
            }
            expect(written).toEqual(expected)
            // Each key stays where Wallpaper Engine wrote it
            expect(keyOrder(written)).toEqual(keyOrder(expected))

            // Starting it again with nothing changed leaves the file alone
            const mtime = fs.statSync(env.steam.configPath).mtimeMs
            for (const session of started.sessions) await app.run(session.stop)
            const again = await startResult(
              wallpaperEngineRenderer.start({
                screens,
                item: {
                  kind: 'wallpaper-engine',
                  wallpaperId: LIBRARY[0].key,
                  playlistId: created.id,
                },
                onExit: () => {},
              }),
            )
            expect(fs.statSync(env.steam.configPath).mtimeMs).toBe(mtime)
            if (again.ok) for (const session of again.sessions) await app.run(session.stop)
            expect(env.liveHostPrograms()).toEqual([])
          },
        ),
        params(15),
      )
    },
    timeout(20_000),
  )
})

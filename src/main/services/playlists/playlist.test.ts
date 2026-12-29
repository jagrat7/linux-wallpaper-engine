import * as fs from 'node:fs'
import fc from 'fast-check'
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'
import type {
  DayNight,
  PlaylistDraft,
  PlaylistItem,
  PlaylistSettings,
  PlaylistWhen,
} from '@wallpaperx/contracts/playlist'
import type { WallpaperKey } from '@wallpaperx/contracts/provider'
import { bootApp, type TestApp } from '#test/helpers/app'
import { anyTitle, params, timeout } from '#test/helpers/arbitraries'
import { createTestEnv } from '#test/helpers/test-env'
import { PlaylistService } from './playlist'

// The playlist service on real SQLite, through the playlist routes. What a playlist
// plays is in services/rotation/rotation.test.ts.

const env = createTestEnv()
let app: TestApp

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
const anyWhen: fc.Arbitrary<PlaylistWhen> = fc.record(
  {
    scheme: fc.constantFrom('dark', 'light'),
    themes: fc
      .tuple(anyTitle, fc.array(anyTitle, { maxLength: 2 }))
      .map(([first, rest]): [string, ...string[]] => [first, ...rest]),
  },
  { requiredKeys: [] },
)
const itemOf = (keys: fc.Arbitrary<WallpaperKey>): fc.Arbitrary<PlaylistItem> =>
  fc
    .tuple(
      fc.oneof(
        { weight: 4, arbitrary: keys.map((id) => ({ kind: 'wallpaper' as const, id })) },
        { weight: 1, arbitrary: fc.constant({ kind: 'theme' as const }) },
      ),
      fc.option(anyWhen, { nil: undefined }),
    )
    .map(([item, when]) => (when ? { ...item, when } : item))
const minuteOfDay = fc.integer({ min: 0, max: 1439 })
const anyDayNight = (keys: fc.Arbitrary<WallpaperKey>): fc.Arbitrary<DayNight> =>
  fc.record(
    {
      source: fc.constantFrom('times', 'sun', 'theme'),
      sunrise: minuteOfDay,
      sunset: minuteOfDay,
      location: fc.record({
        latitude: fc.integer({ min: -90, max: 90 }),
        longitude: fc.integer({ min: -180, max: 180 }),
        city: fc.string(),
      }),
      items: fc.array(itemOf(keys), { maxLength: 4 }),
    },
    { requiredKeys: ['source', 'sunrise', 'sunset', 'items'] },
  )
const playlistDraft = (keys: fc.Arbitrary<WallpaperKey>): fc.Arbitrary<PlaylistDraft> =>
  fc.record(
    {
      name: fc.oneof(fc.constantFrom(...NAMES), anyTitle),
      items: fc.array(itemOf(keys), { maxLength: 6 }),
      settings,
      startWhen: anyWhen,
      dayNight: anyDayNight(keys),
    },
    { requiredKeys: ['name', 'items', 'settings'] },
  )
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
  const unknown = [...next.items, ...(next.dayNight?.items ?? [])].some(
    (item) => item.kind === 'wallpaper' && item.id === UNKNOWN,
  )
  return unknown ? `Wallpaper not in the library: ${UNKNOWN}` : null
}

const checkPlaylists = async (model: Model, real: Real) => {
  const saved = await real.app.run(real.service.getPlaylists)
  expect(
    saved.map(({ id, name, items, settings: s, startWhen, dayNight }) => ({
      id,
      name,
      items,
      settings: s,
      ...(startWhen && { startWhen }),
      ...(dayNight && { dayNight }),
    })),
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

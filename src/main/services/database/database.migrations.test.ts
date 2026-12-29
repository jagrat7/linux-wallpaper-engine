import * as fs from 'node:fs'
import * as path from 'node:path'
import { Effect, Exit, Scope } from 'effect'
import * as SqlClient from 'effect/sql/SqlClient'
import fc from 'fast-check'
import { afterAll, describe, expect, it } from 'vite-plus/test'
import { appImports, appMigrations } from './database.migrations'
import type { DatabaseOptions } from './database.types'
import { openDatabase as openIn } from './database.utils'
import { anyTitle, params, timeout } from '#test/helpers/arbitraries'
import { STEAM_CONFIG, WORKSHOP_CONTENT, PRESETS } from '#test/helpers/steam-library'
import { createTestEnv } from '#test/helpers/test-env'

// The real migrations and imports on real SQLite files, fed the old JSON files
// the app and Wallpaper Engine wrote: the checked-in fixtures, then files
// fast-check writes. Each generated path carries the key it should import as,
// and the expected tables are worked out from the documented import rules.

const env = createTestEnv()
afterAll(() => env.dispose())

const FIXTURES = path.resolve(import.meta.dirname, 'fixtures')
// Stands for a time the import itself set, read off the real clock (see `stampedBetween`)
const NOW = 'set by the import'

/** The database at `options`, opened in a scope of its own that `close` closes. */
const openDatabase = async (options: DatabaseOptions) => {
  const scope = await Effect.runPromise(Scope.make())
  const context = await Effect.runPromise(
    openIn(options).pipe(
      Scope.provide(scope),
      Effect.onError(() => Scope.close(scope, Exit.void)),
    ),
  )
  return {
    run: <A, E>(program: Effect.Effect<A, E, SqlClient.SqlClient>) =>
      Effect.runPromise(Effect.provideContext(program, context)),
    close: () => Effect.runPromise(Scope.close(scope, Exit.void)),
  }
}
type Database = Awaited<ReturnType<typeof openDatabase>>

let folderCount = 0
/** A fresh folder holding the app's userData and a Steam library. */
const newMachine = () => {
  const dir = path.join(env.root, `machine-${folderCount++}`)
  const steam = path.join(dir, 'steam')
  fs.mkdirSync(path.join(steam, path.dirname(STEAM_CONFIG)), { recursive: true })
  return {
    dir,
    filename: path.join(dir, 'library.db'),
    steamConfig: path.join(steam, STEAM_CONFIG),
    open: () =>
      openDatabase({
        filename: path.join(dir, 'library.db'),
        migrations: appMigrations(dir),
        imports: appImports([path.join(dir, 'no-library'), steam], dir),
      }),
  }
}

const query = <A extends object = Record<string, unknown>>(db: Database, statement: string) =>
  db.run(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      return yield* sql.unsafe<A>(statement)
    }),
  )

/** Every table the imports write, in a stable order, without the playlists' random ids. */
const dump = async (db: Database) => {
  const playlists = await query<{ id: string; name: string } & Record<string, unknown>>(
    db,
    'SELECT * FROM playlists',
  )
  const nameOf = new Map(playlists.map((row) => [row.id, row.name]))
  const byName = (id: string | null) => (id === null ? null : nameOf.get(id))
  return {
    wallpapers: await query(
      db,
      'SELECT id, provider, provider_item_id, kind, path, on_disk, last_applied_at FROM wallpapers ORDER BY id',
    ),
    overrides: (
      await query<{ wallpaper_id: string; overrides: string; updated_at: number }>(
        db,
        'SELECT * FROM wallpaper_overrides ORDER BY wallpaper_id',
      )
    ).map((row) => ({ ...row, overrides: JSON.parse(row.overrides) as unknown })),
    compatibility: await query(db, 'SELECT * FROM compatibility ORDER BY wallpaper_id'),
    playlists: playlists
      .map(({ id: _id, ...row }) => row)
      .toSorted((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)),
    items: (
      await query<{ playlist_id: string; position: number; wallpaper_id: string }>(
        db,
        'SELECT * FROM playlist_items',
      )
    )
      .map(({ playlist_id, ...row }) => ({ playlist: byName(playlist_id), ...row }))
      .toSorted((a, b) =>
        `${String(a.playlist)}\0${String(a.position).padStart(6)}` <
        `${String(b.playlist)}\0${String(b.position).padStart(6)}`
          ? -1
          : 1,
      ),
    screens: (
      await query<{
        screen: string
        wallpaper_id: string
        playlist_id: string | null
        paused: number
      }>(db, 'SELECT * FROM screen_state ORDER BY screen')
    ).map(({ playlist_id, ...row }) => ({ ...row, playlist: byName(playlist_id) })),
  }
}

const imported = async (db: Database) =>
  (await query<{ name: string }>(db, 'SELECT name FROM completed_imports ORDER BY name')).map(
    (row) => row.name,
  )

// ── The checked-in fixtures ────────────────────────────────────────────────

const copyFixtures = (machine: ReturnType<typeof newMachine>) => {
  for (const file of ['active-wallpapers.json', 'wallpaper-overrides.json']) {
    fs.copyFileSync(path.join(FIXTURES, file), path.join(machine.dir, file))
  }
  fs.copyFileSync(path.join(FIXTURES, 'steam-config.json'), machine.steamConfig)
}

describe('the legacy JSON fixtures', () => {
  it('import every file by wallpaper id, keep the files as they were, and change nothing on the next launch', async () => {
    const machine = newMachine()
    copyFixtures(machine)
    const db = await machine.open()
    const first = await dump(db)

    expect(first.wallpapers.map(({ id, last_applied_at }) => [id, last_applied_at])).toEqual([
      ['steam:1111111111', null],
      ['steam:1309433451', 1_764_100_000_000],
      ['steam:2876034520', 1_764_200_000_000],
      ['steam:3785631484', 1_764_300_000_000],
      ['steam:5555555555', null],
      ['steam:octagonal', 1_763_000_000_000],
    ])
    expect(first.overrides.map(({ wallpaper_id, overrides }) => [wallpaper_id, overrides])).toEqual(
      [
        ['steam:1111111111', { disableMouse: true }],
        [
          'steam:1309433451',
          {
            audioProcessing: false,
            scaling: 'fit',
            customProperties: { schemecolor: '0.1 0.2 0.3', showclock: 'false' },
          },
        ],
        // Two folders name it; the later entry wins
        ['steam:3785631484', { scaling: 'stretch' }],
      ],
    )
    expect(
      first.compatibility.map(({ wallpaper_id, status, source, tested_at }) => [
        wallpaper_id,
        status,
        source,
        tested_at,
      ]),
    ).toEqual([
      ['steam:1111111111', 'unknown', 'manual', 1_764_400_000_001],
      ['steam:1309433451', 'broken', 'manual', 1_764_200_000_000],
      ['steam:2876034520', 'minor', 'scan', 1_764_100_000_000],
      ['steam:3785631484', 'major', 'manual', 1_764_300_000_000],
      ['steam:octagonal', 'perfect', 'scan', 1_763_000_000_000],
    ])
    expect(first.playlists.map((row) => [row.name, row.time_unit, row.play_order])).toEqual([
      ['Empty', 'seconds', 'sequential'],
      ['Evenings', 'minutes', 'sequential'],
      ['Random Mix', 'seconds', 'random'],
    ])
    expect(first.items.map((row) => [row.playlist, row.wallpaper_id])).toEqual([
      ['Evenings', 'steam:3785631484'],
      ['Evenings', 'steam:2876034520'],
      ['Evenings', 'steam:octagonal'],
      ['Evenings', 'steam:1111111111'],
      ['Random Mix', 'steam:2876034520'],
      ['Random Mix', 'steam:1309433451'],
      ['Random Mix', 'steam:3785631484'],
      ['Random Mix', 'steam:2876034520'],
    ])
    expect(
      first.screens.map((row) => [row.screen, row.wallpaper_id, row.playlist ?? null, row.paused]),
    ).toEqual([
      ['DP-1', 'steam:3785631484', null, 0],
      ['DP-2', 'steam:5555555555', null, 0],
      ['HDMI-A-1', 'steam:2876034520', null, 1],
      ['default', 'steam:2876034520', 'Random Mix', 0],
      ['eDP-1', 'steam:octagonal', 'Evenings', 1],
    ])
    expect(await imported(db)).toEqual(['saved_screens', 'steam_playlists'])
    await db.close()

    for (const file of ['active-wallpapers.json', 'wallpaper-overrides.json']) {
      expect(fs.readFileSync(path.join(machine.dir, file))).toEqual(
        fs.readFileSync(path.join(FIXTURES, file)),
      )
    }
    expect(fs.readFileSync(machine.steamConfig)).toEqual(
      fs.readFileSync(path.join(FIXTURES, 'steam-config.json')),
    )

    const again = await machine.open()
    expect(await dump(again)).toEqual(first)
    await again.close()
  })

  it('keep the database closed while an old file of the app is broken, and import it once fixed', async () => {
    const machine = newMachine()
    copyFixtures(machine)
    const overrides = path.join(machine.dir, 'wallpaper-overrides.json')
    fs.writeFileSync(overrides, '{"overrides": {')

    await expect(machine.open()).rejects.toThrow()

    fs.copyFileSync(path.join(FIXTURES, 'wallpaper-overrides.json'), overrides)
    const db = await machine.open()
    expect((await dump(db)).overrides).toHaveLength(3)
    await db.close()
  })

  it("open without Steam's broken config, leaving its import owed until it reads", async () => {
    const machine = newMachine()
    copyFixtures(machine)
    fs.writeFileSync(machine.steamConfig, '{"steamuser": {')

    const broken = await machine.open()
    expect(await imported(broken)).toEqual(['saved_screens'])
    expect((await dump(broken)).playlists).toEqual([])
    await broken.close()

    fs.copyFileSync(path.join(FIXTURES, 'steam-config.json'), machine.steamConfig)
    const fixed = await machine.open()
    expect(await imported(fixed)).toEqual(['saved_screens', 'steam_playlists'])
    expect((await dump(fixed)).playlists).toHaveLength(3)
    await fixed.close()
  })
})

// ── Generated legacy files ─────────────────────────────────────────────────

/** A value to write in an old file, and the wallpaper key it must import as (null: skipped). */
interface Ref<V = string> {
  value: V
  key: string | null
}

const ROOTS = [
  '/home/u/.local/share/Steam',
  '/mnt/games/SteamLibrary',
  '/run/media/ü ser/Steam Lib',
]
// Collide on purpose: two folders often name one wallpaper
const IDS = ['1309433451', '2876034520', '3785631484', '7', 'octagonal', 'ünï cödé', 'a:b']

const folder: fc.Arbitrary<Ref> = fc
  .tuple(
    fc.constantFrom(...ROOTS),
    fc.constantFrom(WORKSHOP_CONTENT, PRESETS),
    fc.constantFrom(...IDS),
  )
  .map(([root, parent, id]) => ({ value: `${root}/${parent}/${id}`, key: `steam:${id}` }))

const notAWallpaper: fc.Arbitrary<Ref> = fc
  .constantFrom(
    '/home/u/Pictures/forest.jpg',
    `relative/${WORKSHOP_CONTENT}/5`,
    `/x/${WORKSHOP_CONTENT}/../5`,
    `/x/${WORKSHOP_CONTENT}/`,
    `/x/${WORKSHOP_CONTENT}`,
    '',
  )
  .map((value) => ({ value, key: null }))

const savedPath = fc.oneof(
  { arbitrary: folder, weight: 4 },
  { arbitrary: notAWallpaper, weight: 1 },
)

// Epoch ms as the app saved them, some with a fraction, as a hand edit or a float clock leaves
const time = fc.oneof(
  fc.integer({ min: 1_500_000_000_000, max: 1_700_000_000_000 }),
  fc.double({ min: 1_500_000_000_000, max: 1_700_000_000_000, noNaN: true }),
)

/** `value` as it reads back from JSON. */
const jsonCopy = (value: unknown): unknown => JSON.parse(JSON.stringify(value))

// `wallpaper-overrides.json`: entries the app wrote, and some it never could
const USER_FIELDS = {
  volume: fc.integer({ min: 0, max: 100 }),
  audioProcessing: fc.boolean(),
  scaling: fc.constantFrom('default', 'fill', 'fit', 'stretch'),
  disableMouse: fc.boolean(),
  disableParallax: fc.boolean(),
  disableParticles: fc.boolean(),
  customProperties: fc.dictionary(fc.string({ maxLength: 6 }), fc.string({ maxLength: 6 }), {
    maxKeys: 2,
  }),
}
const USER_FIELD_ORDER = Object.keys(USER_FIELDS)
const overrideEntry = fc.oneof(
  {
    weight: 5,
    arbitrary: fc
      .record(
        {
          ...USER_FIELDS,
          compatibility: fc.constantFrom('perfect', 'minor', 'major', 'broken', 'unknown'),
          autoErrors: fc.array(fc.string({ maxLength: 8 }), { maxLength: 2 }),
          lastTested: time,
        },
        { requiredKeys: [] },
      )
      .map((entry): { entry: unknown; valid: boolean } => ({ entry, valid: true })),
  },
  {
    weight: 1,
    arbitrary: fc
      .constantFrom<unknown>(
        'broken',
        null,
        42,
        { volume: 'loud' },
        { scaling: 'zoom' },
        {
          customProperties: { a: 1 },
        },
      )
      .map((entry) => ({ entry, valid: false })),
  },
)

// Steam's `config.json`: playlists Wallpaper Engine or this app wrote, and junk
const PLAYLIST_NAMES = ['Evenings', 'Random Mix', 'Ünïcødé ✨', '日本語', `a"b'c`, ' ']
const playlistName = fc.oneof(fc.constantFrom(...PLAYLIST_NAMES), anyTitle)
const playlistItem: fc.Arbitrary<Ref<unknown>> = fc.oneof(
  { weight: 3, arbitrary: folder },
  // A file inside the folder, as Wallpaper Engine sometimes saves
  folder.map(({ value, key }) => ({ value: `${value}/scene.pkg`, key })),
  // Wallpaper Engine under Proton writes Windows paths
  folder.map(({ value, key }) => ({ value: `Z:${value}`.replaceAll('/', '\\'), key })),
  fc.constantFrom<unknown>(42, null, '/home/u/Pictures/x.png', 'C:\\Users\\u\\x').map((value) => ({
    value,
    key: null,
  })),
)
const steamPlaylist = fc.oneof(
  {
    weight: 6,
    arbitrary: fc
      .record(
        {
          name: playlistName,
          items: fc.array(playlistItem, { maxLength: 5 }),
          settings: fc.record(
            {
              delay: fc.oneof(
                fc.integer({ min: 1, max: 120 }),
                fc.double({ min: 0.1, max: 60, noNaN: true }),
              ),
              timeunit: fc.constantFrom('seconds', 'minutes', 'hours', 'fortnights'),
              mode: fc.constantFrom('timer', 'daytime'),
              order: fc.constantFrom('sequential', 'random', 'shuffled'),
              updateonpause: fc.boolean(),
              videosequence: fc.boolean(),
              overrides: fc.record(
                { volume: fc.integer({ min: 0, max: 100 }), disableParallax: fc.boolean() },
                { requiredKeys: [] },
              ),
            },
            { requiredKeys: [] },
          ),
          updatedAt: time,
          lastAppliedAt: time,
        },
        { requiredKeys: ['name', 'items'] },
      )
      .map((playlist) => ({ playlist, valid: true as const })),
  },
  {
    weight: 1,
    arbitrary: fc
      .constantFrom<unknown>(
        42,
        null,
        { name: '', items: [] },
        { name: 'No items' },
        {
          name: 'Bad items',
          items: 'x',
        },
        { name: 'Bad delay', items: [], settings: { delay: 'soon' } },
      )
      .map((playlist) => ({ playlist, valid: false as const })),
  },
)

// `active-wallpapers.json`: screens, their playlists and paused marks
const SCREENS = ['DP-1', 'HDMI-A-1', 'eDP-1', 'default', 'ünï-1']
const screenOptions: fc.Arbitrary<{ value: unknown; key: string | null; valid: boolean }> =
  fc.oneof(
    {
      weight: 5,
      arbitrary: fc
        .tuple(
          fc.oneof(savedPath, fc.constant({ value: '', key: null })),
          fc.record(
            { fps: fc.integer({ min: 1, max: 144 }), silent: fc.boolean() },
            { requiredKeys: [] },
          ),
        )
        .map(([background, extra]) => ({
          value: { backgroundId: background.value, ...extra },
          key: background.key,
          valid: true,
        })),
    },
    {
      weight: 1,
      arbitrary: fc
        .constantFrom<unknown>('not options', 42, null, { backgroundId: 7 }, {})
        .map((value) => ({ value, key: null, valid: false })),
    },
  )
const playlistOnScreen = fc.oneof(
  fc.constantFrom(...PLAYLIST_NAMES, 'Gone').map((name) => ({ name })),
  fc.constantFrom<unknown>('Evenings', { screen: 'DP-1' }),
)

const legacyFiles = fc.record({
  history: fc.array(
    fc.tuple(savedPath, fc.oneof(time, fc.constantFrom<unknown>('yesterday', null, true))),
    {
      maxLength: 8,
    },
  ),
  overrides: fc.array(fc.tuple(savedPath, overrideEntry), { maxLength: 8 }),
  playlists: fc.array(steamPlaylist, { maxLength: 5 }),
  screens: fc.dictionary(fc.constantFrom(...SCREENS), screenOptions, { maxKeys: 5 }),
  screenPlaylists: fc.dictionary(fc.constantFrom(...SCREENS, 'DP-9'), playlistOnScreen, {
    maxKeys: 3,
  }),
  legacyPlaylist: fc.option(
    fc.record({ name: fc.constantFrom(...PLAYLIST_NAMES), screen: fc.constantFrom(...SCREENS) }),
    { nil: undefined },
  ),
  paused: fc.subarray([...SCREENS, 42, null] as unknown[]),
})
type LegacyFiles = typeof legacyFiles extends fc.Arbitrary<infer T> ? T : never

/** Writes the files; a path a generated value names twice keeps the later value, as JSON does. */
const writeFiles = (machine: ReturnType<typeof newMachine>, files: LegacyFiles) => {
  const appliedHistory = Object.fromEntries(files.history.map(([ref, at]) => [ref.value, at]))
  const overrides = Object.fromEntries(
    files.overrides.map(([ref, { entry }]) => [ref.value, entry]),
  )
  const activePlaylists = Object.fromEntries(
    Object.entries(files.screenPlaylists).map(([screen, value]) => [
      screen,
      typeof value === 'object' && value !== null && 'name' in value ? { ...value, screen } : value,
    ]),
  )
  fs.writeFileSync(
    path.join(machine.dir, 'active-wallpapers.json'),
    JSON.stringify({
      activeWallpapers: Object.fromEntries(
        Object.entries(files.screens).map(([screen, { value }]) => [screen, value]),
      ),
      activePlaylists,
      ...(files.legacyPlaylist && { activePlaylist: files.legacyPlaylist }),
      pausedScreens: files.paused,
      appliedHistory,
    }),
  )
  fs.writeFileSync(
    path.join(machine.dir, 'wallpaper-overrides.json'),
    JSON.stringify({ overrides }),
  )
  fs.writeFileSync(
    machine.steamConfig,
    JSON.stringify({
      steamuser: {
        general: {
          playlists: files.playlists.map(({ playlist, valid }) =>
            valid ? { ...playlist, items: playlist.items.map((item) => item.value) } : playlist,
          ),
        },
      },
    }),
  )
}

// The last entry for each path, as JSON.parse keeps it
const lastPerPath = <T>(entries: readonly (readonly [Ref, T])[]) => [
  ...new Map(entries.map(([ref, value]) => [ref.value, [ref, value] as const])).values(),
]

const steamRow = (id: string) => ({
  id,
  provider: 'steam',
  provider_item_id: id.slice('steam:'.length),
  kind: 'wallpaper-engine',
  path: null,
  on_disk: 0,
})

const byKey = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * `tables` with each `updated_at` the import set between `start` and `end`, by the
 * real clock, as `NOW`. Generated legacy times all lie years before any run.
 */
const stampedBetween = (tables: Awaited<ReturnType<typeof dump>>, start: number, end: number) => {
  const stamp = <R extends object>(row: R) =>
    'updated_at' in row &&
    typeof row.updated_at === 'number' &&
    row.updated_at >= start &&
    row.updated_at <= end
      ? { ...row, updated_at: NOW }
      : row
  return {
    ...tables,
    overrides: tables.overrides.map(stamp),
    playlists: tables.playlists.map(stamp),
    screens: tables.screens.map(stamp),
  }
}

/** The tables the documented import rules give for `files`, on a new database. */
const expectedTables = (files: LegacyFiles) => {
  // 0002: the latest time of each key
  const applied = new Map<string, number>()
  for (const [ref, at] of lastPerPath(files.history)) {
    if (ref.key === null || typeof at !== 'number') continue
    applied.set(ref.key, Math.max(applied.get(ref.key) ?? 0, Math.round(at)))
  }

  // 0004: the later entry's user fields; the latest test, the later on a tie
  const overrides = new Map<string, unknown>()
  const compatibility = new Map<string, Record<string, unknown>>()
  for (const [ref, { entry, valid }] of lastPerPath(files.overrides)) {
    if (ref.key === null || !valid || !isRecord(entry)) continue
    const fields = entry
    const user = Object.fromEntries(
      USER_FIELD_ORDER.flatMap((field) => (field in fields ? [[field, fields[field]]] : [])),
    )
    if (Object.keys(user).length > 0) overrides.set(ref.key, jsonCopy(user))
    else overrides.delete(ref.key)
    if (fields.compatibility === undefined) continue
    const testedAt = Math.round(Number(fields.lastTested ?? 0))
    const before = compatibility.get(ref.key)
    if (before && Number(before.tested_at) > testedAt) continue
    compatibility.set(ref.key, {
      wallpaper_id: ref.key,
      status: fields.compatibility,
      source: fields.autoErrors === undefined ? 'manual' : 'scan',
      errors: JSON.stringify(fields.autoErrors ?? []),
      tested_at: testedAt,
    })
  }

  // steam_playlists: the first playlist of each name, its items by key in order
  const playlists = new Map<string, { row: Record<string, unknown>; items: string[] }>()
  for (const { playlist, valid } of files.playlists) {
    if (!valid || playlists.has(playlist.name)) continue
    const settings = {
      delay: 1,
      timeunit: 'seconds',
      mode: 'timer',
      order: 'sequential',
      updateonpause: false,
      videosequence: false,
      ...playlist.settings,
    }
    playlists.set(playlist.name, {
      items: playlist.items.flatMap(({ key }) => key ?? []),
      row: {
        name: playlist.name,
        delay: settings.delay,
        time_unit: settings.timeunit,
        mode: settings.mode,
        play_order: settings.order,
        update_on_pause: settings.updateonpause ? 1 : 0,
        video_sequence: settings.videosequence ? 1 : 0,
        start_when: null,
        day_night: null,
        overrides:
          playlist.settings?.overrides === undefined
            ? null
            : JSON.stringify(playlist.settings.overrides),
        updated_at: playlist.updatedAt === undefined ? NOW : Math.round(playlist.updatedAt),
        last_applied_at:
          playlist.lastAppliedAt === undefined ? null : Math.round(playlist.lastAppliedAt),
      },
    })
  }

  // saved_screens: by wallpaper key, else the playlist's first item
  const paused = new Set(files.paused.filter((screen) => typeof screen === 'string'))
  const screens: Record<string, unknown>[] = []
  for (const [screen, options] of Object.entries(files.screens)) {
    if (!options.valid) continue
    const onScreen = files.screenPlaylists[screen]
    const named =
      typeof onScreen === 'object' && onScreen !== null && 'name' in onScreen
        ? String(onScreen.name)
        : files.legacyPlaylist?.screen === screen
          ? files.legacyPlaylist.name
          : undefined
    const playlist = named === undefined ? undefined : playlists.get(named)
    const wallpaperId = options.key ?? playlist?.items[0] ?? null
    if (wallpaperId === null) continue
    screens.push({
      screen,
      wallpaper_id: wallpaperId,
      options: JSON.stringify(options.value),
      paused: paused.has(screen) ? 1 : 0,
      updated_at: NOW,
      playlist: playlist ? named : null,
    })
  }

  const keys = new Set([
    ...applied.keys(),
    ...overrides.keys(),
    ...compatibility.keys(),
    ...[...playlists.values()].flatMap(({ items }) => items),
    ...screens.map((row) => String(row.wallpaper_id)),
  ])
  return {
    wallpapers: [...keys]
      .toSorted(byKey)
      .map((key) => ({ ...steamRow(key), last_applied_at: applied.get(key) ?? null })),
    overrides: [...overrides]
      .toSorted(([a], [b]) => byKey(a, b))
      .map(([key, value]) => ({ wallpaper_id: key, overrides: value, updated_at: NOW })),
    compatibility: [...compatibility].toSorted(([a], [b]) => byKey(a, b)).map(([, row]) => row),
    playlists: [...playlists.values()]
      .map(({ row }) => row)
      .toSorted((a, b) => byKey(String(a.name), String(b.name))),
    items: [...playlists.values()]
      .flatMap(({ row, items }) =>
        items.map((key, position) => ({
          playlist: row.name,
          position,
          kind: 'wallpaper',
          wallpaper_id: key,
          plays_when: null,
          night: 0,
        })),
      )
      .toSorted((a, b) =>
        `${String(a.playlist)}\0${String(a.position).padStart(6)}` <
        `${String(b.playlist)}\0${String(b.position).padStart(6)}`
          ? -1
          : 1,
      ),
    screens: screens.toSorted((a, b) => byKey(String(a.screen), String(b.screen))),
  }
}

describe('generated legacy files', () => {
  it(
    'import as the rules say, leave the files alone, and change nothing when imported again',
    async () => {
      await fc.assert(
        fc.asyncProperty(legacyFiles, async (files) => {
          const machine = newMachine()
          writeFiles(machine, files)
          const written = ['active-wallpapers.json', 'wallpaper-overrides.json'].map((file) =>
            fs.readFileSync(path.join(machine.dir, file), 'utf8'),
          )

          const start = Date.now()
          const db = await machine.open()
          const tables = await dump(db)
          expect(stampedBetween(tables, start, Date.now())).toEqual(expectedTables(files))
          expect(await imported(db)).toEqual(['saved_screens', 'steam_playlists'])

          // Every import again, as after a crash before it was recorded
          await query(db, 'DELETE FROM completed_imports')
          await query(db, 'DELETE FROM effect_sql_migrations WHERE migration_id IN (2, 4)')
          await db.close()
          const again = await machine.open()
          const end = Date.now()
          expect(stampedBetween(await dump(again), start, end)).toEqual(
            stampedBetween(tables, start, end),
          )
          await again.close()

          expect(
            ['active-wallpapers.json', 'wallpaper-overrides.json'].map((file) =>
              fs.readFileSync(path.join(machine.dir, file), 'utf8'),
            ),
          ).toEqual(written)
          fs.rmSync(machine.dir, { recursive: true, force: true })
        }),
        params(25),
      )
    },
    timeout(30_000),
  )
})

// ── The database file itself ───────────────────────────────────────────────

describe('the database file', () => {
  it('keeps none of a transaction that fails, and all of one that does not', async () => {
    const machine = newMachine()
    const db = await machine.open()
    await fc.assert(
      fc.asyncProperty(
        fc.uniqueArray(fc.string({ unit: 'grapheme', minLength: 1, maxLength: 8 }), {
          minLength: 1,
          maxLength: 6,
        }),
        fc.option(fc.nat(5), { nil: undefined }),
        async (ids, failAt) => {
          await query(db, 'DELETE FROM wallpapers')
          const program = Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient
            yield* sql.withTransaction(
              Effect.forEach(ids, (id, index) =>
                index === failAt
                  ? Effect.fail(new Error('stop'))
                  : sql`INSERT INTO wallpapers ${sql.insert({ id: `steam:${id}`, provider: 'steam', provider_item_id: id, kind: 'wallpaper-engine' })}`,
              ),
            )
          })
          const failed = failAt !== undefined && failAt < ids.length
          await (failed ? expect(db.run(program)).rejects.toThrow('stop') : db.run(program))
          const saved = await query<{ id: string }>(db, 'SELECT id FROM wallpapers')
          expect(saved.map((row) => row.id).toSorted()).toEqual(
            failed ? [] : ids.map((id) => `steam:${id}`).toSorted(),
          )
        },
      ),
      params(20),
    )
    await db.close()
  })

  it('backs the file up before running pending migrations, and only then', async () => {
    const machine = newMachine()
    const all = appMigrations(machine.dir)
    const first = await openDatabase({
      filename: machine.filename,
      migrations: Object.fromEntries(Object.entries(all).slice(0, 2)),
    })
    await query(
      first,
      `INSERT INTO wallpapers (id, provider, provider_item_id, kind) VALUES ('steam:1', 'steam', '1', 'wallpaper-engine')`,
    )
    await first.close()

    const upgraded = await openDatabase({ filename: machine.filename, migrations: all })
    await upgraded.close()
    const backups = fs.readdirSync(machine.dir).filter((file) => file.endsWith('.bak'))
    const latest = Object.keys(all).at(-1)?.slice(0, 4)
    expect(backups).toEqual([`library.db.before-${latest}.bak`])
    const backup = await openDatabase({
      filename: path.join(machine.dir, backups[0]),
      migrations: Object.fromEntries(Object.entries(all).slice(0, 2)),
    })
    expect(await query(backup, 'SELECT id FROM wallpapers')).toEqual([{ id: 'steam:1' }])
    await backup.close()

    const again = await openDatabase({ filename: machine.filename, migrations: all })
    await again.close()
    expect(fs.readdirSync(machine.dir).filter((file) => file.endsWith('.bak'))).toEqual(backups)
  })

  it('keeps every playlist item, in order, when playlists learn rules', async () => {
    const machine = newMachine()
    const all = appMigrations(machine.dir)
    const before = Object.fromEntries(Object.entries(all).filter(([name]) => name < '0006'))
    const old = await openDatabase({ filename: machine.filename, migrations: before })
    for (const id of ['1', '2']) {
      await query(
        old,
        `INSERT INTO wallpapers (id, provider, provider_item_id, kind)
         VALUES ('steam:${id}', 'steam', '${id}', 'wallpaper-engine')`,
      )
    }
    await query(
      old,
      `INSERT INTO playlists (id, name, delay, time_unit, mode, play_order, updated_at)
       VALUES ('mix', 'Mix', 1, 'minutes', 'timer', 'sequential', 0)`,
    )
    await query(
      old,
      `INSERT INTO playlist_items (playlist_id, position, wallpaper_id)
       VALUES ('mix', 0, 'steam:2'), ('mix', 1, 'steam:1'), ('mix', 2, 'steam:2')`,
    )
    await old.close()

    const upgraded = await openDatabase({ filename: machine.filename, migrations: all })
    expect(await query(upgraded, 'SELECT * FROM playlist_items ORDER BY position')).toEqual(
      ['steam:2', 'steam:1', 'steam:2'].map((wallpaper_id, position) => ({
        playlist_id: 'mix',
        position,
        kind: 'wallpaper',
        wallpaper_id,
        plays_when: null,
        night: 0,
      })),
    )
    // Deleting the playlist still takes its items along
    await query(upgraded, `DELETE FROM playlists WHERE id = 'mix'`)
    expect(await query(upgraded, 'SELECT * FROM playlist_items')).toEqual([])
    await upgraded.close()
  })

  it('refuses a file that is not SQLite with a message the user can act on', async () => {
    await fc.assert(
      fc.asyncProperty(fc.uint8Array({ minLength: 512, maxLength: 4096 }), async (bytes) => {
        const machine = newMachine()
        fs.writeFileSync(machine.filename, Buffer.concat([Buffer.from('not a database '), bytes]))
        await expect(machine.open()).rejects.toThrow(/is damaged or is not a SQLite database/)
      }),
      params(5),
    )
  })
})

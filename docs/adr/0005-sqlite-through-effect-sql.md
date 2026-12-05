# 5. App data lives in one SQLite file, reached through Effect SQL

Status: accepted, 2026-11-28; amended 2026-11-29 by step 2, the library, by step 3, overrides and compatibility, by step 4, playlists, which also swapped steps 4 and 5, and by step 5, screen state. Issues: JAG-72, JAG-77. Builds on ADR 0001, whose remembered scan moves into the database. Amended 2026-11-30 by ADR 0008: the providers own `wallpapers` and `wallpaper_overrides` in `provider.sql.ts`, where this text says the wallpaper service, and `screen_state.options` is no longer read.

## Context

The app's own data is spread over three JSON files and Steam's config:

| File | Holds | Keyed by |
| -- | -- | -- |
| `wallpaper-overrides.json` | User overrides and compatibility results, in one record | Folder path |
| `active-wallpapers.json` | Each screen's wallpaper, playlist, paused mark and group; applied history | Screen; folder path |
| `settings.json` | App settings | — |
| Steam's `config.json` | Playlists | Name; items by folder path |

Every write rewrites a whole file, nothing is atomic across files, and every key assumes a Steam folder. Providers (ADR 0001), mixed playlists (JAG-74) and colour filters (JAG-196) need one store with stable ids.

We are also moving the main process to Effect.

## Decision

All app data except settings lives in one SQLite file, `library.db` in the app's user data folder. It is opened with Effect SQL (`@effect/sql-sqlite-node`), which runs on Node's built-in `node:sqlite`.

[`services/database/`](../../src/main/services/database/database.ts) owns the file and nothing else:

```ts
/** Effect code: provides SqlClient once the file is open and migrated. */
export const layer: (options: DatabaseOptions) => Layer<SqliteClient | SqlClient, ...>

/** Code not yet in Effect. */
export function openDatabase(options: DatabaseOptions): Promise<Database>

export interface Database {
  run<A, E>(program: Effect<A, E, SqlClient>): Promise<A>
  close(): Promise<void>
}

/** The app's file. Main opens it at launch; a query sent before that waits for it. */
export const databaseService: Database & { open(options: DatabaseOptions): Promise<void> }
```

`DatabaseOptions.migrations` defaults to `appMigrations(oldFilesFolder)`, and `oldFilesFolder` to the database file's folder, so the imports find the app's old JSON files beside `library.db`. Tests pass `oldFilesFolder: <a temporary folder>` with `:memory:`.

`DatabaseOptions.imports` holds the imports that are not migrations: of files another program owns, and of the app's own files whose rows need theirs; see "Files the app does not own" below. Main passes `steamLibraries`, the libraries from the same root discovery as the Steam provider, and the database runs `appImports(steamLibraries, oldFilesFolder)`. With no libraries the playlist import finds nothing. Without `steamLibraries` or `imports` it runs none. Main opens the database even when finding the libraries fails, since the supervisor's first command waits for it; it passes `null` for the libraries then, which leaves `steam_playlists` out, so it stays owed until a launch finds them. An import that ran with no libraries would count as done.

Opening the file:

1. turns on foreign keys and caps the write-ahead log at 128 MB,
2. copies the file to `library.db.before-<id>.bak` when migrations are pending,
3. runs the pending migrations, each once, in id order,
4. runs each import not yet done, each in a transaction of its own, recording it in `completed_imports` as it commits; one that fails is logged and left to the next launch,
5. rejects with how to recover when the file is damaged.

Each service owns its tables and writes its own SQL. Another service may read a table it does not own, such as finding a wallpaper's id from its folder in `wallpapers`, but writes only its own. Rows are turned into the shared types in `src/shared/contracts/` inside the service, so no row type reaches an RPC procedure (ADR 0007) or the UI. The service interfaces keep their verbs.

A service keeps its SQL in one file beside it, such as [`provider.sql.ts`](../../src/main/services/providers/provider.sql.ts): its queries as Effect programs, the row schema that checks kinds and types, and the mapping to and from the shared type. The service runs them with `databaseService.run`. Imports are not there: each is a migration, or an import of another program's file, in `database.migrations.ts`, which never changes once released, so a later change to a service's queries cannot change an old import.

Saved data is keyed by `<provider>:<id>`, such as `steam:3785631484`. For Steam the id is the Workshop folder name, so the old path keys convert without a library scan.

The first migration, [`0001_initial_schema`](../../src/main/services/database/database.migrations.ts), creates every table the current features need:

| Table | Holds | Replaces |
| -- | -- | -- |
| `wallpapers` | One row per wallpaper, unique on `(provider, provider_item_id)`. Metadata from the last scan, `on_disk`, and when it was last applied | The scan kept in memory, and `appliedHistory` |
| `wallpaper_overrides` | The user's overrides for one wallpaper, as JSON | User fields in `wallpaper-overrides.json` |
| `compatibility` | Status, whether a scan or the user set it, errors, when tested | Scan fields in `wallpaper-overrides.json` |
| `playlists`, `playlist_items` | Settings, and the items in order by wallpaper id | Playlists in Steam's `config.json` |
| `screen_state` | Each screen's wallpaper, its playlist if any, options and paused mark | `active-wallpapers.json` |

- **A wallpaper is never deleted when its files go.** `on_disk` turns 0 and its overrides, history and playlist entries stay, so they come back on reinstall. A row imported before any scan holds only its id and kind until the next scan fills it in.
- **Overrides are one JSON column,** so a new flag in `ENGINE_OVERRIDE_FIELDS` needs no migration.
- **Compatibility is its own table,** so saving user overrides no longer has to carry scan results forward.
- **A screen always names its wallpaper.** A playlist screen names the playlist too; deleting the playlist leaves the screen on its wallpaper.
- **Screen groups are not saved.** Under ADR 0003 the renderer owns which screens share a backend.
- **Kinds and statuses are not checked in SQL.** SQLite cannot change a check without rebuilding the table, so the service checks them when it turns rows into shared types.

Each step adds a migration that imports its part's old JSON under the new ids, then switches its service over. The old files are read, never changed or deleted. After step 2 the wallpaper service reads and writes `wallpapers`. After step 3 it also owns `wallpaper_overrides`, and the compatibility service owns `compatibility`. After step 4 the playlist service owns `playlists` and `playlist_items`. After step 5 the supervisor owns `screen_state`, and nothing reads or writes `active-wallpapers.json`.

Settings stay in `electron-store`. They are one small record with defaults, read at startup. The list of local folders stays there too (ADR 0001): a wallpaper's id already says which one it came from, so nothing needs a table.

## Moving existing users

Each part moves in the release that switches its service over, as a migration that runs once on the first launch of that release. Nothing moves in this ADR's first step.

| Today | Keyed by | Moves to | Step |
| -- | -- | -- | -- |
| `appliedHistory` in `active-wallpapers.json` | Folder path | `wallpapers.last_applied_at`, by migration `0002_import_applied_history`. Two paths to the same id keep the later time | 2 |
| User fields in `wallpaper-overrides.json` | Folder path | `wallpaper_overrides`, by migration `0004_import_wallpaper_overrides`, as one JSON object of the fields that are set. Two paths to the same id keep the later entry, even when it has no overrides | 3 |
| `compatibility`, `autoErrors`, `lastTested` in the same file | Folder path | `compatibility`, by the same migration: `source` is `scan` when `autoErrors` is there, otherwise `manual`. An entry with no `lastTested` gets `tested_at` 0. Two paths to the same id keep the later test | 3 |
| Playlists in Steam's `config.json` | Name; items by folder path | `playlists` with a new id, and `playlist_items` in the same order, by the import `steam_playlists`, which is not a migration (see "Files the app does not own"). Settings and times are kept, and a setting left out gets this release's default. An item may also be a file inside a wallpaper folder, or a Windows path from Wallpaper Engine under Proton; both key by the folder. Of two playlists with one name the first is kept, and a playlist already in the table by name keeps its items | 4 |
| `activeWallpapers`, `activePlaylists`, `pausedScreens` in `active-wallpapers.json` | Screen | `screen_state`, by the import `saved_screens`, which runs after `steam_playlists` (see "Files the app does not own"). Each saved playlist name becomes the id of the playlist with that name; a name no playlist has leaves the screen on its wallpaper. A screen names its wallpaper by the id its folder gives, and a playlist screen saved with no folder names its playlist's first item. A screen with neither, or options not shaped as the app saves them, is skipped and counted. `activePlaylist`, the one playlist older versions saved, is read as the current release reads it. `screenGroups` is dropped | 5 |

Rules for every import:

- **Ids come from the path, not a scan.** `…/workshop/content/431960/3785631484` becomes `steam:3785631484`, and a Wallpaper Engine preset, `…/wallpaper_engine/assets/presets/octagonal`, becomes `steam:octagonal`, as the Steam provider names both. `steamWallpaperKey` in `src/shared/utils/wallpaper-key.ts` reads the path. Any wallpaper an import mentions gets a row with only its id, kind and the imported data, marked not on disk, and the next scan fills in the rest.
- **Nothing is dropped.** A wallpaper that is no longer installed keeps its overrides, history and playlist entries, so the user can reinstall it or remove it from the playlist themselves. A key that is not a Steam wallpaper folder path, or an entry whose value is not what the file should hold, is logged and skipped, and the log says how many.
- **All or nothing.** Effect's migrator runs pending migrations in one transaction, so a failed import writes nothing, records nothing, and runs again on the next launch. The file is also copied to `library.db.before-<id>.bak` first. A missing old file imports nothing; one that is not JSON, or not shaped as the app wrote it, fails the import. electron-store already refuses to start on such a file, so this adds no new way to break a launch. Steam's `config.json` is not the app's, so it does not follow this rule; see below.
- **Safe to run twice.** Imports insert with `ON CONFLICT DO NOTHING`, so a rerun never duplicates a row.
- **The old files stay as they were.** The imports read them and never change or delete them, Steam's `config.json` included. A later release can delete the app's own JSON once nothing reads it.
- **Downgrading loses only new changes.** An older version still reads the untouched JSON, so it sees the data as it was at the upgrade. Playlists are the exception, because starting a playlist writes it into Steam's config (see "Playlists (step 4)"): an older version sees each playlist as it was at the upgrade, except one started since then, which it sees with its items and settings as they were at its last start. Playlists created and started since then are there too, and ones deleted since then are still there.
- **`lastWallpaperId` and `lastWallpaperScreen` in settings are not imported.** Nothing reads them, and `screen_state` replaces them.

Each import is tested against a copy of real JSON files: the right rows land, a second run changes nothing, and a broken file leaves the database as it was.

### Files the app does not own

Steam's `config.json` belongs to Wallpaper Engine, and the app never refused to start on it: a broken one only broke playlists. As a migration, a broken one would fail the migrator's one transaction and keep the whole database closed, taking the library, overrides and compatibility down with it. So its import is not a migration but an import, run after the migrations:

- **Each runs once, in its own transaction.** Its writes and its row in `completed_imports` commit together, so it is done exactly once, and a second run is never attempted.
- **One that fails leaves the database open.** The file cannot be read, or is not shaped as Steam writes it: the import is logged, writes nothing, and runs again on the next launch, until the file reads. A missing file imports nothing and counts as done.
- **The other rules hold:** ids from the path, nothing dropped, `ON CONFLICT DO NOTHING`, and the file never changed.
- **No copy is taken first.** An import only adds rows, so the copy before migrating is enough.
- **An import that needs another's rows comes after it.** Imports run in the order `appImports` lists them, so `saved_screens`, which reads the app's own `active-wallpapers.json` but turns playlist names into ids, comes after `steam_playlists`. It is an import rather than a migration because the migrations all run before any import, so a migration would never find the playlists on the upgrade that brings both.
- **`saved_screens` does not wait for `steam_playlists`.** When the playlist import is still owed, because Steam's config does not read, a playlist screen keeps only its wallpaper, as a screen does when its playlist is deleted, and the import is done. Waiting instead would leave every screen, playlist or not, unrestored for as long as Steam's config stays broken, where before a broken config broke only playlists. And once the config read again, it would bring back screens from the old file over what the user had applied since. A broken config could not start a playlist before either, so the screen loses nothing it could have played.

## Why

- **No native module.** `node:sqlite` ships inside Electron. Packaging keeps `npmRebuild: false`, and the AUR and Nix builds do not change.
- **Fits the move to Effect.** Transactions follow the program (`sql.withTransaction`), errors are typed, and tests give the layer `:memory:` instead of mocking a store.
- **T3 Code runs the same stack**: `node:sqlite` under Effect SQL.
- **One seam.** The database module knows no tables but its own records, the migrations and the imports that are done, so adding one never changes it.
- **Safe upgrades.** A bad migration costs a restore from the copy, not the user's data.

## What we gave up

- **Queries are not checked when compiling.** SQL is written by hand; only the rows are checked, when turned into shared types.
- **An experimental warning.** Electron 39's Node 22 prints "SQLite is an experimental feature" once at startup.
- **Effect SQL is a dependency** before any service uses it. Only the RPC layer (ADR 0007) runs on Effect so far.
- **Queries block the main process while they run.** `node:sqlite` is synchronous. Fine for a few thousand rows. T3 Code's client can move it to a worker thread if that stops being true.

## Rejected

- **Drizzle.** Its stable release has no `node:sqlite` driver, so it needs `better-sqlite3`, a native module rebuilt for each Electron. `node:sqlite` support is only in the 1.0 release candidate, its Effect support covers Postgres only, and `@effect/sql-drizzle` works with Effect 3 only.
- **`better-sqlite3` directly.** The same native rebuild, for nothing `node:sqlite` lacks.
- **A repository per table, or a database service with a method per query.** A shallow layer every table would have to grow. Services already are the seam.
- **Keeping JSON and adding stable ids.** Still no atomic writes across files, and no queries for the filters JAG-196 needs.
- **Moving settings too.** Nothing queries them, and `electron-store` already handles defaults.

## Build order

1. The database module and `0001_initial_schema` (this ADR). The app opens `library.db` at launch and closes it on quit; nothing reads or writes it yet.
2. The library: scans land in `wallpapers`, and applied history moves in.
3. Overrides and compatibility, for the wallpaper and compatibility services, and their import.
4. Playlists, out of Steam's config.
5. Screen state, with the new supervisor (ADR 0003).

Playlists came before screen state, swapping the first plan. `screen_state.playlist_id` references `playlists (id)`, and the screen-state import turns each saved playlist name into a playlist id, so the playlists must be in the table before screens can name them.

## Library reads (step 2)

`catalog()` answers from `wallpapers` where `on_disk` is 1. Each read also starts a reconcile in the background: it asks every provider for what it remembers and saves it in one transaction. A wallpaper the scan found is added or updated with `on_disk` 1; one of that provider's it no longer finds turns `on_disk` 0 and keeps its row. A provider whose scan fails keeps its saved rows. When the reconcile changed rows, it announces `wallpaper.getWallpapers` and the UI reads again.

- **A read waits for the scan only when nothing is saved on disk,** as on the first launch, or after Refresh. On later launches the Installed page lists the library before the scan finishes. Refresh starts a fresh reconcile without waiting for it, and the next read waits for that one, so the page shows it is fetching while the scans run.
- **What acts on wallpapers reads `settled`.** Random apply and the compatibility scan call `catalog({ settled: true })`, which waits for the reconcile first, so neither picks or probes a wallpaper whose files went while the app was closed. Browsing does not wait.
- **A change on disk shows after one more read.** The provider's watcher announces the change; that read answers from the saved rows and starts the reconcile, which announces again when it saves the change. A reconcile requested while one runs gets one more after it, because the running scan may have started before the change.
- **A scan that has not changed is not compared.** A provider answers with the same array while it remembers its scan, so the service skips it.
- **Each wallpaper carries `lastAppliedAt`.** `catalog()` no longer returns `appliedHistory`; applying stamps `last_applied_at` on the row with that path. A Steam folder no scan has saved yet, such as one applied from Workshop right after it downloaded, gets a row with only its id, kind and time, keyed from the path as the imports are, and the next scan fills it in.
- **The Workshop id is saved, not derived.** Only Workshop downloads have one; presets do not. Migration `0003_wallpaper_workshop_id` adds the column.
- **Single lookups answer from the table.** `getActive()` names a screen from its row, even when the files are gone, and reads `project.json` only for a wallpaper no scan has saved.
- **When the database cannot be opened, or the first save fails,** the scans answer as before, without history, and the error is logged.

## Overrides and compatibility (step 3)

The wallpaper service reads and writes `wallpaper_overrides`, and the compatibility service `compatibility`. Both are keyed by wallpaper id, so the RPC procedures (ADR 0007) and the UI pass the id, such as `steam:3785631484`, where they passed the folder path.

- **Overrides hold only the user's fields.** `WallpaperOverrides` loses `compatibility`, `autoErrors` and `lastTested`. Saving overrides replaces the row and saving none deletes it; neither touches `compatibility`. A row with a field of the wrong type reads as no overrides, so the backend never gets it.
- **Compatibility is a `CompatibilityResult`** in `src/shared/contracts/compatibility.ts`: status, source, errors and when tested. `getCompatibilityMap` is keyed by wallpaper id, and the details panel reads a wallpaper's status from it instead of from its overrides.
- **A scan never replaces the user's mark.** A scan replaces an earlier scan only with a worse status, so a backend that fails after a clean start counts as failing. A running backend is not watched when its wallpaper already has a result.
- **The backend finds a wallpaper's data by the id its screen names** (since step 5; until then, from its folder). The Wallpaper Engine renderer asks the wallpaper service for the overrides of the screen item's `wallpaperId`; it loads that service when it starts a backend, because the wallpaper service imports the supervisor, which imports the renderer. The compatibility service watches the backend under that id, so it no longer looks a path up in `wallpapers`. A playlist backend is watched as the wallpaper the playlist runner starts it on, which an edit of the playlist can have changed since the screen was saved.
- **The wallpaper service gives a wallpaper its row before its backend starts.** The compatibility service does not write `wallpapers`, so it can record a verdict only for a wallpaper with a row. Applying a Steam folder no scan has saved, such as a Workshop download, first gives it a row with only its id and kind, so even a failed first start is recorded.
- **A wallpaper with a result is let go.** The running backend's output is kept only while the compatibility service checks whether the wallpaper has a result; when it has one, the service stops listening.
- **When the database cannot be opened,** the backend starts without overrides, the compatibility map is empty and the scan probes everything, and saving overrides or a mark fails, which the UI rolls back. Each failure is logged.

## Playlists (step 4)

The playlist service reads and writes `playlists` and `playlist_items`. A `Playlist` in `src/shared/contracts/playlist.ts` carries its id, and its items are wallpaper ids in play order. The RPC procedures and the UI name a playlist by its id: `playlist.get`, `playlist.update`, `playlist.delete`, `playlist.start`, `playlist.stop` and `playlist.active`. Create, rename, reorder, adding and removing items, and the settings all save through one `updatePlaylist`, which replaces the playlist's name, settings and items in one transaction.

- **An item keeps its place when its files go.** It still names its wallpaper's row, so the editor lists it as not installed until the user reinstalls it or removes it. The runner leaves it out of what the backend plays.
- **The playlist service writes only its own tables.** An item must name a wallpaper the library has a row for, or the save is refused. The import is the one place that gives an item's wallpaper a bare row.
- **The database is the source, and the runner writes the one playlist into Steam's config before launch.** `linux-wallpaperengine --playlist <name>` reads Steam's `config.json`, so just before it starts, the runner writes the playlist's installed folders, in saved order, and its six playback settings under the playlist's name. It replaces the items and settings of an entry with that name, keeps any other field Wallpaper Engine saved there, adds the entry when there is none, and leaves every other playlist alone. It copies the file to `config.json.backup` first, as the app always did, and writes nothing when the entry already matches. Overrides go on the command line, not in the file. The runner goes with `--playlist` in JAG-74.
- **A playlist starts on scanned folders.** The import gives each item a row with no folder, so on the first launch after it, restoring a playing playlist waits for the library to be scanned and saved before it picks the folder to start on. Otherwise every item looks uninstalled, the start fails, and the screen is forgotten.
- **A random playlist is shuffled in the database.** Inside the queued `show`, starting a random playlist saves its items in a new random order, then the screen is led by the first installed one, and the runner writes that order for the backend. This keeps the workaround for the backend always opening on the first item (#81), as it was in Steam's config.
- **Screens name a playlist by id** (since step 5; until then by name, in `activePlaylists`). Renaming a playing playlist changes nothing on its screens: the backend keeps playing, and the next start writes it into Steam's config under the new name. A new playlist that takes a deleted one's name is not counted as playing on the deleted one's screens. A screen playing a deleted playlist keeps playing and is stopped as a plain wallpaper; when it is started again, by reapply or at the next launch, it shows the wallpaper it started on. Screens that shared it each go back to their own wallpaper with the current settings, since the playlist may have started on a different one on each.
- **When the database cannot be opened,** the app finds no playlists and saving one fails, which the editor shows. Each failure is logged.

## Screen state (step 5)

The supervisor reads and writes `screen_state`, in [`supervisor.sql.ts`](../../src/main/services/supervisor/supervisor.sql.ts). A `ScreenItem` names its wallpaper by `wallpaperId` and its playlist, if any, by `playlistId`; a playlist screen's wallpaper is the one the playlist started on. ADR 0003 has the supervisor's side: when it reads and saves, and what it does when it cannot.

- **A row holds the screen's wallpaper id, its playlist id, the options it was started with as JSON, and its paused mark.** The options keep the folder, but a screen is started from the folder the library saved last for its wallpaper; the saved one stands in when no scan has saved one. When that folder is gone, as when the library moved while the app was closed, restore and reapply scan the library and start the wallpaper from where it is now, so the screen is not forgotten.
- **The supervisor writes only `screen_state`.** A screen's wallpaper must have a row in `wallpapers`, which applying gives a Steam folder no scan has saved, as in step 3. A screen whose wallpaper has none is shown but not saved, and logged. A playlist that is gone is saved as none, as `ON DELETE SET NULL` does when it is deleted.
- **Applying a folder no provider names is refused,** since the screen could not name it. Every folder the app applies today is a Steam wallpaper folder.
- **Screens are saved whole.** Each save replaces the table in one transaction; it holds a row per screen.
- **`active-wallpapers.json` is no longer opened.** electron-store no longer adds its defaults to the file, so it stays as the upgrade found it.
- **When the database cannot be opened,** wallpapers still show, but screens are not remembered across launches, and nothing is saved for the rest of the run. Each failure is logged.

## Open
- **Settings.** Leaning towards two files, as T3 Code does: one for what the main process reads, one for UI-only preferences. Each would save only what the user changed, as opencode does, so a new default reaches existing users.
- **Tables nothing reads yet**, such as assets, colour stats, favourite and hidden flags, and installed providers. Each comes as a migration with the issue that reads it, not up front as JAG-77 lists.

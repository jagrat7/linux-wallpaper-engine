import { Effect } from 'effect'
import * as SqlClient from 'effect/sql/SqlClient'
import type { Migrations } from './database'

/**
 * The app's schema, oldest first. See docs/adr/0005-sqlite-through-effect-sql.md.
 *
 * Ids are `<provider>:<id>`, such as `steam:3785631484`. Times are epoch ms.
 * JSON columns hold the shared contract types as text.
 */
export const MIGRATIONS: Migrations = {
  '0001_initial_schema': Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient

    yield* sql`
      CREATE TABLE wallpapers (
        id TEXT PRIMARY KEY,
        provider TEXT NOT NULL,
        provider_item_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        type TEXT,
        title TEXT,
        author TEXT,
        age_rating TEXT,
        tags TEXT NOT NULL DEFAULT '[]',
        width INTEGER,
        height INTEGER,
        file_size INTEGER,
        path TEXT,
        thumbnail TEXT,
        preview TEXT,
        on_disk INTEGER NOT NULL DEFAULT 0,
        added_at INTEGER,
        last_seen_at INTEGER,
        last_applied_at INTEGER,
        UNIQUE (provider, provider_item_id)
      ) STRICT
    `

    yield* sql`
      CREATE TABLE wallpaper_overrides (
        wallpaper_id TEXT PRIMARY KEY REFERENCES wallpapers (id) ON DELETE CASCADE,
        overrides TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      ) STRICT
    `

    yield* sql`
      CREATE TABLE compatibility (
        wallpaper_id TEXT PRIMARY KEY REFERENCES wallpapers (id) ON DELETE CASCADE,
        status TEXT NOT NULL,
        source TEXT NOT NULL,
        errors TEXT NOT NULL DEFAULT '[]',
        tested_at INTEGER NOT NULL
      ) STRICT
    `

    yield* sql`
      CREATE TABLE playlists (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        delay REAL NOT NULL,
        time_unit TEXT NOT NULL,
        mode TEXT NOT NULL,
        play_order TEXT NOT NULL,
        update_on_pause INTEGER NOT NULL DEFAULT 0,
        video_sequence INTEGER NOT NULL DEFAULT 0,
        overrides TEXT,
        updated_at INTEGER NOT NULL,
        last_applied_at INTEGER
      ) STRICT
    `

    yield* sql`
      CREATE TABLE playlist_items (
        playlist_id TEXT NOT NULL REFERENCES playlists (id) ON DELETE CASCADE,
        position INTEGER NOT NULL,
        wallpaper_id TEXT NOT NULL REFERENCES wallpapers (id),
        PRIMARY KEY (playlist_id, position)
      ) STRICT
    `
    yield* sql`CREATE INDEX playlist_items_wallpaper ON playlist_items (wallpaper_id)`

    yield* sql`
      CREATE TABLE screen_state (
        screen TEXT PRIMARY KEY,
        wallpaper_id TEXT NOT NULL REFERENCES wallpapers (id),
        playlist_id TEXT REFERENCES playlists (id) ON DELETE SET NULL,
        options TEXT NOT NULL DEFAULT '{}',
        paused INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL
      ) STRICT
    `
  }),
}

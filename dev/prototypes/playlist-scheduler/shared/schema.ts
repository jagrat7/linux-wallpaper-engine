import { Effect } from 'effect'
import * as SqlClient from 'effect/sql/SqlClient'
import type { Migrations } from '../../../../src/main/services/database/database'
// oxlint-disable-next-line local/no-server-deep-imports -- the prototype extends the app's migrations
import { MIGRATIONS } from '../../../../src/main/services/database/database.migrations'

/**
 * The one table the scheduler adds beyond `playlists`, `playlist_items` and
 * `screen_state`. One row per screen that is running a playlist.
 *
 * - `revision` goes up on every write. Work scheduled under an older revision is stale.
 * - `sequence` is the play order of this cycle as wallpaper ids, so previous works when shuffled.
 * - `phase` is `applying` from the moment the switch is chosen until the renderer reports
 *   success, so the intended switch is saved before it is applied.
 * - `due_at` is set while `waiting`, `remaining_ms` while `paused`.
 */
export const SCHEDULER_MIGRATIONS: Migrations = {
  ...MIGRATIONS,
  '0002_playlist_sessions': Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    yield* sql`
      CREATE TABLE playlist_sessions (
        screen TEXT PRIMARY KEY,
        playlist_id TEXT NOT NULL REFERENCES playlists (id) ON DELETE CASCADE,
        revision INTEGER NOT NULL,
        sequence TEXT NOT NULL,
        position INTEGER NOT NULL,
        phase TEXT NOT NULL,
        due_at INTEGER,
        remaining_ms INTEGER,
        updated_at INTEGER NOT NULL
      ) STRICT
    `
  }),
}

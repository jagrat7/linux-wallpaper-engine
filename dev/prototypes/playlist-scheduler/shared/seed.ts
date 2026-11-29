import { Effect } from 'effect'
import * as SqlClient from 'effect/sql/SqlClient'
import { openDatabase } from '../../../../src/main/services/database/database'
import { SCHEDULER_MIGRATIONS } from './schema'

/** Each case runs on a fresh file: six image wallpapers and two playlists. */
export const PLAYLIST_DELAY_MINUTES = 0.05 // 3 seconds
export const P1 = { id: 'playlist-1', items: ['test:w1', 'test:w2', 'test:w3', 'test:w4'] }
export const P2 = { id: 'playlist-2', items: ['test:w5', 'test:w6'] }
/** For the soak case: switches every 300ms, to count rows per switch. */
export const P3 = { id: 'playlist-soak', items: P1.items, delayMinutes: 0.005 }

export async function seedDatabase(filename: string) {
  const db = await openDatabase({ filename, migrations: SCHEDULER_MIGRATIONS })
  await db.run(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      for (const id of [...P1.items, ...P2.items]) {
        const itemId = id.split(':')[1]!
        yield* sql`INSERT INTO wallpapers (id, provider, provider_item_id, kind, on_disk)
          VALUES (${id}, 'test', ${itemId}, 'image', 1)`
      }
      for (const playlist of [P1, P2, P3]) {
        const delay = 'delayMinutes' in playlist ? playlist.delayMinutes : PLAYLIST_DELAY_MINUTES
        yield* sql`INSERT INTO playlists (id, name, delay, time_unit, mode, play_order, updated_at)
          VALUES (${playlist.id}, ${playlist.id}, ${delay}, 'seconds', 'timer', 'sequential', ${Date.now()})`
        for (const [position, wallpaperId] of playlist.items.entries())
          yield* sql`INSERT INTO playlist_items (playlist_id, position, wallpaper_id)
            VALUES (${playlist.id}, ${position}, ${wallpaperId})`
      }
    }),
  )
  await db.close()
}

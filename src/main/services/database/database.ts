import type { Effect } from 'effect'
import type * as SqlClient from 'effect/sql/SqlClient'
import type { Database, DatabaseOptions } from './database.types'
import { openDatabase } from './database.utils'

export type { Database, DatabaseOptions, Imports, Migrations } from './database.types'

/**
 * The app's database, which services run their queries on. Main opens it once
 * at launch; a query sent before that waits for it. When opening fails, every
 * query rejects with the reason, so a service can fall back to what it read before.
 * Owns the file only: each service owns its tables and writes its own SQL.
 */
class DatabaseService implements Database {
  private static instance: DatabaseService | null = null

  private opened: Promise<Database>
  private settleFirstOpen!: (opening: Promise<Database>) => void
  private openCalled = false

  private constructor() {
    this.opened = new Promise((resolve) => {
      this.settleFirstOpen = resolve
    })
    // Queries sent before the first open see it fail; with none, it is not unhandled
    this.opened.catch(() => {})
  }

  static getInstance(): DatabaseService {
    if (!DatabaseService.instance) {
      DatabaseService.instance = new DatabaseService()
    }
    return DatabaseService.instance
  }

  /** Opens and migrates the file, then serves every query. Opening again after `close` serves the new file. */
  open(options: DatabaseOptions): Promise<void> {
    const opening = openDatabase(options)
    // Queries see a failed open; this keeps it from also counting as unhandled
    opening.catch(() => {})
    this.settleFirstOpen(opening)
    this.opened = opening
    this.openCalled = true
    return opening.then(() => undefined)
  }

  async run<A, E>(program: Effect.Effect<A, E, SqlClient.SqlClient>): Promise<A> {
    return (await this.opened).run(program)
  }

  async close(): Promise<void> {
    if (!this.openCalled) return
    const database = await this.opened.catch(() => null)
    await database?.close()
  }
}

export const databaseService = DatabaseService.getInstance()

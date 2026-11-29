import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { Effect } from 'effect'
import * as SqlClient from 'effect/sql/SqlClient'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { openDatabase, type Database, type Imports, type Migrations } from './database'
import { backupPath } from './database.utils'

const createItems: Migrations = {
  '0001_items': Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    yield* sql`CREATE TABLE items (id TEXT PRIMARY KEY, title TEXT NOT NULL) STRICT`
  }),
}

const createTags: Migrations = {
  ...createItems,
  '0002_tags': Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    yield* sql`CREATE TABLE tags (item_id TEXT NOT NULL REFERENCES items (id), tag TEXT NOT NULL) STRICT`
  }),
}

const insertItem = (id: string, title = id) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    yield* sql`INSERT INTO items ${sql.insert({ id, title })}`
  })

const itemIds = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  const rows = yield* sql<{ id: string }>`SELECT id FROM items ORDER BY id`
  return rows.map((row) => row.id)
})

const tableNames = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  const rows = yield* sql<{
    name: string
  }>`SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name`
  return rows.map((row) => row.name)
})

describe('openDatabase', () => {
  let dir: string
  let filename: string
  const opened: Database[] = []

  const open = async (migrations: Migrations, file = filename) => {
    const db = await openDatabase({ filename: file, migrations })
    opened.push(db)
    return db
  }

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lwe-database-'))
    filename = path.join(dir, 'library.db')
  })

  afterEach(async () => {
    await Promise.all(opened.splice(0).map((db) => db.close()))
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('runs the migrations and keeps what was written across a reopen', async () => {
    const first = await open(createItems)
    await first.run(insertItem('steam:1'))
    await first.close()

    const second = await open(createItems)
    expect(await second.run(itemIds)).toEqual(['steam:1'])
    expect(await second.run(tableNames)).toContain('items')
  })

  it('keeps none of a transaction when it fails', async () => {
    const db = await open(createItems)
    const failing = Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* sql.withTransaction(
        Effect.gen(function* () {
          yield* insertItem('steam:1')
          yield* insertItem('steam:2')
          return yield* Effect.fail(new Error('second write failed'))
        }),
      )
    })

    await expect(db.run(failing)).rejects.toThrow('second write failed')
    expect(await db.run(itemIds)).toEqual([])
  })

  it('enforces foreign keys', async () => {
    const db = await open(createTags)
    const orphanTag = Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* sql`INSERT INTO tags ${sql.insert({ item_id: 'steam:missing', tag: 'anime' })}`
    })

    await expect(db.run(orphanTag)).rejects.toThrow()
  })

  it('backs the file up before running pending migrations', async () => {
    const first = await open(createItems)
    await first.run(insertItem('steam:1'))
    await first.close()

    const second = await open(createTags)
    expect(await second.run(tableNames)).toContain('tags')

    const backup = await open(createItems, backupPath(filename, 2))
    expect(await backup.run(itemIds)).toEqual(['steam:1'])
    expect(await backup.run(tableNames)).not.toContain('tags')
  })

  it('takes no backup of a new file or of one that is up to date', async () => {
    const first = await open(createTags)
    await first.close()
    await open(createTags)

    expect(fs.readdirSync(dir).filter((name) => name.endsWith('.bak'))).toEqual([])
  })

  it('says how to recover when the file is not a database', async () => {
    fs.writeFileSync(filename, 'not a database '.repeat(100))

    await expect(open(createItems)).rejects.toThrow(
      `The database at ${filename} is damaged or is not a SQLite database`,
    )
  })

  it('rejects runs after it is closed', async () => {
    const db = await open(createItems)
    await db.close()

    await expect(db.run(itemIds)).rejects.toThrow()
  })
})

describe('openDatabase imports', () => {
  let dir: string
  let filename: string
  const opened: Database[] = []

  const open = async (imports: Imports) => {
    const db = await openDatabase({ filename, migrations: createItems, imports })
    opened.push(db)
    return db
  }

  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lwe-database-'))
    filename = path.join(dir, 'library.db')
  })

  afterEach(async () => {
    await Promise.all(opened.splice(0).map((db) => db.close()))
    fs.rmSync(dir, { recursive: true, force: true })
    vi.restoreAllMocks()
  })

  it('runs an import once, and not again once it is done', async () => {
    const first = await open({ items: insertItem('a') })
    expect(await first.run(itemIds)).toEqual(['a'])
    await first.close()
    opened.splice(0)

    const second = await open({ items: insertItem('a') })

    expect(await second.run(itemIds)).toEqual(['a'])
  })

  it('opens when an import fails, keeps none of its writes, and runs it on the next open', async () => {
    const failing = Effect.andThen(insertItem('a'), Effect.fail(new Error('file unreadable')))
    const throwing = Effect.andThen(insertItem('b'), Effect.die(new Error('bug')))

    const first = await open({ failing, throwing, fine: insertItem('c') })

    expect(await first.run(itemIds)).toEqual(['c'])
    await first.close()
    opened.splice(0)

    const second = await open({ failing: insertItem('a'), throwing, fine: insertItem('z') })

    expect(await second.run(itemIds)).toEqual(['a', 'c'])
  })
})

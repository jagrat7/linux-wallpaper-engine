import { describe, expect, it } from 'vite-plus/test'
import { backupPath, isDamagedDatabase, latestMigrationId } from './database.utils'

describe('latestMigrationId', () => {
  it('is the highest numbered key', () => {
    expect(latestMigrationId(['0002_overrides', '0010_playlists', '0001_wallpapers'])).toBe(10)
  })

  it('is 0 with no migrations', () => {
    expect(latestMigrationId([])).toBe(0)
  })
})

describe('backupPath', () => {
  it('names the version the backup was taken before', () => {
    expect(backupPath('/data/library.db', 3)).toBe('/data/library.db.before-0003.bak')
  })
})

describe('isDamagedDatabase', () => {
  it('finds SQLITE_NOTADB nested in causes and reasons', () => {
    const error = { reason: { cause: { errcode: 26 } } }
    expect(isDamagedDatabase(new Error('open failed', { cause: error }))).toBe(true)
  })

  it('reads the primary code out of an extended SQLITE_CORRUPT code', () => {
    expect(isDamagedDatabase({ errcode: 267 })).toBe(true)
  })

  it('ignores other SQLite errors', () => {
    expect(isDamagedDatabase({ errcode: 19, cause: { errcode: 5 } })).toBe(false)
  })

  it('survives a cause cycle', () => {
    const error: { cause?: unknown } = {}
    error.cause = error
    expect(isDamagedDatabase(error)).toBe(false)
  })
})

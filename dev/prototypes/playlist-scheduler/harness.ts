/**
 * Puts each candidate runner through the JAG-74 crash cases by really killing it
 * (SIGKILL) at chosen moments, and saves every run's raw output under results/.
 *
 *   ./run.sh [xstate|workflow|fibers ...] [--case <name>]
 *
 * Nothing here starts linux-wallpaperengine or touches the user's wallpapers: the
 * renderer is a detached `sleep` renamed `fake-renderer run=<id> ...`, and the
 * database is a fresh file in the OS temp folder for each run.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import * as readline from 'node:readline'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { findRendererProcesses, killAndWait } from './shared/procs'
import { P1, P2, P3, PLAYLIST_DELAY_MINUTES, seedDatabase } from './shared/seed'

// The bundled harness runs from .build/, one level below this folder.
const HERE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const D = Math.round(PLAYLIST_DELAY_MINUTES * 60_000)
const APPLY_MS = 600
const SCREEN = 'PROTO-1'
const [w1, w2, w3] = P1.items as [string, string, string, string]
const [w5] = P2.items as [string, string]

interface Candidate {
  name: string
  runner: string
  /** How late a timed switch may be and still pass. */
  toleranceMs: number
}

const CANDIDATES: Record<string, Candidate> = {
  xstate: { name: 'xstate', runner: '.build/xstate-runner.mjs', toleranceMs: 250 },
  workflow: { name: 'workflow', runner: '.build/workflow-runner.mjs', toleranceMs: 1500 },
  fibers: { name: 'fibers', runner: '.build/fibers-runner.mjs', toleranceMs: 250 },
}

interface Event {
  t: number
  ev: string
  gen: number
  [key: string]: unknown
}

interface Check {
  name: string
  ok: boolean
  detail: string
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

class Harness {
  readonly events: Event[] = []
  readonly checks: Check[] = []
  readonly lines: string[] = []
  readonly runId: string
  readonly db: string
  readonly t0 = Date.now()
  private child?: ChildProcess
  private gen = 0
  private waiters: { pred: (e: Event) => boolean; resolve: (e: Event) => void }[] = []
  private sampler?: NodeJS.Timeout
  maxProcesses = 0
  duplicateSamples: string[] = []
  spawnChecks: { gen: number; item: string; phase: string; matches: boolean; kind: string }[] = []

  constructor(
    readonly candidate: Candidate,
    readonly caseName: string,
  ) {
    this.runId = `${candidate.name}-${caseName}-${Date.now()}`
    const dir = path.join(os.tmpdir(), 'lwe-playlist-proto')
    fs.mkdirSync(dir, { recursive: true })
    this.db = path.join(dir, `${this.runId}.db`)
  }

  rel(t = Date.now()) {
    return `+${String(t - this.t0).padStart(6)}ms`
  }

  note(text: string) {
    this.lines.push(`${this.rel()} [harness] ${text}`)
  }

  check(name: string, ok: boolean, detail = '') {
    this.checks.push({ name, ok, detail })
    this.lines.push(
      `${this.rel()} [check] ${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`,
    )
  }

  async setup() {
    await seedDatabase(this.db)
    this.note(`seeded ${this.db}; delay ${D}ms, apply ${APPLY_MS}ms, screen ${SCREEN}`)
    this.sampler = setInterval(() => {
      const procs = findRendererProcesses(this.runId)
      const perScreen = new Map<string, number>()
      for (const p of procs) perScreen.set(p.screen, (perScreen.get(p.screen) ?? 0) + 1)
      for (const [screen, count] of perScreen) {
        this.maxProcesses = Math.max(this.maxProcesses, count)
        if (count > 1)
          this.duplicateSamples.push(
            `${this.rel()} ${screen}: ${procs.map((p) => `${p.pid}:${p.item}`).join(', ')}`,
          )
      }
    }, 20)
  }

  start() {
    this.gen++
    const gen = this.gen
    const child = spawn(
      process.execPath,
      [
        '--no-warnings',
        this.candidate.runner,
        '--db',
        this.db,
        '--run',
        this.runId,
        '--apply-ms',
        String(APPLY_MS),
      ],
      {
        cwd: HERE,
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, NODE_NO_WARNINGS: '1' },
      },
    )
    this.child = child
    this.note(`runner #${gen} started (pid ${child.pid})`)
    readline.createInterface({ input: child.stdout! }).on('line', (line) => {
      let event: Event
      try {
        event = { ...(JSON.parse(line) as Omit<Event, 'gen'>), gen } as Event
      } catch {
        this.lines.push(`${this.rel()} [runner#${gen} stdout] ${line}`)
        return
      }
      this.lines.push(`${this.rel(event.t)} [runner#${gen}] ${line}`)
      if (event.ev === 'renderer-spawned') this.inspectSpawn(event)
      this.events.push(event)
      this.waiters = this.waiters.filter((w) => {
        if (!w.pred(event)) return true
        w.resolve(event)
        return false
      })
    })
    readline
      .createInterface({ input: child.stderr! })
      .on('line', (line) => this.lines.push(`${this.rel()} [runner#${gen} stderr] ${line}`))
    child.on('exit', (code, signal) =>
      this.note(`runner #${gen} exited (code ${code}, signal ${signal})`),
    )
  }

  /** Read the saved row the moment a renderer is spawned: was the switch saved before it was applied? */
  private inspectSpawn(event: Event) {
    const row = this.readRow()
    const item = String(event.wallpaperId)
    const matches = !!row && (JSON.parse(row.sequence) as string[])[row.position] === item
    const kind = row?.phase === 'applying' ? 'intent' : 'restore'
    this.spawnChecks.push({ gen: event.gen, item, phase: row?.phase ?? 'none', matches, kind })
    this.lines.push(
      `${this.rel()} [db at spawn] phase=${row?.phase} revision=${row?.revision} position=${row?.position} item=${item} matches=${matches}`,
    )
  }

  readRow() {
    const db = new DatabaseSync(this.db, { readOnly: true })
    try {
      db.exec('PRAGMA busy_timeout = 2000')
      return db.prepare('SELECT * FROM playlist_sessions WHERE screen = ?').get(SCREEN) as
        | {
            phase: string
            revision: number
            position: number
            sequence: string
            playlist_id: string
            due_at: number | null
          }
        | undefined
    } finally {
      db.close()
    }
  }

  /** Rows per table, leaving out the seeded and migration tables that never change. */
  rowCounts() {
    const db = new DatabaseSync(this.db, { readOnly: true })
    try {
      db.exec('PRAGMA busy_timeout = 2000')
      const tables = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
        .all() as { name: string }[]
      const counts: Record<string, number> = {}
      for (const { name } of tables) {
        if (/migrations$|^wallpapers$|^playlist_items$|^playlists$/.test(name)) continue
        counts[name] = (db.prepare(`SELECT count(*) AS n FROM "${name}"`).get() as { n: number }).n
      }
      return counts
    } finally {
      db.close()
    }
  }

  dumpDatabase() {
    const db = new DatabaseSync(this.db, { readOnly: true })
    try {
      db.exec('PRAGMA busy_timeout = 2000')
      this.lines.push(
        `${this.rel()} [db] playlist_sessions: ${JSON.stringify(db.prepare('SELECT * FROM playlist_sessions').all())}`,
      )
      this.lines.push(
        `${this.rel()} [db] screen_state: ${JSON.stringify(db.prepare('SELECT * FROM screen_state').all())}`,
      )
      const tables = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
        .all() as { name: string }[]
      const counts = tables.map(({ name }) => {
        const row = db.prepare(`SELECT count(*) AS n FROM "${name}"`).get() as { n: number }
        return `${name}=${row.n}`
      })
      this.lines.push(`${this.rel()} [db] row counts: ${counts.join(' ')}`)
    } finally {
      db.close()
    }
  }

  send(command: object) {
    this.note(`send ${JSON.stringify(command)}`)
    this.child!.stdin!.write(`${JSON.stringify(command)}\n`)
  }

  async kill(why: string) {
    const child = this.child!
    this.note(`SIGKILL runner #${this.gen} (${why})`)
    const exited = new Promise((r) => child.once('exit', r))
    child.kill('SIGKILL')
    await exited
  }

  /** Resolves with the first event, from now on, that matches. */
  waitFor(label: string, pred: (e: Event) => boolean, timeoutMs = 4 * D): Promise<Event> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w.resolve !== done)
        this.check(`saw ${label}`, false, `timed out after ${timeoutMs}ms`)
        reject(new Error(`timed out waiting for ${label}`))
      }, timeoutMs)
      const done = (e: Event) => {
        clearTimeout(timer)
        resolve(e)
      }
      this.waiters.push({ pred, resolve: done })
    })
  }

  eventsAfter(t: number, ev: string) {
    return this.events.filter((e) => e.ev === ev && e.t >= t)
  }

  async teardown() {
    if (this.child && this.child.exitCode === null && this.child.signalCode === null)
      await this.kill('end of case')
    await sleep(100)
    clearInterval(this.sampler)
    const leftovers = findRendererProcesses(this.runId)
    this.note(
      `renderer processes left after the runner died: ${leftovers.map((p) => `${p.pid}:${p.item}:${p.state}`).join(', ') || 'none'}`,
    )
    for (const p of leftovers) await killAndWait(p.pid)
    this.dumpDatabase()
    this.check(
      'never more than one renderer process per screen (sampled every 20ms)',
      this.duplicateSamples.length === 0,
      `max ${this.maxProcesses}${this.duplicateSamples.length ? `; ${this.duplicateSamples.slice(0, 3).join(' | ')}` : ''}`,
    )
    const unsaved = this.spawnChecks.filter((s) => !s.matches)
    this.check(
      'every renderer start matched the saved row (intended switch persisted before apply)',
      unsaved.length === 0,
      `${this.spawnChecks.filter((s) => s.kind === 'intent').length} switches saved as applying first, ${this.spawnChecks.filter((s) => s.kind === 'restore').length} restores of the saved current item${unsaved.length ? `; mismatches ${JSON.stringify(unsaved)}` : ''}`,
    )
  }
}

const isIntent =
  (item: string, after = 0) =>
  (e: Event) =>
    e.ev === 'intent' && e.wallpaperId === item && e.t >= after
const isApplied =
  (item: string, after = 0) =>
  (e: Event) =>
    e.ev === 'applied' && e.wallpaperId === item && e.t >= after
const isSpawned = (item: string) => (e: Event) =>
  e.ev === 'renderer-spawned' && e.wallpaperId === item
const isReady = (e: Event) => e.ev === 'ready'

const lateness = (h: Harness, label: string, actual: number, expected: number) => {
  const late = actual - expected
  h.check(
    `${label} happened on time`,
    late >= -50 && late <= h.candidate.toleranceMs,
    `${late}ms after the saved deadline (tolerance ${h.candidate.toleranceMs}ms)`,
  )
  return late
}

async function startPlaylist(h: Harness, playlistId = P1.id) {
  const ready = h.waitFor('ready', isReady, 20_000)
  h.start()
  await ready
  const applied = h.waitFor(
    `applied ${playlistId === P1.id ? w1 : w5}`,
    isApplied(playlistId === P1.id ? w1 : w5),
  )
  h.send({ cmd: 'start', screen: SCREEN, playlistId })
  return applied
}

async function restart(h: Harness) {
  const ready = h.waitFor('ready after restart', isReady, 20_000)
  h.start()
  return ready
}

const CASES: Record<string, (h: Harness) => Promise<void>> = {
  async 'kill-during-wait'(h) {
    const a1 = await startPlaylist(h)
    await sleep(1000)
    await h.kill('1s into a 3s wait')
    await sleep(500)
    const restarted = Date.now()
    const intent2 = h.waitFor('intent w2', isIntent(w2))
    await restart(h)
    const i2 = await intent2
    lateness(h, 'the switch after restart', i2.t, a1.dueAt as number)
    h.check(
      'the wait was not restarted from zero',
      i2.t < restarted + D - 200,
      `switched ${i2.t - restarted}ms after the restart began; a full delay would be ${D}ms`,
    )
    await h.waitFor('applied w2', isApplied(w2))
  },

  async 'kill-during-apply'(h) {
    await startPlaylist(h)
    const s2 = await h.waitFor('renderer spawned for w2', isSpawned(w2))
    const intent = h.events.findLast((e) => e.ev === 'intent' && e.wallpaperId === w2)!
    await h.kill('w2 spawned, apply not yet confirmed')
    const orphans = findRendererProcesses(h.runId)
    h.note(
      `orphaned renderers right after the kill: ${orphans.map((p) => `${p.pid}:${p.item}`).join(', ')}`,
    )
    const row = h.readRow()
    h.check(
      'the switch to w2 was saved as applying before the crash',
      row?.phase === 'applying' && row.revision === intent.revision,
      `phase=${row?.phase} revision=${row?.revision}`,
    )
    await sleep(300)
    const restarted = Date.now()
    const firstApplied = h.waitFor(
      'first applied after restart',
      (e) => e.ev === 'applied' && e.t >= restarted,
    )
    await restart(h)
    const a = await firstApplied
    h.check(
      'the saved switch was finished, not skipped or repeated',
      a.wallpaperId === w2 && a.revision === intent.revision,
      `applied ${String(a.wallpaperId)} at revision ${String(a.revision)}; intended ${w2} at revision ${String(intent.revision)}`,
    )
    h.check(
      'the orphaned w2 renderer was killed',
      !findRendererProcesses(h.runId).some((p) => p.pid === s2.pid),
    )
    const i3 = await h.waitFor('intent w3', isIntent(w3))
    lateness(h, 'the next switch', i3.t, a.dueAt as number)
  },

  async 'restart-after-deadline'(h) {
    const a1 = await startPlaylist(h)
    await h.kill('just after w1 was applied')
    await sleep(3 * D + 500)
    h.note(
      `down for ${Date.now() - (a1.t as number)}ms: ${Math.floor((Date.now() - (a1.t as number)) / D)} switches missed`,
    )
    const restarted = Date.now()
    await restart(h)
    const first = await h.waitFor(
      'first applied after restart',
      (e) => e.ev === 'applied' && e.t >= restarted,
    )
    await sleep(first.t + D - 400 - Date.now())
    const intents = h.eventsAfter(restarted, 'intent')
    h.check(
      'exactly one switch on restart, to the next item',
      intents.length === 1 && intents[0]!.wallpaperId === w2,
      `intents after restart: ${intents.map((e) => e.wallpaperId).join(', ')}`,
    )
    h.check(
      'the switch came promptly',
      first.t - restarted < 3000 + h.candidate.toleranceMs,
      `${first.t - restarted}ms after restart`,
    )
    const i3 = await h.waitFor('intent w3', isIntent(w3))
    lateness(h, 'the following switch', i3.t, first.dueAt as number)
  },

  async 'change-mid-switch'(h) {
    await startPlaylist(h)
    await h.waitFor('renderer spawned for w2', isSpawned(w2))
    const old = h.events.findLast((e) => e.ev === 'intent' && e.wallpaperId === w2)!
    const changedAt = Date.now()
    h.send({ cmd: 'start', screen: SCREEN, playlistId: P2.id })
    await h.waitFor('applied w5', isApplied(w5, changedAt))
    await sleep(2 * D + 500)
    const p1After = h.events.filter(
      (e) =>
        (e.ev === 'intent' || e.ev === 'applied') &&
        e.t >= changedAt &&
        P1.items.includes(String(e.wallpaperId)),
    )
    h.check(
      'the in-flight P1 switch never completed and nothing from P1 ran after the change',
      p1After.length === 0,
      p1After.map((e) => `${e.ev} ${String(e.wallpaperId)}`).join(', ') || 'none',
    )
    const stale = h.events.filter((e) => e.ev === 'stale' && e.t >= changedAt)
    const oldApplied = h.events.some((e) => e.ev === 'applied' && e.revision === old.revision)
    h.check(
      'the old switch was dropped: refused as stale, or cancelled before it could write',
      !oldApplied,
      stale.length > 0
        ? `refused: ${stale.map((e) => JSON.stringify(e)).join(' | ')}`
        : `cancelled: no write for revision ${String(old.revision)} after the change`,
    )
    const row = h.readRow()
    h.check('the screen ends on P2', row?.playlist_id === P2.id, `playlist_id=${row?.playlist_id}`)
  },

  async 'change-then-kill'(h) {
    const a1 = await startPlaylist(h)
    await sleep(500)
    const changedAt = Date.now()
    h.send({ cmd: 'start', screen: SCREEN, playlistId: P2.id })
    await h.waitFor('applied w5', isApplied(w5, changedAt))
    await h.kill('P2 shown, P1 timer was pending before the change')
    await sleep(Math.max(0, (a1.dueAt as number) + 1000 - Date.now()))
    h.note('the old P1 deadline has passed while the runner was down')
    await restart(h)
    await sleep(2 * D + 500)
    const p1After = h.events.filter(
      (e) =>
        (e.ev === 'intent' || e.ev === 'applied') &&
        e.t >= changedAt &&
        P1.items.includes(String(e.wallpaperId)),
    )
    h.check(
      'the stale P1 timer did nothing after the restart',
      p1After.length === 0,
      p1After.map((e) => `${e.ev} ${String(e.wallpaperId)}`).join(', ') || 'none',
    )
    const row = h.readRow()
    h.check('the screen stays on P2', row?.playlist_id === P2.id, `playlist_id=${row?.playlist_id}`)
  },

  async soak(h) {
    const ready = h.waitFor('ready', isReady, 20_000)
    h.start()
    await ready
    h.send({ cmd: 'start', screen: SCREEN, playlistId: P3.id })
    const appliedCount = () => h.events.filter((e) => e.ev === 'applied').length
    const countsAt = async (n: number) => {
      while (appliedCount() < n) await sleep(50)
      await sleep(100)
      const counts = h.rowCounts()
      h.note(`after ${n} switches: ${JSON.stringify(counts)}`)
      return Object.values(counts).reduce((a, b) => a + b, 0)
    }
    const at10 = await countsAt(10)
    const at30 = await countsAt(30)
    h.check(
      'stored rows do not grow with the number of switches',
      at30 === at10,
      `${at10} rows after 10 switches, ${at30} after 30: ${((at30 - at10) / 20).toFixed(1)} rows per switch`,
    )
  },

  async controls(h) {
    const a1 = await startPlaylist(h)
    await sleep(1000)
    const paused = h.waitFor('paused', (e) => e.ev === 'paused')
    h.send({ cmd: 'pause', screen: SCREEN })
    const p = await paused
    h.check(
      'pause kept the time left',
      Math.abs((p.remainingMs as number) - ((a1.dueAt as number) - p.t)) < 100,
      `remaining ${String(p.remainingMs)}ms`,
    )
    await sleep(D + 500)
    h.check('no switch while paused', h.eventsAfter(p.t, 'intent').length === 0)
    h.check(
      'the renderer is stopped (SIGSTOP)',
      findRendererProcesses(h.runId).every((x) => x.state === 'T'),
      findRendererProcesses(h.runId)
        .map((x) => `${x.pid}:${x.state}`)
        .join(', '),
    )

    await h.kill('while paused')
    const restoredPaused = h.waitFor(
      'restored paused',
      (e) => e.ev === 'renderer-ready' && e.paused === true,
      10_000,
    )
    const restartedAt = Date.now()
    await restart(h)
    await restoredPaused
    await sleep(D)
    h.check('still paused after a restart', h.eventsAfter(restartedAt, 'intent').length === 0)
    h.check(
      'the restored renderer is stopped',
      findRendererProcesses(h.runId).every((x) => x.state === 'T'),
      findRendererProcesses(h.runId)
        .map((x) => `${x.pid}:${x.state}`)
        .join(', '),
    )

    const resumed = h.waitFor('resumed', (e) => e.ev === 'resumed')
    h.send({ cmd: 'resume', screen: SCREEN })
    const r = await resumed
    h.check(
      'resume used the saved time left',
      Math.abs((r.remainingMs as number) - (p.remainingMs as number)) < 5,
      `remaining ${String(r.remainingMs)}ms`,
    )
    const i2 = await h.waitFor('intent w2 after resume', isIntent(w2, r.t))
    lateness(h, 'the switch after resume', i2.t, r.dueAt as number)
    await h.waitFor('applied w2', isApplied(w2, r.t))

    const nextAt = Date.now()
    h.send({ cmd: 'next', screen: SCREEN })
    const i3 = await h.waitFor('intent w3 after next', isIntent(w3, nextAt))
    h.check('next switched at once', i3.t - nextAt < 300, `${i3.t - nextAt}ms`)
    await h.waitFor('applied w3', isApplied(w3, nextAt))

    const prevAt = Date.now()
    h.send({ cmd: 'previous', screen: SCREEN })
    const back = await h.waitFor('intent w2 after previous', isIntent(w2, prevAt))
    h.check('previous switched back at once', back.t - prevAt < 300, `${back.t - prevAt}ms`)
    const a2 = await h.waitFor('applied w2', isApplied(w2, prevAt))
    const timed = await h.waitFor('timed intent w3', isIntent(w3, a2.t))
    lateness(h, 'the timer after previous', timed.t, a2.dueAt as number)
    const extra = h.events.filter((e) => e.ev === 'intent' && e.t > a2.t && e.t < timed.t)
    h.check(
      'controls left no stray timers',
      extra.length === 0,
      extra.map((e) => String(e.wallpaperId)).join(', ') || 'none',
    )
  },
}

async function runCase(candidate: Candidate, caseName: string) {
  const h = new Harness(candidate, caseName)
  await h.setup()
  let error: unknown
  try {
    await CASES[caseName]!(h)
  } catch (e) {
    error = e
    h.note(`case aborted: ${e instanceof Error ? e.message : String(e)}`)
  }
  await h.teardown()
  const failed = h.checks.filter((c) => !c.ok)
  const verdict = !error && failed.length === 0 ? 'PASS' : 'FAIL'
  const dir = path.join(HERE, 'results', candidate.name)
  fs.mkdirSync(dir, { recursive: true })
  const header = [
    `candidate: ${candidate.name}`,
    `case: ${caseName}`,
    `run: ${h.runId}`,
    `date: ${new Date(h.t0).toISOString()}`,
    `node: ${process.version}`,
    `env: ${['PROTO_POLL_MS', 'PROTO_RUNNER_STORAGE'].map((k) => `${k}=${process.env[k] ?? '(default)'}`).join(' ')}`,
    `verdict: ${verdict} (${h.checks.length - failed.length}/${h.checks.length} checks)`,
    '',
    ...h.checks.map(
      (c) => `${c.ok ? 'PASS' : 'FAIL'} ${c.name}${c.detail ? ` — ${c.detail}` : ''}`,
    ),
    '',
    '--- raw output ---',
  ]
  const variant = process.env.PROTO_VARIANT ? `.${process.env.PROTO_VARIANT}` : ''
  fs.writeFileSync(
    path.join(dir, `${caseName}${variant}.txt`),
    `${[...header, ...h.lines].join('\n')}\n`,
  )
  if (!process.env.PROTO_KEEP_DB) {
    fs.rmSync(h.db, { force: true })
    for (const suffix of ['-wal', '-shm']) fs.rmSync(h.db + suffix, { force: true })
  }
  console.log(
    `${verdict} ${candidate.name} ${caseName} (${h.checks.length - failed.length}/${h.checks.length})`,
  )
  for (const c of failed) console.log(`   FAIL ${c.name} — ${c.detail}`)
  return { candidate: candidate.name, caseName, verdict, checks: h.checks }
}

const argv = process.argv.slice(2)
const caseIndex = argv.indexOf('--case')
const onlyCase = caseIndex === -1 ? undefined : argv[caseIndex + 1]
const names = argv.filter(
  (a, i) => !a.startsWith('--') && (caseIndex === -1 || i !== caseIndex + 1),
)
const candidates = (names.length ? names : Object.keys(CANDIDATES)).map((n) => CANDIDATES[n]!)

for (const stale of findRendererProcesses()) await killAndWait(stale.pid)
for (const candidate of candidates) {
  for (const caseName of Object.keys(CASES)) {
    if (onlyCase && caseName !== onlyCase) continue
    await runCase(candidate, caseName)
  }
}
process.exit(0)

import type { ScreenItem } from '@wallpaperx/contracts/wallpaper'
import { databaseService } from '../database/database'
import { invalidationService } from '../invalidation'
import { RENDERERS, type RenderSession } from '../renderers/renderer'
import type { ISupervisorService } from './supervisor.interface'
import type {
  Placements,
  ScreenEntry,
  ScreenState,
  SupervisorCommand,
  SupervisorResults,
} from './supervisor.types'
import { distinctItems, distinctPlacements, itemOn, pickRenderer } from './supervisor.utils'
import { saveScreens, savedScreens } from './supervisor.sql'

const QUITTING = 'The app is quitting'

// A start the supervisor makes: screens that should end up in one or more sessions
interface Start {
  screens: string[]
  item: ScreenItem
  /** Left out keeps each screen's paused mark */
  paused?: boolean
}

type ShowResult = SupervisorResults['show']

/**
 * Tracks every session, remembers what each screen shows, and picks the
 * renderer for each item. Knows no backend: renderers start, stop and pause
 * them, and hand back sessions. Commands run one at a time through one queue,
 * so two callers never interleave on the same screen. Screens are saved in
 * `screen_state` after every command, so the next launch can restore them,
 * and read back before the first command runs. When the database cannot be
 * read, screens still show but are not remembered across launches. See
 * docs/adr/0003-supervisor-takes-commands.md and
 * docs/adr/0005-sqlite-through-effect-sql.md.
 */
class SupervisorService implements ISupervisorService {
  private static instance: SupervisorService | null = null

  private entries = new Map<string, ScreenEntry>()
  private queue: Promise<unknown> = Promise.resolve()
  private closed = false
  // Whether the saved screens have been read; the first command reads them
  private loaded = false
  // False once reading the saved screens failed, so a save cannot wipe what is there
  private remembers = true
  // The last save, which the next one waits for, so they land in order
  private saving: Promise<void> = Promise.resolve()

  // Each command's handler, so `dispatch` answers with that command's result
  private handlers: {
    [K in SupervisorCommand['kind']]: (
      command: Extract<SupervisorCommand, { kind: K }>,
    ) => Promise<SupervisorResults[K]>
  } = {
    show: ({ placements, replace }) => this.show(placements, replace ?? false),
    stop: ({ screens }) => this.stop(screens),
    pause: ({ screens }) => this.setPaused(screens, true),
    resume: ({ screens }) => this.setPaused(screens, false),
  }

  private constructor() {}

  static getInstance(): SupervisorService {
    if (!SupervisorService.instance) {
      SupervisorService.instance = new SupervisorService()
    }
    return SupervisorService.instance
  }

  dispatch<K extends SupervisorCommand['kind']>(
    command: Extract<SupervisorCommand, { kind: K }>,
  ): Promise<SupervisorResults[K]> {
    const handle = this.handlers[command.kind]
    return this.enqueue(() => handle(command))
  }

  screens(): ReadonlyMap<string, ScreenState> {
    return new Map(
      [...this.entries].map(([screen, { item, paused, session }]) => [
        screen,
        { item, paused, live: session !== undefined },
      ]),
    )
  }

  shutdown(): void {
    this.closed = true
    for (const renderer of RENDERERS) renderer.shutdown()
  }

  // ── Commands ───────────────────────────────────────────────────────────

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    if (this.closed) return Promise.reject(new Error(QUITTING))
    const result = this.queue.then(async () => {
      // A command queued before quit never runs
      if (this.closed) throw new Error(QUITTING)
      if (!this.loaded) await this.load()
      return task()
    })
    this.queue = result.catch(() => undefined)
    return result
  }

  private async show(placements: Placements, replace: boolean): Promise<ShowResult> {
    const list = distinctPlacements(
      typeof placements === 'function' ? await placements(this.screens()) : placements,
    )
    const placed = new Set(list.flatMap((placement) => placement.screens))
    const cleared = replace ? [...this.entries.keys()].filter((screen) => !placed.has(screen)) : []

    // A placed screen with no session is cleared by its new item too, for a backend a crash left there
    const fallback = new Map(
      list.flatMap((placement) => placement.screens.map((screen) => [screen, placement.item])),
    )
    const rest = await this.release([...placed, ...cleared], fallback)

    const result: ShowResult = { shown: [], failed: [], pauseFailed: [] }
    for (const start of rest) await this.start(start, result)
    for (const placement of list) {
      if (await this.start(placement, result)) result.shown.push(...placement.screens)
    }
    // What a placement moved away from stays saved while the backend is missing, as the placement could not start
    const missing = result.failed.some((failed) => failed.reason === 'missing-backend')
    if (!missing && !this.closed) for (const screen of cleared) this.entries.delete(screen)
    await this.save()
    return result
  }

  private async stop(screens?: string[]): Promise<SupervisorResults['stop']> {
    const stopped = this.known(screens)
    const rest = await this.release(stopped)
    for (const screen of stopped) this.entries.delete(screen)
    // Restart failures only forget those screens, which the caller's stop announces anyway
    const ignored: ShowResult = { shown: [], failed: [], pauseFailed: [] }
    for (const start of rest) await this.start(start, ignored)
    await this.save()
    return { stopped }
  }

  private async setPaused(
    screens: string[] | undefined,
    paused: boolean,
  ): Promise<SupervisorResults['pause']> {
    const changed: string[] = []
    const failed: string[] = []
    const targets = this.known(screens)

    // A session pauses as a whole, so screens sharing one flip together
    const bySession = new Map<RenderSession, string[]>()
    for (const screen of targets) {
      const entry = this.entries.get(screen)
      if (!entry?.session) {
        failed.push(screen)
        continue
      }
      if (entry.paused === paused) continue
      bySession.set(entry.session, [...(bySession.get(entry.session) ?? []), screen])
    }

    for (const [session, requested] of bySession) {
      const reached = paused ? await session.pause?.() : await session.resume?.()
      if (!reached) {
        failed.push(...requested)
        continue
      }
      for (const screen of session.screens) {
        const entry = this.entries.get(screen)
        if (entry?.session !== session || entry.paused === paused) continue
        entry.paused = paused
        changed.push(screen)
      }
    }
    if (changed.length > 0) await this.save()
    return { changed, failed }
  }

  // ── Sessions ───────────────────────────────────────────────────────────

  /**
   * Free `screens`: stop the sessions that draw on them and clear, through
   * their renderer, the ones no session draws, by the item each saved and the
   * item `fallback` places there. Returns the starts that bring
   * back the rest of each stopped session, one per session, with its own item.
   * The screens keep their entries, no longer live.
   */
  private async release(
    screens: string[],
    fallback: ReadonlyMap<string, ScreenItem> = new Map(),
  ): Promise<Start[]> {
    const targets = new Set(screens)
    // Read before any session stops: only these may be cleared by command line
    const idle = screens.filter((screen) => !this.entries.get(screen)?.session)

    const sessions = new Set(screens.flatMap((screen) => this.entries.get(screen)?.session ?? []))
    const rest: Start[] = []
    for (const session of sessions) {
      const left = this.screensOf(session).filter((screen) => !targets.has(screen))
      await session.stop()
      for (const screen of this.screensOf(session)) delete this.entries.get(screen)?.session
      const first = left[0] && this.entries.get(left[0])
      if (first) rest.push({ screens: left, item: first.item })
    }

    for (const screen of idle) {
      // What the screen saved, and what is being placed: a crash after a start
      // but before its save leaves the second running, which the window finds only by it
      const items = [this.entries.get(screen)?.item, fallback.get(screen)].filter(
        (item): item is ScreenItem => item !== undefined,
      )
      for (const item of distinctItems(items)) {
        await pickRenderer(item)?.clear({ screens: [screen], item })
      }
    }
    return rest
  }

  /**
   * Start `item` on `screens` and record the sessions, pausing any whose
   * screens are marked paused. Records a failure in `result`, forgetting the
   * screens unless the backend is missing or the app is quitting. Returns
   * whether it started.
   */
  private async start({ screens, item, paused }: Start, result: ShowResult): Promise<boolean> {
    const renderer = pickRenderer(item)
    if (!renderer) {
      result.failed.push({ screens, reason: 'failed', message: 'No renderer can show this item' })
      for (const screen of screens) this.entries.delete(screen)
      return false
    }

    let sessions: RenderSession[] = []
    const started = await renderer.start({
      screens,
      item,
      onExit: (lost) => this.lose(sessions, lost),
    })

    if (!started.ok) {
      result.failed.push({ screens, reason: started.reason, message: started.message })
      // A missing backend or a quit keeps what the screens showed, so the next start brings it back
      if (started.reason !== 'missing-backend' && !this.closed) {
        for (const screen of screens) this.entries.delete(screen)
      }
      return false
    }

    sessions = started.sessions
    for (const session of sessions) {
      const marks = session.screens.map(
        (screen) => paused ?? this.entries.get(screen)?.paused ?? false,
      )
      for (const screen of session.screens) {
        this.entries.set(screen, { item: itemOn(screen, item), paused: false, session })
      }
      if (marks.some(Boolean)) await this.pauseNew(session, result)
    }
    return true
  }

  // Pause a session that just started on screens marked paused
  private async pauseNew(session: RenderSession, result: ShowResult): Promise<void> {
    const ok = (await session.pause?.()) ?? false
    if (!ok) result.pauseFailed.push(...session.screens)
    for (const screen of session.screens) {
      const entry = this.entries.get(screen)
      if (entry?.session === session) entry.paused = ok
    }
  }

  // A backend died by itself: forget the screens it still drew and announce it
  private lose(sessions: readonly RenderSession[], screens: readonly string[]): void {
    if (this.closed) return
    const lost = screens.filter((screen) => {
      const session = this.entries.get(screen)?.session
      return session !== undefined && sessions.includes(session)
    })
    if (lost.length === 0) return
    for (const screen of lost) this.entries.delete(screen)
    void this.save()
    invalidationService.emit('wallpaper.stopped')
  }

  // The named screens the supervisor knows, each once; every screen when none are named
  private known(screens?: string[]): string[] {
    if (!screens) return [...this.entries.keys()]
    return [...new Set(screens)].filter((screen) => this.entries.has(screen))
  }

  // The screens `session` still draws; a screen a newer session took over is not its any more
  private screensOf(session: RenderSession): string[] {
    return session.screens.filter((screen) => this.entries.get(screen)?.session === session)
  }

  // ── Saved screens ──────────────────────────────────────────────────────

  /**
   * Read the screens the last run saved, before the first command. None is
   * live. When that fails, screens are not remembered this run: a save then
   * could replace what the next launch would restore.
   */
  private async load(): Promise<void> {
    this.loaded = true
    try {
      const saved = await databaseService.run(savedScreens)
      for (const [screen, { item, paused }] of saved) this.entries.set(screen, { item, paused })
    } catch (error) {
      this.remembers = false
      console.error('Reading the saved screens failed; screens are not remembered this run:', error)
    }
  }

  // Saved screens must outlive a quit, so nothing is saved once it starts. A failed save is logged
  private save(): Promise<void> {
    if (this.closed || !this.remembers) return this.saving
    const screens = new Map(
      [...this.entries].map(([screen, { item, paused }]) => [screen, { item, paused }]),
    )
    this.saving = this.saving
      .then(() => databaseService.run(saveScreens(screens, Date.now())))
      .then(
        () => undefined,
        (error: unknown) => console.error('Saving the screens failed:', error),
      )
    return this.saving
  }
}

export const supervisorService = SupervisorService.getInstance()

export type { ISupervisorService } from './supervisor.interface'
export type {
  Placement,
  ScreenState,
  SupervisorCommand,
  SupervisorResults,
} from './supervisor.types'

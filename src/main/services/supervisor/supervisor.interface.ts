import type {
  ScreenState,
  SupervisorCommand,
  SupervisorResults,
} from '@wallpaperx/contracts/supervisor'

/**
 * Tracks every session, remembers what each screen shows, and picks the renderer
 * for each item. Knows no backend. See docs/adr/0003-supervisor-takes-commands.md.
 */
export interface ISupervisorService {
  /**
   * Commands run one at a time, in order. Rejects once the app is quitting.
   * A start refused because the app is quitting never forgets a screen.
   * When a backend dies by itself, its screens are forgotten and `wallpaper.stopped` is announced.
   */
  dispatch<K extends SupervisorCommand['kind']>(
    command: Extract<SupervisorCommand, { kind: K }>,
  ): Promise<SupervisorResults[K]>

  /**
   * What each screen shows right now. Answers at once. The screens saved by the
   * last run are read before the first command, so it is empty until then.
   */
  screens(): ReadonlyMap<string, ScreenState>

  /** Synchronous. Refuses new work, tells every renderer to stop, and keeps the saved screens for next launch. */
  shutdown(): void
}

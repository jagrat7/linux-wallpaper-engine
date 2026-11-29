import type { Effect } from 'effect'
import type { Rotation } from '../../../shared/contracts/playlist'
import type { RotationCommand, RotationResult } from './rotation.types'

/**
 * Runs each screen's playlist: saves the next switch, shows it through the
 * supervisor, waits until it is due, and picks up from the saved rows after a
 * restart. See docs/adr/0006-playlist-rotation-on-effect-fibers.md.
 */
export interface IRotationService {
  /**
   * Commands run one at a time. Each saves its row before it shows anything,
   * and a user's command always wins over a scheduled switch. A command runs to
   * the end even when its caller is interrupted. Never fails: a screen that
   * could not be changed is in `failed`.
   */
  dispatch(command: RotationCommand): Effect.Effect<RotationResult>

  /** Every rotating screen, from memory. Empty until the launch `restore`. */
  rotations(): ReadonlyMap<string, Rotation>
}

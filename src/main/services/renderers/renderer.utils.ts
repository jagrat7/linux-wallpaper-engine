import type { ChildProcess } from 'node:child_process'
import { hostExecFileAsync } from '../../utils/host'

// ── Process helpers shared by every process-based renderer ─────────────────

/**
 * Freeze or resume a backend. Signals the handle when there is one; otherwise
 * (a restored screen) signals the backend by `pattern`. Never falls back to the
 * bare executable name, which would hit every backend on the machine.
 */
export const signalBackend = async (
  signal: 'SIGSTOP' | 'SIGCONT',
  proc: ChildProcess | undefined,
  pattern: string | null,
): Promise<boolean> => {
  if (proc) {
    try {
      return proc.kill(signal)
    } catch {
      return false
    }
  }
  if (!pattern) return false
  const flag = signal === 'SIGSTOP' ? '-STOP' : '-CONT'
  try {
    await hostExecFileAsync('pkill', [flag, '-f', pattern])
    return true
  } catch {
    return false
  }
}

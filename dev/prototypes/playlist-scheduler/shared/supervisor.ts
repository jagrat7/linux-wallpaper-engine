import { spawn } from 'node:child_process'
import { emit } from './io'
import { findRendererProcesses, isAlive, killAndWait, markerFor } from './procs'

/**
 * A stand-in for the supervisor of ADR 0003 over one fake renderer (ADR 0002).
 * The backend is a detached `sleep` renamed with a marker, so it outlives a killed
 * runner exactly as `linux-wallpaperengine` would. Commands run one at a time.
 */
export interface FakeSupervisor {
  /** Replace what `screen` shows. Stops the old session first, then starts the new one. */
  show(screen: string, wallpaperId: string, options?: { paused?: boolean }): Promise<void>
  /** Kill anything an earlier run left on `screen`, found by its marker. Returns how many. */
  clear(screen: string): Promise<number>
  pause(screen: string): Promise<void>
  resume(screen: string): Promise<void>
  stop(screen: string): Promise<void>
}

export function makeFakeSupervisor(options: { run: string; applyMs: number }): FakeSupervisor {
  const sessions = new Map<string, number>()
  let queue: Promise<unknown> = Promise.resolve()
  const enqueue = <A>(job: () => Promise<A>): Promise<A> => {
    const next = queue.then(job, job)
    queue = next.catch(() => undefined)
    return next
  }

  const stopSession = async (screen: string) => {
    const pid = sessions.get(screen)
    if (pid === undefined) return
    sessions.delete(screen)
    await killAndWait(pid, 'SIGKILL')
    emit('renderer-stopped', { screen, pid })
  }

  return {
    show: (screen, wallpaperId, { paused = false } = {}) =>
      enqueue(async () => {
        await stopSession(screen)
        const child = spawn(
          'bash',
          ['-c', 'exec -a "$0" sleep 3600', markerFor(options.run, screen, wallpaperId)],
          { detached: true, stdio: 'ignore' },
        )
        child.unref()
        const pid = child.pid!
        sessions.set(screen, pid)
        emit('renderer-spawned', { screen, wallpaperId, pid })
        // Stands in for the early-exit check a real renderer makes before reporting success.
        await new Promise((r) => setTimeout(r, options.applyMs))
        if (!isAlive(pid)) throw new Error(`renderer for ${screen} exited early`)
        if (paused) process.kill(pid, 'SIGSTOP')
        emit('renderer-ready', { screen, wallpaperId, pid, paused })
      }),
    clear: (screen) =>
      enqueue(async () => {
        const leftovers = findRendererProcesses(options.run).filter((p) => p.screen === screen)
        for (const leftover of leftovers) await killAndWait(leftover.pid)
        sessions.delete(screen)
        emit('renderer-cleared', { screen, killed: leftovers.map((p) => p.pid) })
        return leftovers.length
      }),
    pause: (screen) =>
      enqueue(async () => {
        const pid = sessions.get(screen)
        if (pid !== undefined) process.kill(pid, 'SIGSTOP')
      }),
    resume: (screen) =>
      enqueue(async () => {
        const pid = sessions.get(screen)
        if (pid !== undefined) process.kill(pid, 'SIGCONT')
      }),
    stop: (screen) => enqueue(() => stopSession(screen)),
  }
}

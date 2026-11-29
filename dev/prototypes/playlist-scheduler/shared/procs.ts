import * as fs from 'node:fs'

/**
 * Fake renderer processes are `sleep` with argv[0] replaced by this marker, so
 * they can be found and counted from /proc after the runner that started them is killed.
 */
export const markerFor = (run: string, screen: string, wallpaperId: string) =>
  `fake-renderer run=${run} screen=${screen} item=${wallpaperId}`

export interface RendererProcess {
  pid: number
  run: string
  screen: string
  item: string
  /** The kernel state letter from /proc/<pid>/stat: S sleeping, T stopped, Z zombie. */
  state: string
}

const MARKER = /^fake-renderer run=(\S+) screen=(\S+) item=(\S+)$/

/** Every live fake renderer process, optionally only those of one run. Zombies are left out. */
export function findRendererProcesses(run?: string): RendererProcess[] {
  const found: RendererProcess[] = []
  for (const entry of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(entry)) continue
    let argv0: string
    let state: string
    try {
      argv0 = fs.readFileSync(`/proc/${entry}/cmdline`, 'utf8').split('\0')[0] ?? ''
      const stat = fs.readFileSync(`/proc/${entry}/stat`, 'utf8')
      state = stat.slice(stat.lastIndexOf(')') + 2, stat.lastIndexOf(')') + 3)
    } catch {
      continue
    }
    const match = MARKER.exec(argv0)
    if (!match || state === 'Z') continue
    if (run !== undefined && match[1] !== run) continue
    found.push({ pid: Number(entry), run: match[1]!, screen: match[2]!, item: match[3]!, state })
  }
  return found
}

export const isAlive = (pid: number) => {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8')
    return stat.slice(stat.lastIndexOf(')') + 2, stat.lastIndexOf(')') + 3) !== 'Z'
  } catch {
    return false
  }
}

export async function killAndWait(pid: number, signal: NodeJS.Signals = 'SIGKILL') {
  try {
    process.kill(pid, signal)
  } catch {
    return
  }
  for (let i = 0; i < 100 && isAlive(pid); i++) await new Promise((r) => setTimeout(r, 10))
}

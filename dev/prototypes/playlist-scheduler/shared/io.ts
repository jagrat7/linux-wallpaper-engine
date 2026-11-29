import * as readline from 'node:readline'

/** What the harness sends a runner on stdin, one JSON object per line. */
export type Command =
  | { cmd: 'start'; screen: string; playlistId: string }
  | { cmd: 'next' | 'previous' | 'pause' | 'resume' | 'stop'; screen: string }

/** One line of runner output. The harness reads these to drive and judge a case. */
export function emit(ev: string, data: Record<string, unknown> = {}) {
  process.stdout.write(`${JSON.stringify({ t: Date.now(), ev, ...data })}\n`)
}

export function onCommand(handle: (command: Command) => void) {
  const lines = readline.createInterface({ input: process.stdin })
  lines.on('line', (line) => {
    if (line.trim() === '') return
    handle(JSON.parse(line) as Command)
  })
}

export interface RunnerArgs {
  db: string
  run: string
  applyMs: number
}

export function parseArgs(argv = process.argv.slice(2)): RunnerArgs {
  const get = (name: string) => {
    const index = argv.indexOf(`--${name}`)
    if (index === -1) throw new Error(`missing --${name}`)
    return argv[index + 1]!
  }
  return { db: get('db'), run: get('run'), applyMs: Number(get('apply-ms')) }
}

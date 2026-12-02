import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import * as fs from 'node:fs'
import * as net from 'node:net'
import * as path from 'node:path'
import { blockNetwork, type NetworkBlock } from '../../test/helpers/network.ts'
import { createChildTestEnv } from '../../test/helpers/test-env.ts'
import { SAMPLE_WALLPAPERS } from '../../test/helpers/steam-library.ts'

// The UI checks of docs/testing.md: Bombadil explores the packaged app's window on a
// throwaway machine, with every request off the machine refused by a local proxy
// (test/helpers/network.ts). Run `bun run package` first, and give it an X display.
//
//   BOMBADIL_TIME_LIMIT      how long to explore (default 90s)
//   BOMBADIL_OUTPUT          where trace.bin, bombadil.log and app.log go (default bombadil-output)
//   LWE_BOMBADIL_EXECUTABLE  the app to test (default release/linux-unpacked/linux-wallpaper-engine)
//   LWE_BOMBADIL_PORT        the app's remote debugging port (default a free one)
//   LWE_BOMBADIL_NO_SANDBOX  1 starts the app with --no-sandbox

const root = path.resolve(import.meta.dirname, '../..')
const timeLimit = process.env.BOMBADIL_TIME_LIMIT ?? '90s'
const outDir = path.resolve(root, process.env.BOMBADIL_OUTPUT ?? 'bombadil-output')
const executable = path.resolve(
  root,
  process.env.LWE_BOMBADIL_EXECUTABLE ?? 'release/linux-unpacked/linux-wallpaper-engine',
)
const spec = path.join(root, 'bombadil/ui.bombadil.ts')
const bombadilBin = path.join(
  root,
  `node_modules/@antithesishq/bombadil/binaries/bombadil-${process.platform}-${process.arch}`,
)
const tracePath = path.join(outDir, 'trace.bin')

const log = (message: string) => console.log(`bombadil: ${message}`)

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const server = net.createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      server.close(() =>
        typeof address === 'object' && address
          ? resolve(address.port)
          : reject(new Error('no free port')),
      )
    })
  })

// Ubuntu 24.04 turns unprivileged user namespaces off through AppArmor, and
// Chromium's sandbox needs them unless chrome-sandbox is setuid root
const userNamespacesRestricted = () => {
  try {
    const restricted = '/proc/sys/kernel/apparmor_restrict_unprivileged_userns'
    return fs.readFileSync(restricted, 'utf8').trim() === '1'
  } catch {
    return false
  }
}

const isRunning = (child: ChildProcess) => child.exitCode === null && child.signalCode === null

interface DebugTarget {
  type: string
  url: string
}

/** The app window's `file://…/index.html`, once its debugging port lists it. */
const pageOrigin = async (port: number, app: ChildProcess): Promise<string> => {
  const deadline = Date.now() + 60_000
  while (Date.now() < deadline) {
    if (!isRunning(app)) {
      throw new Error(`the app exited (${app.exitCode ?? app.signalCode}) before its window loaded`)
    }
    const targets: DebugTarget[] = await fetch(`http://127.0.0.1:${port}/json/list`)
      .then((response) => response.json())
      .catch(() => [])
    const page = targets
      .filter((target) => target.type === 'page')
      .map((target) => target.url.split('#')[0] ?? '')
      .find((url) => url.endsWith('index.html'))
    if (page) return page
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  throw new Error(`no index.html page on port ${port} after 60s`)
}

interface TraceState {
  index: number
  metadata: { action: unknown; state: { url: string } }
}

const printLastStates = () => {
  const trace = spawnSync(bombadilBin, ['trace', tracePath, '--json'], {
    encoding: 'utf8',
    maxBuffer: 1024 ** 3,
  })
  const states = trace.stdout
    .split('\n')
    .filter(Boolean)
    .map((line): TraceState => JSON.parse(line))
  log(`${states.length} states in ${path.relative(root, tracePath)}; the last ones:`)
  for (const { index, metadata } of states.slice(-5)) {
    const page = metadata.state.url.split('#')[1] ?? '/'
    console.log(`  ${index} ${page} after ${JSON.stringify(metadata.action).slice(0, 160)}`)
  }
}

if (!fs.existsSync(executable)) {
  console.error(`bombadil: no app at ${executable}; run \`bun run package\` first`)
  process.exit(1)
}
fs.mkdirSync(outDir, { recursive: true })

const env = createChildTestEnv({ wallpapers: SAMPLE_WALLPAPERS })
env.steam.writeConfig({
  steamuser: {
    general: {
      playlists: [
        {
          name: 'Evening rotation',
          items: SAMPLE_WALLPAPERS.map((wallpaper) => env.steam.folderOf(wallpaper)),
          settings: { delay: 5, mode: 'timer', order: 'sequential' },
        },
      ],
    },
  },
})

const children: ChildProcess[] = []
let network: NetworkBlock | undefined
let cleanedUp = false
/** Kills the app and Bombadil by process group, then every process carrying the run's marker, and deletes the machine. */
const cleanUp = () => {
  if (cleanedUp) return
  cleanedUp = true
  for (const child of children) {
    if (!isRunning(child) || child.pid === undefined) continue
    try {
      process.kill(-child.pid, 'SIGKILL')
    } catch {
      // Exited between the check and the kill
    }
  }
  env.dispose()
  void network?.close()
}
process.on('exit', cleanUp)
const SIGNAL_EXIT_CODES = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129 } as const
for (const [signal, exitCode] of Object.entries(SIGNAL_EXIT_CODES)) {
  process.on(signal, () => {
    log(`stopped by ${signal}`)
    cleanUp()
    process.exit(exitCode)
  })
}

const run = async (): Promise<number> => {
  const port = Number(process.env.LWE_BOMBADIL_PORT ?? (await freePort()))
  const noSandbox = process.env.LWE_BOMBADIL_NO_SANDBOX === '1' || userNamespacesRestricted()
  network = await blockNetwork()
  const appLog = fs.openSync(path.join(outDir, 'app.log'), 'w')
  const app = spawn(
    executable,
    [
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${path.join(env.root, 'user-data')}`,
      '--lang=en-US',
      '--ozone-platform=x11',
      ...(noSandbox ? ['--no-sandbox'] : []),
    ],
    {
      detached: true,
      stdio: ['ignore', appLog, appLog],
      env: {
        ...env.vars,
        ...network.vars,
        BROWSER: 'true',
        LANG: 'en_US.UTF-8',
        ...(process.env.DISPLAY && { DISPLAY: process.env.DISPLAY }),
        ...(process.env.XAUTHORITY && { XAUTHORITY: process.env.XAUTHORITY }),
      },
    },
  )
  children.push(app)
  log(`app started on debugging port ${port}${noSandbox ? ' with --no-sandbox' : ''}`)

  const origin = await pageOrigin(port, app)
  log(`exploring ${origin} for ${timeLimit}`)

  const bombadilLog = fs.createWriteStream(path.join(outDir, 'bombadil.log'))
  const bombadil = spawn(
    bombadilBin,
    [
      'browser',
      'test-external',
      '--remote-debugger',
      `http://127.0.0.1:${port}`,
      '--time-limit',
      timeLimit,
      '--exit-on-violation',
      // The default grants `local-network`, which Electron 39's Chromium rejects
      '--chrome-grant-permissions',
      '',
      '--output-path',
      tracePath,
      '--output-path-overwrite',
      origin,
      spec,
    ],
    { detached: true, stdio: ['ignore', 'pipe', 'pipe'] },
  )
  children.push(bombadil)
  for (const stream of [bombadil.stdout, bombadil.stderr]) {
    stream.on('data', (chunk: Buffer) => {
      process.stdout.write(chunk)
      bombadilLog.write(chunk)
    })
  }
  const code = await new Promise<number>((resolve) =>
    bombadil.on('close', (exitCode) => resolve(exitCode ?? 1)),
  )
  bombadilLog.end()

  if (fs.existsSync(tracePath)) printLastStates()
  const refused = [...new Set(network.attempts())]
  log(
    refused.length === 0
      ? 'the app asked for nothing off the machine'
      : `refused the app's requests to ${refused.join(', ')}`,
  )
  if (code === 0) log('no property was violated')
  else if (code === 2) log('a property was violated; the output above names it')
  else log(`Bombadil failed with exit code ${code}; see bombadil.log and app.log`)
  if (code !== 0)
    log(`replay it with: bunx bombadil browser inspect ${path.relative(root, tracePath)}`)
  return code
}

const exitCode = await run().catch((error: unknown) => {
  console.error(`bombadil: ${error instanceof Error ? error.message : String(error)}`)
  return 1
})
cleanUp()
process.exit(exitCode)

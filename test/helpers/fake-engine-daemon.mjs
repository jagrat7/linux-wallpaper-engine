// The fake `linux-wallpaperengine --daemon`: speaks the real one's socket protocol
// (docs/control-socket.md in jagrat7/lovely) and keeps what each screen shows in
// `daemon.<pid>.json` in the log folder, with every command it got. A wallpaper folder holding
// `backend-exits` cannot load, and one holding `backend-crashes` kills the daemon.
import * as fs from 'node:fs'
import { createServer } from 'node:net'
import * as path from 'node:path'
import { createInterface } from 'node:readline'

const [logDir, ...argv] = process.argv.slice(2)
const socketPath = argv[argv.indexOf('--socket') + 1]
const state = { argv, commands: [], screens: {}, global: {} }
const file = path.join(logDir, `daemon.${process.pid}.json`)
const looked = new WeakSet()
const save = () => {
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(state))
  fs.renameSync(`${file}.tmp`, file)
}
save()

const has = (folder, name) => fs.existsSync(path.join(folder, name))
const LIVE = {
  'set-volume': ({ volume }) => ({ volume }),
  'set-mouse': ({ enabled }) => ({ mouse: enabled }),
  'set-audio': ({ enabled }) => ({ audio_processing: enabled }),
  'set-parallax': ({ enabled }) => ({ parallax: enabled }),
  pause: () => ({ paused: true }),
  resume: () => ({ paused: false }),
}

const run = ({ cmd, args = {} }) => {
  const { screens = Object.keys(state.screens), ...rest } = args
  if (cmd === 'show') {
    if (has(rest.path, 'backend-stderr.txt')) {
      process.stderr.write(fs.readFileSync(path.join(rest.path, 'backend-stderr.txt')))
    }
    if (has(rest.path, 'backend-crashes')) process.exit(1)
    if (has(rest.path, 'backend-exits')) return 'show failed: cannot load scene'
    const { transition: _, ...shown } = rest
    // A paused screen stays paused
    for (const screen of screens) {
      state.screens[screen] = { ...shown, paused: state.screens[screen]?.paused ?? false }
    }
    return undefined
  }
  if (cmd.startsWith('set-') && !(cmd in LIVE)) {
    Object.assign(state.global, { [cmd]: rest })
    return undefined
  }
  const unknown = screens.find((screen) => !(screen in state.screens))
  if (unknown !== undefined) return `unknown screen: ${unknown}`
  for (const screen of screens) {
    if (cmd === 'clear') delete state.screens[screen]
    else Object.assign(state.screens[screen], LIVE[cmd](rest))
  }
  return undefined
}

createServer((socket) => {
  socket.on('error', () => undefined)
  createInterface({ input: socket }).on('line', (line) => {
    const command = JSON.parse(line)
    state.commands.push(command)
    if (command.cmd === 'show') {
      socket.write(`${JSON.stringify({ id: command.id, ok: true, status: 'accepted' })}\n`)
    }
    if (command.cmd === 'status') {
      // A screen has its picture a moment after its first show: at the second look
      const screens = Object.fromEntries(
        Object.entries(state.screens).map(([screen, shown]) => {
          const covered = looked.has(shown)
          looked.add(shown)
          return [screen, { connected: true, covered }]
        }),
      )
      save()
      socket.write(
        `${JSON.stringify({ id: command.id, ok: true, status: 'done', result: { screens } })}\n`,
      )
      return
    }
    const error = run(command)
    save()
    const answer = error === undefined ? { ok: true, status: 'done' } : { ok: false, error }
    socket.write(`${JSON.stringify({ id: command.id, ...answer })}\n`)
  })
}).listen(socketPath)

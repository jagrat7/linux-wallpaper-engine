import * as fs from 'node:fs'
import * as path from 'node:path'
import type { TestEnv } from './test-env'

// The two programs a video needs, as scripts that move real bytes: the renderer draws one flat
// frame after another, each byte the frame's number, and ffmpeg writes what it is sent to its file.

/** What `ffmpeg -encoders` prints, cut down to the start of its list and `names`. */
export const encoderList = (names: readonly string[]): string =>
  [
    'Encoders:',
    ' V..... = Video',
    ' A..... = Audio',
    ' ------',
    ...names.map((name) => ` V....D ${name}   ${name} (codec ${name})`),
    ' A....D aac                  AAC (Advanced Audio Coding)',
    '',
  ].join('\n')

const node = (env: TestEnv, name: string, body: string) =>
  fs.writeFileSync(path.join(env.bin.binDir, name), `#!${process.execPath}\n${body}`, {
    mode: 0o755,
  })

/** Puts an ffmpeg on the machine that has `encoders`. With `fails` it says that and stops at once. */
export const writeFakeFfmpeg = (
  env: TestEnv,
  encoders: readonly string[] = ['libx264', 'gif', 'png'],
  fails?: string,
): void =>
  node(
    env,
    'ffmpeg',
    `const fs = require('node:fs')
const args = process.argv.slice(2)
if (args.includes('-encoders')) process.stdout.write(${JSON.stringify(encoderList(encoders))})
else if (${JSON.stringify(fails ?? '')}) {
  process.stderr.write(${JSON.stringify(fails ?? '')})
  process.exitCode = 1
} else process.stdin.pipe(fs.createWriteStream(args.at(-1)))
`,
  )

/**
 * Puts a renderer on the machine that streams frames without end, or `frames` of them. It keeps
 * the exact clock only when `LWE_FIXEDSTEP` asks for it, and says so, as the real one does. An
 * `oldClock` one does not know it.
 */
export const writeFakeFrames = (
  env: TestEnv,
  { frames = Infinity, oldClock = false, help = '' } = {},
): void =>
  node(
    env,
    'linux-wallpaperengine',
    `const fs = require('node:fs')
const args = process.argv.slice(2)
if (args[0] === '--help') { process.stdout.write(${JSON.stringify(help)}); process.exit() }
const [width, height] = args[args.indexOf('--window') + 1].slice(4).split('x').map(Number)
if (process.env.LWE_FIXEDSTEP && !${oldClock}) {
  fs.writeSync(1, 'Advancing the clock by ' + process.env.LWE_FIXEDSTEP + 's per frame\\n')
}
const out = new (require('node:net').Socket)({ fd: 3 })
out.on('error', () => process.exit())
let number = 0
const draw = () => {
  if (number === ${frames === Infinity ? 'Infinity' : frames}) return out.end(() => process.exit())
  const frame = Buffer.alloc(16 + width * height * 4, number)
  frame.write('LWEF')
  frame.writeUInt32LE(width, 4)
  frame.writeUInt32LE(height, 8)
  frame.writeUInt32LE(number++, 12)
  out.write(frame, () => setImmediate(draw))
}
draw()
`,
  )

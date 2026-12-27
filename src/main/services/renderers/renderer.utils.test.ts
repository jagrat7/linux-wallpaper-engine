import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import * as fs from 'node:fs'
import * as path from 'node:path'
import fc from 'fast-check'
import { Effect } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'
import { WALLPAPER_ENGINE_HOST_PROGRAM } from '@wallpaperx/contracts/provider'
import { HOST_PROGRAM_NOT_INSTALLED_ERROR_MESSAGE } from '@wallpaperx/contracts/wallpaper'
import { params, timeout } from '#test/helpers/arbitraries'
import { RUN_MARKER_VAR, processAlive, waitFor } from '#test/helpers/fake-commands'
import { createTestEnv } from '#test/helpers/test-env'

// The checks every process-based renderer shares (JAG-269): the failed start for a
// host program it must not run, and the other programs drawing the desktop background, read
// from `ps`, a stub here, among decoys this run starts. The module is loaded once the
// test machine exists, as the services it imports read HOME when they load.

const env = createTestEnv()
const SCREEN = env.screen('DP-1')
// The app's own awww daemon runs in a namespace named after its awww cache folder (ADR 0013),
// so a daemon of another copy of the app, or of another test run, is someone else's
const APP_AWWW_NAMESPACE = `wallpaperx-${createHash('sha256')
  .update(path.join(process.env.XDG_CACHE_HOME ?? '', 'linux-wallpaper-engine'))
  .digest('hex')
  .slice(0, 8)}`
const loadUtils = () => import('./renderer.utils')
let tools: Awaited<ReturnType<typeof loadUtils>>
type WallpaperTool = Effect.Success<ReturnType<typeof tools.runningWallpaperTools>>[number]
/** The background programs running now, as `runningWallpaperTools` reads them. */
const running = (self?: number) => Effect.runPromise(tools.runningWallpaperTools(self))

beforeAll(async () => {
  tools = await loadUtils()
})
afterAll(() => env.dispose())

/** Why a start of linux-wallpaperengine in `state` is refused, if it is. */
const refusal = (state: Parameters<typeof tools.hostProgramRefusal>[1]) => {
  const refused = tools.hostProgramRefusal(WALLPAPER_ENGINE_HOST_PROGRAM, state)
  return refused && { reason: refused.reason, message: refused.message }
}

describe('hostProgramRefusal', () => {
  it('refuses a missing host program and a version the app cannot drive, and lets a broken one run', () => {
    const unusable = `This version of linux-wallpaperengine cannot be used: \`linux-wallpaperengine\` has no --playlist. linux-wallpaperengine ${WALLPAPER_ENGINE_HOST_PROGRAM.requires?.since} or later from jagrat7/wallpaperengine is needed.`
    expect(refusal(undefined)).toEqual({
      reason: 'missing-host-program',
      message: HOST_PROGRAM_NOT_INSTALLED_ERROR_MESSAGE,
    })
    expect(refusal({ installed: false })).toMatchObject({ reason: 'missing-host-program' })
    expect(refusal({ installed: true, unusable })).toEqual({
      reason: 'unusable-host-program',
      message: unusable,
    })
    // A broken program still runs, so the start reports what it says
    expect(refusal({ installed: true, broken: 'it crashed' })).toBeUndefined()
    expect(refusal({ installed: true })).toBeUndefined()
  })
})

// ── Other programs drawing the background ──────────────────────────────────

/** A command line `ps` could list, and the tool the app should call it, if any. */
interface Listed {
  args: string
  tool?: Omit<WallpaperTool, 'pid'>
}
const tool = (
  command: WallpaperTool['command'],
  label: string = command,
  owner?: 'omarchy',
): Omit<WallpaperTool, 'pid'> => ({ command, label, ...(owner && { owner }) })
const COMMANDS: readonly Listed[] = [
  { args: 'swaybg -o DP-1 -i /home/u/Pictures/sea.png -m fill', tool: tool('swaybg') },
  { args: '/usr/bin/swaybg -i /home/u/a b.png', tool: tool('swaybg') },
  {
    args: 'swaybg -i /home/u/.config/omarchy/current/background -m fill',
    tool: tool('swaybg', "Omarchy's swaybg", 'omarchy'),
  },
  {
    args: 'swaybg -i /home/u/.local/state/omarchy/current/background',
    tool: tool('swaybg', "Omarchy's swaybg", 'omarchy'),
  },
  { args: 'hyprpaper', tool: tool('hyprpaper') },
  { args: '/usr/bin/swww-daemon --format xrgb', tool: tool('swww-daemon') },
  { args: 'awww-daemon', tool: tool('awww-daemon') },
  { args: 'awww-daemon --namespace wallpaperx --no-cache', tool: tool('awww-daemon') },
  { args: `awww-daemon -n ${APP_AWWW_NAMESPACE}x`, tool: tool('awww-daemon') },
  { args: `awww-daemon --namespace=other-${APP_AWWW_NAMESPACE}`, tool: tool('awww-daemon') },
  // The app's own awww daemon, even one a crashed run left outside the app
  { args: `awww-daemon --namespace ${APP_AWWW_NAMESPACE} --no-cache` },
  { args: `/usr/bin/awww-daemon -n ${APP_AWWW_NAMESPACE}` },
  { args: 'mpvpaper -o no-audio DP-1 /home/u/loop.mp4', tool: tool('mpvpaper') },
  {
    args: 'quickshell -n -p /usr/share/omarchy/shell',
    tool: tool('omarchy-shell', "Omarchy's background", 'omarchy'),
  },
  {
    args: '/usr/bin/qs --path=/usr/share/omarchy/shell/',
    tool: tool('omarchy-shell', "Omarchy's background", 'omarchy'),
  },
  // Lookalikes, which draw nothing
  { args: 'swaybg-helper --watch' },
  { args: 'vim /home/u/.config/swaybg.conf' },
  { args: 'sh -c swww-daemon' },
  { args: 'mpvpaperx' },
  { args: 'quickshell -p /home/u/.config/quickshell' },
  { args: 'swaybg -i /home/u/omarchy/current/background-old.png', tool: tool('swaybg') },
  { args: '/usr/lib/electron/electron /opt/wallpaperx/app.asar' },
]

/** A process table: each process runs under one listed before it, or under init. */
const processTable = fc
  .array(
    fc.record({
      listed: fc.constantFrom(...COMMANDS),
      parent: fc.nat(),
      pad: fc.nat(4),
    }),
    { minLength: 1, maxLength: 14 },
  )
  .chain((rows) =>
    fc.record({
      rows: fc.constant(
        rows.map((row, index) => ({
          ...row,
          pid: 1000 + index * 7,
          // An earlier process, or init
          ppid: index === 0 || row.parent % 3 === 0 ? 1 : 1000 + (row.parent % index) * 7,
        })),
      ),
      self: fc.nat(rows.length - 1).map((index) => 1000 + index * 7),
      noise: fc.subarray(['', '   ', 'garbage line', 'PID PPID COMMAND']),
    }),
  )

// Whether `pid` is `self` or runs under it, walking the parents
const under = (pid: number, self: number, parentOf: Map<number, number>) => {
  for (let at: number | undefined = pid; at !== undefined && at > 1; at = parentOf.get(at)) {
    if (at === self) return true
  }
  return false
}

const PS_ARGS = ['-e', '-ww', '-o', 'pid=,ppid=,args=']
const byPid = (found: readonly WallpaperTool[]) => found.toSorted((a, b) => a.pid - b.pid)
const listedNames = (labels: readonly string[]) =>
  labels.length === 1 ? labels[0] : `${labels.slice(0, -1).join(', ')} and ${labels.at(-1)}`

describe('the wallpaper tools that are already running', () => {
  it(
    'are the background programs ps lists that the app did not start, Omarchy’s named as such',
    async () => {
      await fc.assert(
        fc.asyncProperty(processTable, async ({ rows, self, noise }) => {
          const lines = rows.map(
            ({ pid, ppid, pad, listed }) =>
              `${' '.repeat(pad)}${pid} ${' '.repeat(pad)}${ppid} ${listed.args}`,
          )
          env.stub('ps', [
            { args: PS_ARGS.join(' '), stdout: `${[...noise, ...lines].join('\n')}\n` },
          ])
          fs.rmSync(path.join(env.bin.logDir, 'ps.calls'), { force: true })

          const found = await running(self)

          const parentOf = new Map(rows.map(({ pid, ppid }) => [pid, ppid]))
          const expected = rows.flatMap(({ pid, listed }) =>
            listed.tool && !under(pid, self, parentOf) ? [{ pid, ...listed.tool }] : [],
          )
          expect(found).toEqual(expected)
          expect(env.calls('ps')).toEqual([PS_ARGS])

          const warning = tools.wallpaperToolsWarning(found)
          const labels = [...new Set(expected.map(({ label }) => label))]
          if (labels.length === 0) {
            expect(warning).toBeUndefined()
          } else {
            const one = labels.length === 1
            expect(warning).toBe(
              `${listedNames(labels)} ${one ? 'is' : 'are'} also drawing the desktop background, so ${one ? 'it' : 'they'} may cover the app's wallpaper or show through it. The app leaves ${one ? 'it' : 'them'} running.`,
            )
          }
        }),
        params(100),
      )
    },
    timeout(20_000),
  )

  it('is empty when ps cannot be run', async () => {
    fs.rmSync(path.join(env.bin.binDir, 'ps'), { force: true })
    expect(await running()).toEqual([])
    env.stub('ps', [{ args: PS_ARGS.join(' '), exitCode: 1 }])
    expect(await running()).toEqual([])
  })

  it('finds the decoys this run starts, skips what runs under the app, and stops none of them', async () => {
    // ps of this run's processes only, read from /proc with bash, so the user's own
    // background programs never show up here
    env.stub('ps', [
      {
        args: PS_ARGS.join(' '),
        script: [
          'for dir in /proc/[0-9]*; do',
          '  mapfile -d "" vars < "$dir/environ" 2>/dev/null || continue',
          `  [[ " \${vars[*]} " == *" ${RUN_MARKER_VAR}=$${RUN_MARKER_VAR} "* ]] || continue`,
          '  mapfile -d "" argv < "$dir/cmdline" 2>/dev/null || continue',
          '  read -r stat < "$dir/stat" 2>/dev/null || continue',
          '  rest=${stat##*) }; read -r _ ppid _ <<< "$rest"',
          '  printf "%s %s %s\\n" "${dir#/proc/}" "$ppid" "${argv[*]}"',
          'done',
        ].join('\n'),
      },
    ])
    const decoys = {
      swaybg: env.spawn(`swaybg -o ${SCREEN} -i ${env.home}/Pictures/sea.png -m fill`),
      omarchySwaybg: env.spawn(`swaybg -i ${env.home}/.config/omarchy/current/background -m fill`),
      hyprpaper: env.spawn('hyprpaper'),
      swww: env.spawn('swww-daemon --format xrgb'),
      omarchyShell: env.spawn('quickshell -n -p /usr/share/omarchy/shell'),
      editor: env.spawn('vim swaybg.conf'),
      // Another copy of the app's awww daemon, and this copy's own left by a crashed run
      otherAwww: env.spawn('awww-daemon --namespace wallpaperx --no-cache'),
      leftoverAwww: env.spawn(`awww-daemon --namespace ${APP_AWWW_NAMESPACE} --no-cache`),
    }
    // The app, with a swaybg of its own under it
    const appProcess = spawn(
      'bash',
      [
        '-c',
        `export ${RUN_MARKER_VAR}=${env.runId}; (exec -a 'swaybg -o ${SCREEN} -i /tmp/own.png' sleep 600) & exec -a 'wallpaperx-app' sleep 600`,
      ],
      { detached: true, stdio: 'ignore' },
    )
    appProcess.unref()
    const self = appProcess.pid ?? 0

    const expected = byPid([
      { pid: decoys.swaybg, ...tool('swaybg') },
      { pid: decoys.omarchySwaybg, ...tool('swaybg', "Omarchy's swaybg", 'omarchy') },
      { pid: decoys.hyprpaper, ...tool('hyprpaper') },
      { pid: decoys.swww, ...tool('swww-daemon') },
      { pid: decoys.otherAwww, ...tool('awww-daemon') },
      { pid: decoys.omarchyShell, ...tool('omarchy-shell', "Omarchy's background", 'omarchy') },
    ])

    // Waits until every process has started under its name, and the app's own swaybg with it
    const everyone = await waitFor(
      async () => byPid(await running(-1)),
      (found) => found.length === expected.length + 1,
    )
    expect(everyone.filter(({ pid }) => !expected.some((one) => one.pid === pid))).toEqual([
      expect.objectContaining({ command: 'swaybg', label: 'swaybg' }),
    ])
    expect(byPid(await running(self))).toEqual(expected)
    expect(tools.wallpaperToolsWarning(expected)).toBe(
      "swaybg, Omarchy's swaybg, hyprpaper, swww-daemon, Omarchy's background and awww-daemon are also drawing the desktop background, so they may cover the app's wallpaper or show through it. The app leaves them running.",
    )
    // The app only reads the process list
    for (const pid of [...Object.values(decoys), self]) expect(processAlive(pid)).toBe(true)
  })
})

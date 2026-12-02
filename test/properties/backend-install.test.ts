import * as fs from 'node:fs'
import * as path from 'node:path'
import fc from 'fast-check'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import {
  WALLPAPER_ENGINE_BACKEND,
  type BackendInstall,
  type BackendState,
  type InstallRoute,
  type ProviderSnapshot,
} from '@wallpaperx/contracts/provider'
import {
  providerProblem,
  providerSetup,
  providerState,
} from '@wallpaperx/contracts/utils/provider-state'
import { BackendService } from '../../src/main/services/backends/backend'
import { resolveHostCommand } from '../../src/main/utils/host'
import { bootApp } from '../helpers/app'
import { params, timeout } from '../helpers/arbitraries'
import { processAlive, waitFor } from '../helpers/fake-commands'
import { SAMPLE_WALLPAPERS } from '../helpers/steam-library'
import { createTestEnv } from '../helpers/test-env'

// Installing a provider's backend (JAG-239) through the backend service, on a machine
// whose PATH holds only fakes: pacman, paru, yay, nix and pkexec are guarded stubs that
// fail until a test answers them, so nothing is ever installed and no password is asked.
// The distribution is a generated os-release file. No linux-wallpaperengine is on PATH
// until a fake installer writes one.

const env = createTestEnv({ noBackend: true, wallpapers: SAMPLE_WALLPAPERS })
afterAll(() => env.dispose())

const BIN = env.bin.binDir
const BACKEND = path.join(BIN, 'linux-wallpaperengine')
const OS_RELEASE = path.join(env.root, 'os-release')
const PACKAGE = 'linux-wallpaperengine-git'
const TOOLS = ['pacman', 'paru', 'yay', 'nix', 'pkexec'] as const
type Tool = (typeof TOOLS)[number]

// chmod is not on the sealed PATH, so a fake installer calls it by its full path
const CHMOD = ['/usr/bin/chmod', '/bin/chmod'].find((file) => fs.existsSync(file)) ?? 'chmod'

const HEALTHY = 'echo "Usage: linux-wallpaperengine [options] <background>"; exit 0'
const LOADER_ERRORS = [
  'error while loading shared libraries: libavcodec.so.61: cannot open shared object file: No such file or directory',
  'symbol lookup error: /usr/bin/linux-wallpaperengine: undefined symbol: _ZN5boost6system',
  "/usr/lib/libc.so.6: version `GLIBC_2.42' not found (required by linux-wallpaperengine)",
]
const BROKEN = `echo "linux-wallpaperengine: ${LOADER_ERRORS[0]}" >&2; exit 127`

/** Bash that installs a backend running `body`, as a package manager would. */
const installs = (body: string) =>
  [
    `printf '%s\\n' '#!/usr/bin/env bash' ${quote(body)} > ${quote(BACKEND)}`,
    `${CHMOD} 755 ${quote(BACKEND)}`,
  ].join('\n')
const quote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`

const writeBackend = (body: string | null) => {
  fs.rmSync(BACKEND, { force: true })
  if (body !== null) fs.writeFileSync(BACKEND, `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 })
}

// The tools this machine has: each present one is a stub, each absent one is gone from PATH
const setTools = (present: Partial<Record<Tool, Parameters<typeof env.stub>[1]>>) => {
  for (const tool of TOOLS) {
    const answers = present[tool]
    if (answers) env.stub(tool, answers)
    else fs.rmSync(path.join(BIN, tool), { force: true })
  }
}

const setOs = (text: string) => fs.writeFileSync(OS_RELEASE, text)
const OMARCHY = 'NAME="Omarchy"\nPRETTY_NAME="Omarchy"\nID=omarchy\nID_LIKE=arch\n'

const service = (announce: () => void = () => {}) =>
  new BackendService({ osReleaseFile: OS_RELEASE, announce })
const stateOf = async (backends: BackendService): Promise<BackendState> => {
  const state = (await backends.query([WALLPAPER_ENGINE_BACKEND])).get('linux-wallpaperengine')
  if (!state) throw new Error('no state for linux-wallpaperengine')
  return state
}
// Waits until the install has ended, and answers where the backend stands then
const settled = (backends: BackendService) =>
  waitFor(
    () => stateOf(backends),
    (state) => state.install?.state !== 'running',
    { timeoutMs: timeout(5000) },
  )

const clearCalls = () => {
  for (const file of fs.readdirSync(env.bin.logDir)) {
    if (file.endsWith('.calls')) fs.rmSync(path.join(env.bin.logDir, file))
  }
}

beforeEach(() => {
  clearCalls()
  writeBackend(null)
  setOs(OMARCHY)
})

// ── Which route, per distribution ──────────────────────────────────────────

const DISTROS = [
  { id: 'arch', like: '', name: 'Arch Linux', arch: true },
  { id: 'omarchy', like: 'arch', name: 'Omarchy', arch: true },
  { id: 'cachyos', like: 'arch', name: 'CachyOS Linux', arch: true },
  { id: 'endeavouros', like: 'arch', name: 'EndeavourOS', arch: true },
  { id: 'manjaro', like: 'arch', name: 'Manjaro Linux', arch: true },
  { id: 'debian', like: '', name: 'Debian GNU/Linux 13 (trixie)', arch: false },
  { id: 'ubuntu', like: 'debian', name: 'Ubuntu 24.04.1 LTS', arch: false },
  { id: 'linuxmint', like: 'ubuntu debian', name: 'Linux Mint 22', arch: false },
  { id: 'fedora', like: '', name: 'Fedora Linux 42 (Workstation Edition)', arch: false },
  { id: 'opensuse-tumbleweed', like: 'opensuse suse', name: 'openSUSE Tumbleweed', arch: false },
  { id: 'nixos', like: '', name: 'NixOS 25.11 (Xantusia)', arch: false },
] as const

// os-release as distributions write it: values quoted or not, keys in any order, other keys between
const osRelease = fc
  .record({
    distro: fc.constantFrom(...DISTROS),
    quote: fc.constantFrom('', '"', "'"),
    upper: fc.boolean(),
    extra: fc.array(fc.constantFrom('VERSION_ID="1"', 'HOME_URL="https://x"', '# comment', ''), {
      maxLength: 3,
    }),
  })
  .map(({ distro, quote: mark, upper, extra }) => {
    const id = upper ? distro.id.toUpperCase() : distro.id
    const lines = [
      `NAME=${mark}${distro.name}${mark}`,
      `PRETTY_NAME=${mark}${distro.name}${mark}`,
      `ID=${mark}${id}${mark}`,
      ...(distro.like ? [`ID_LIKE=${mark}${distro.like}${mark}`] : []),
      ...extra,
    ]
    return { distro, text: `${lines.join('\n')}\n` }
  })

const machine = fc.record({
  os: osRelease,
  tools: fc.subarray([...TOOLS]),
  repoHasPackage: fc.boolean(),
})

// The rule, said again: NixOS takes Nix; Arch takes a repository package, then an AUR
// helper (paru first), both only with pkexec; anything else, or an Arch without them,
// takes Nix when it is there; otherwise there is no route
const expectedRoute = (
  distro: (typeof DISTROS)[number],
  tools: readonly Tool[],
  repoHasPackage: boolean,
): Pick<InstallRoute, 'method' | 'tool' | 'elevated'> | undefined => {
  const has = (tool: Tool) => tools.includes(tool)
  const nix = has('nix') ? ({ method: 'nix', tool: 'nix', elevated: false } as const) : undefined
  if (distro.id === 'nixos') return nix
  if (distro.arch && has('pacman') && has('pkexec')) {
    if (repoHasPackage) return { method: 'pacman', tool: 'pacman', elevated: true }
    const helper = (['paru', 'yay'] as const).find(has)
    if (helper) return { method: 'aur', tool: helper, elevated: true }
  }
  return nix
}

describe('the install route', () => {
  it(
    'is the one the rule gives for any distribution and set of tools, and looking runs no installer',
    async () => {
      await fc.assert(
        fc.asyncProperty(machine, async ({ os, tools, repoHasPackage }) => {
          clearCalls()
          setOs(os.text)
          setTools(
            Object.fromEntries(
              tools.map((tool) => [
                tool,
                tool === 'pacman'
                  ? [{ args: `-Si ${PACKAGE}`, exitCode: repoHasPackage ? 0 : 1 }]
                  : [],
              ]),
            ),
          )

          const state = await stateOf(service())
          const expected = expectedRoute(os.distro, tools, repoHasPackage)

          expect(state.installed).toBe(false)
          if (expected) {
            expect(state.route).toMatchObject(expected)
            expect(state.unsupported).toBeUndefined()
          } else {
            expect(state.route).toBeUndefined()
            expect(state.unsupported).toEqual(expect.any(String))
          }
          // Looking is read only: at most pacman's sync database is asked
          for (const tool of ['paru', 'yay', 'nix', 'pkexec'] as const) {
            expect(env.calls(tool)).toEqual([])
          }
          for (const call of env.calls('pacman')) expect(call).toEqual(['-Si', PACKAGE])
        }),
        params(40),
      )
    },
    timeout(30_000),
  )

  it('says why, naming the distribution, when it has no package there', async () => {
    setOs('PRETTY_NAME="Fedora Linux 42"\nID=fedora\n')
    setTools({ pkexec: [] })
    expect((await stateOf(service())).unsupported).toBe(
      'linux-wallpaperengine has no package for Fedora Linux 42. Build it from source, or install Nix and try again.',
    )
    setOs(OMARCHY)
    setTools({ pacman: [{ exitCode: 1 }], pkexec: [] })
    expect((await stateOf(service())).unsupported).toBe(
      'No AUR helper found. Install paru or yay, or install linux-wallpaperengine-git from the AUR yourself.',
    )
  })
})

// ── Installing through pkexec ──────────────────────────────────────────────

const PKEXEC_OUTCOMES = {
  granted: {
    answer: {
      stdout: 'resolving dependencies...\n(1/1) installing linux-wallpaperengine-git\n',
      script: installs(HEALTHY),
    },
    error: undefined,
  },
  dismissed: { answer: { exitCode: 126 }, error: 'The password prompt was dismissed.' },
  noAgent: {
    answer: {
      stderr: 'Error executing command as another user: No authentication agent found.\n',
      exitCode: 127,
    },
    error: 'No polkit authentication agent is running, so the password prompt could not open.',
  },
  refused: {
    answer: {
      stderr: 'Error executing command as another user: Not authorized\n',
      exitCode: 127,
    },
    error: 'Admin rights were not granted.',
  },
  conflict: {
    answer: {
      stdout: 'error: failed to commit transaction (conflicting files)\n',
      exitCode: 1,
    },
    error: 'pacman exited with code 1: error: failed to commit transaction (conflicting files)',
  },
} as const

const PKEXEC_OUTCOME_NAMES = ['granted', 'dismissed', 'noAgent', 'refused', 'conflict'] as const

describe('installing from a pacman repository', () => {
  it(
    'elevates with pkexec only, and ends installed or with why it failed; a failed install can be tried again',
    async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.array(fc.constantFrom(...PKEXEC_OUTCOME_NAMES), {
            minLength: 1,
            maxLength: 3,
          }),
          async (outcomes) => {
            clearCalls()
            writeBackend(null)
            const announce = vi.fn()
            const backends = service(announce)
            for (const name of outcomes) {
              const outcome = PKEXEC_OUTCOMES[name]
              setTools({
                pacman: [{ args: `-Si ${PACKAGE}`, exitCode: 0 }],
                yay: [],
                pkexec: [
                  { args: `pacman -S --noconfirm --color never ${PACKAGE}`, ...outcome.answer },
                ],
              })
              const installed = (await stateOf(backends)).installed
              const result = await backends.mutate({
                kind: 'install',
                backend: WALLPAPER_ENGINE_BACKEND,
              })
              if (installed) {
                expect(result).toEqual({
                  success: false,
                  error: 'linux-wallpaperengine is already installed.',
                })
                continue
              }
              expect(result).toEqual({ success: true })
              const state = await settled(backends)
              if (outcome.error) {
                expect(state.installed).toBe(false)
                expect(state.install).toMatchObject({ state: 'failed', error: outcome.error })
              } else {
                expect(state).toEqual({ installed: true })
              }
            }
            // pacman runs only through pkexec, and the AUR helper never runs
            for (const call of env.calls('pkexec')) {
              expect(call).toEqual(['pacman', '-S', '--noconfirm', '--color', 'never', PACKAGE])
            }
            expect(env.calls('yay')).toEqual([])
            expect(announce).toHaveBeenCalled()
          },
        ),
        params(8),
      )
    },
    timeout(30_000),
  )
})

// ── Building from the AUR, with progress ───────────────────────────────────

// What an AUR helper writes while it builds, ending on a CMake percent or a pacman count
const buildOutput = fc
  .record({
    percents: fc.uniqueArray(fc.integer({ min: 0, max: 100 }), { maxLength: 6 }),
    installCount: fc.option(
      fc.tuple(fc.integer({ min: 1, max: 4 }), fc.integer({ min: 4, max: 6 })),
    ),
    noise: fc.array(fc.constantFrom('warning: unused variable', '-- Configuring done'), {
      maxLength: 3,
    }),
  })
  .map(({ percents, installCount, noise }) => [
    ':: Resolving dependencies...',
    "Cloning into 'linux-wallpaperengine'...",
    '==> Making package: linux-wallpaperengine-git r600-1',
    ...percents
      .toSorted((a, b) => a - b)
      .map((p) => `[${String(p).padStart(3)}%] Building CXX object`),
    ...noise,
    ...(installCount
      ? ['loading packages...', `(${installCount[0]}/${installCount[1]}) installing ${PACKAGE}`]
      : []),
  ])

// The phase and progress the last line that names one gives
const expectedEnd = (lines: readonly string[]): Pick<BackendInstall, 'phase' | 'progress'> => {
  const count = lines.map((line) => /^\((\d+)\/(\d+)\) installing/.exec(line)).findLast(Boolean)
  if (count) return { phase: 'installing', progress: Number(count[1]) / Number(count[2]) }
  const percent = lines.map((line) => /^\[\s*(\d+)%\]/.exec(line)).findLast(Boolean)
  if (percent) return { phase: 'building', progress: Number(percent[1]) / 100 }
  return { phase: 'building', progress: undefined }
}

describe('building from the AUR', () => {
  it(
    'reads the phase and progress from what the helper writes, keeping its last lines',
    async () => {
      await fc.assert(
        fc.asyncProperty(buildOutput, async (lines) => {
          clearCalls()
          setTools({
            pacman: [{ exitCode: 1 }],
            paru: [{ stdout: `${lines.join('\n')}\n`, exitCode: 1 }],
            pkexec: [],
          })
          const backends = service()

          await backends.mutate({ kind: 'install', backend: WALLPAPER_ENGINE_BACKEND })
          const { install } = await settled(backends)

          const end = expectedEnd(lines)
          expect(install).toMatchObject({ state: 'failed', phase: end.phase })
          expect(install?.progress).toBe(end.progress)
          expect(install?.output).toEqual(lines.slice(-12))
          expect(env.calls('paru')).toEqual([
            ['-S', '--noconfirm', '--sudo', 'pkexec', '--skipreview', '--removemake', PACKAGE],
          ])
          // The helper elevates pacman itself, through pkexec; the app never does
          expect(env.calls('pkexec')).toEqual([])
        }),
        params(10),
      )
    },
    timeout(30_000),
  )
})

// ── Cancel, one at a time, and refusals ────────────────────────────────────

describe('cancel', () => {
  it('stops the running install and its processes, and refuses a second one meanwhile', async () => {
    setTools({
      pacman: [{ exitCode: 1 }],
      yay: [
        { stdout: '==> Making package: linux-wallpaperengine-git\n', script: 'exec sleep 600' },
      ],
      pkexec: [],
    })
    const backends = service()

    expect(await backends.mutate({ kind: 'install', backend: WALLPAPER_ENGINE_BACKEND })).toEqual({
      success: true,
    })
    const building = await waitFor(
      () => stateOf(backends),
      (state) => state.install?.phase === 'building',
    )
    expect(building.install?.state).toBe('running')
    // The sleeping helper is a process of this run: find it by the marker in its environment
    const helper = await waitFor(
      () => fs.readdirSync('/proc').filter((pid) => /^\d+$/.test(pid) && isHelper(Number(pid))),
      (pids) => pids.length === 1,
    )
    expect(await backends.mutate({ kind: 'install', backend: WALLPAPER_ENGINE_BACKEND })).toEqual({
      success: false,
      error: 'linux-wallpaperengine is being installed already.',
    })

    expect(await backends.mutate({ kind: 'cancel', backend: WALLPAPER_ENGINE_BACKEND })).toEqual({
      success: true,
    })
    const state = await settled(backends)

    expect(state).toMatchObject({ installed: false, install: { state: 'cancelled' } })
    expect(processAlive(Number(helper[0]))).toBe(false)
    expect(await backends.mutate({ kind: 'cancel', backend: WALLPAPER_ENGINE_BACKEND })).toEqual({
      success: false,
      error: 'linux-wallpaperengine is not being installed.',
    })
  })

  it('refuses an install of what is there, and one with no route', async () => {
    writeBackend(HEALTHY)
    setTools({ pacman: [{ exitCode: 1 }], yay: [], pkexec: [] })
    expect(await service().mutate({ kind: 'install', backend: WALLPAPER_ENGINE_BACKEND })).toEqual({
      success: false,
      error: 'linux-wallpaperengine is already installed.',
    })
    writeBackend(null)
    setTools({})
    expect(
      await service().mutate({ kind: 'install', backend: WALLPAPER_ENGINE_BACKEND }),
    ).toMatchObject({ success: false, error: expect.stringContaining('no package for Omarchy') })
    expect(env.calls('pkexec')).toEqual([])
  })
})

// A `sleep` of this run started by the fake yay
const isHelper = (pid: number): boolean => {
  try {
    const environ = fs.readFileSync(`/proc/${pid}/environ`, 'utf8')
    const cmdline = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8')
    return environ.includes(`LWE_TEST_RUN=${env.runId}`) && cmdline === 'sleep\u0000600\u0000'
  } catch {
    return false
  }
}

// ── Broken, and reinstall ──────────────────────────────────────────────────

// How an installed backend can answer `--help`, and whether that means it does not start
const helpRun = fc.oneof(
  fc
    .record({ code: fc.integer({ min: 0, max: 126 }), text: fc.stringMatching(/^[a-z ]{0,20}$/) })
    .map(({ code, text }) => ({ body: `echo "${text}" >&2; exit ${code}`, broken: false })),
  fc.constantFrom(...LOADER_ERRORS).map((error) => ({
    body: `echo ${quote(`linux-wallpaperengine: ${error}`)} >&2; exit 127`,
    broken: true,
  })),
  fc.constant({ body: 'exit 127', broken: true }),
  // Stopped from outside, as by the app's own pkill: it started, so it is not broken
  fc.constantFrom('TERM', 'KILL', 'HUP', 'INT').map((signal) => ({
    body: `kill -${signal} $$`,
    broken: false,
  })),
)

describe('a broken backend', () => {
  it(
    'is told apart from one that starts by its --help run, and offers a reinstall',
    async () => {
      await fc.assert(
        fc.asyncProperty(helpRun, async (run) => {
          setTools({ pacman: [{ exitCode: 1 }], yay: [], pkexec: [] })
          writeBackend(run.body)

          const state = await stateOf(service())
          const snapshot = steamWith(state)

          expect(state.installed).toBe(true)
          expect(Boolean(state.broken)).toBe(run.broken)
          expect(providerSetup(snapshot)?.kind).toBe(run.broken ? 'reinstall' : 'configure')
          expect(providerState(snapshot)).toBe(run.broken ? 'needs-backend' : 'installed')
        }),
        params(20),
      )
    },
    timeout(30_000),
  )

  it('is rebuilt by a reinstall, and an install that leaves it broken or missing fails', async () => {
    writeBackend(BROKEN)
    setTools({ pacman: [{ exitCode: 1 }], yay: [{ script: installs(HEALTHY) }], pkexec: [] })
    const backends = service()
    expect((await stateOf(backends)).broken).toContain('libavcodec.so.61')

    await backends.mutate({ kind: 'reinstall', backend: WALLPAPER_ENGINE_BACKEND })
    expect(await settled(backends)).toEqual({ installed: true })
    expect(env.calls('yay')).toEqual([
      [
        '-S',
        '--noconfirm',
        '--sudo',
        'pkexec',
        '--answerclean',
        'None',
        '--answerdiff',
        'None',
        '--answeredit',
        'None',
        '--removemake',
        '--rebuild',
        PACKAGE,
      ],
    ])

    writeBackend(`${BROKEN}\n# changed`)
    setTools({ pacman: [{ exitCode: 1 }], yay: [{}], pkexec: [] })
    await backends.mutate({ kind: 'reinstall', backend: WALLPAPER_ENGINE_BACKEND })
    expect((await settled(backends)).install).toMatchObject({
      state: 'failed',
      error: expect.stringContaining('was installed, but it does not start'),
    })

    writeBackend(null)
    await backends.mutate({ kind: 'install', backend: WALLPAPER_ENGINE_BACKEND })
    expect((await settled(backends)).install).toMatchObject({
      state: 'failed',
      error: expect.stringContaining('is still not on PATH'),
    })
  })

  it('reinstalls on Nix by removing it from the profile first, without elevation', async () => {
    setOs('ID=nixos\nNAME=NixOS\n')
    writeBackend(BROKEN)
    const profile = '--extra-experimental-features nix-command flakes profile'
    setTools({
      nix: [
        { args: `${profile} remove linux-wallpaperengine`, exitCode: 1 },
        { args: `${profile} install nixpkgs#linux-wallpaperengine`, script: installs(HEALTHY) },
      ],
      pkexec: [],
    })
    const backends = service()

    await backends.mutate({ kind: 'reinstall', backend: WALLPAPER_ENGINE_BACKEND })

    expect(await settled(backends)).toEqual({ installed: true })
    const base = ['--extra-experimental-features', 'nix-command flakes', 'profile']
    expect(env.calls('nix')).toEqual([
      [...base, 'remove', 'linux-wallpaperengine'],
      [...base, 'install', 'nixpkgs#linux-wallpaperengine'],
    ])
    expect(env.calls('pkexec')).toEqual([])
  })
})

// ── What the Providers section shows ───────────────────────────────────────

const steamWith = (state: BackendState): ProviderSnapshot => ({
  id: 'steam',
  built: { status: { state: 'ready' }, wallpaperCount: 0 },
  backends: [{ kind: 'wallpaper-engine', backend: WALLPAPER_ENGINE_BACKEND, ...state }],
})

const anyRoute = fc.record({
  method: fc.constantFrom('pacman', 'aur', 'nix'),
  tool: fc.constantFrom('pacman', 'paru', 'yay', 'nix'),
  package: fc.constant(PACKAGE),
  elevated: fc.boolean(),
}) as fc.Arbitrary<InstallRoute>

const anyState: fc.Arbitrary<BackendState> = fc
  .record({
    installed: fc.boolean(),
    broken: fc.option(fc.constant('it crashed (SIGSEGV)'), { nil: undefined }),
    route: fc.option(anyRoute, { nil: undefined }),
    unsupported: fc.option(fc.constant('No package here.'), { nil: undefined }),
    install: fc.option(
      fc.record({
        kind: fc.constantFrom('install', 'reinstall'),
        route: anyRoute,
        state: fc.constantFrom('running', 'failed', 'cancelled'),
        phase: fc.constantFrom('starting', 'building', 'installing'),
        output: fc.constant([]),
        startedAt: fc.nat(),
      }) as fc.Arbitrary<BackendInstall>,
      { nil: undefined },
    ),
  })
  .map((state) => ({
    ...state,
    // A backend that is not installed cannot be broken
    broken: state.installed ? state.broken : undefined,
  }))

describe('the provider snapshot', () => {
  it('gives the one button and the problem that follow from the backend state', () => {
    fc.assert(
      fc.property(anyState, (state) => {
        const snapshot = steamWith(state)
        const setup = providerSetup(snapshot)
        const needsWork = !state.installed || Boolean(state.broken)

        if (state.install?.state === 'running') {
          expect(setup).toEqual({
            kind: 'installing',
            backend: WALLPAPER_ENGINE_BACKEND,
            install: state.install,
          })
        } else if (!needsWork) {
          expect(setup).toEqual({ kind: 'configure' })
        } else if (!state.route) {
          expect(setup).toEqual({
            kind: 'manual',
            backend: WALLPAPER_ENGINE_BACKEND,
            reason: state.unsupported,
          })
        } else {
          expect(setup).toMatchObject({
            kind: state.installed ? 'reinstall' : 'install',
            route: state.route,
          })
        }
        expect(providerState(snapshot)).toBe(needsWork ? 'needs-backend' : 'installed')
        expect(providerProblem(snapshot)).toBe(
          !state.installed
            ? 'linux-wallpaperengine is not installed'
            : state.broken
              ? `linux-wallpaperengine does not start: ${state.broken}`
              : undefined,
        )
      }),
      params(200),
    )
  })

  it('has no button for a provider this version does not have', () => {
    expect(providerSetup({ id: 'wallhaven', backends: [] })).toBeUndefined()
    expect(providerState({ id: 'wallhaven', backends: [] })).toBe('coming')
  })
})

// ── Through the app's RPC routes ───────────────────────────────────────────

describe('provider.mutate and the catalog', () => {
  it(
    'installs Steam’s backend, announcing the library, and getWallpapers shows each step',
    async () => {
      // Every route this host could pick succeeds, so the test holds on any distribution
      const answer = [
        {
          stdout: '==> Making package: x\n[ 50%] Building\n',
          script: `sleep 0.3\n${installs(HEALTHY)}`,
        },
      ]
      setTools({
        pacman: [{ exitCode: 1 }],
        paru: answer,
        yay: answer,
        nix: answer,
        pkexec: answer,
      })
      const app = await bootApp(env)
      const { inProcessCaller } = await import('../../src/main/rpc/client')
      const { ProviderRpcs } = await import('../../src/shared/rpc/provider')
      const { WallpaperRpcs } = await import('../../src/shared/rpc/wallpaper')
      const { ProviderHandlers } = await import('../../src/main/rpc/routes/provider')
      const { WallpaperHandlers } = await import('../../src/main/rpc/routes/wallpaper')
      const { invalidationService } = await import('../../src/main/services/invalidation')
      const provider = inProcessCaller(ProviderRpcs, ProviderHandlers)
      const wallpaper = inProcessCaller(WallpaperRpcs, WallpaperHandlers)
      const announced: string[] = []
      invalidationService.subscribe((key) => announced.push(key))
      const steam = async () => (await wallpaper('wallpaper.getWallpapers')).providers[0]

      try {
        const before = await steam()
        expect(before.id).toBe('steam')
        expect(before.backends).toHaveLength(1)
        expect(before.backends[0]).toMatchObject({
          backend: WALLPAPER_ENGINE_BACKEND,
          installed: false,
        })
        // This host's distribution picks the route; with the nix stub on PATH every one has one
        expect(before.backends[0].route).toEqual(
          expect.objectContaining({ package: expect.any(String) }),
        )
        expect(providerSetup(before)?.kind).toBe('install')

        expect(
          await provider('provider.mutate', { provider: 'steam', action: { kind: 'install' } }),
        ).toEqual({ success: true })
        const running = await steam()
        expect(providerSetup(running)?.kind).toBe('installing')

        const after = await waitFor(
          steam,
          (snapshot) => providerSetup(snapshot)?.kind === 'configure',
          {
            timeoutMs: timeout(5000),
          },
        )
        expect(after.backends[0]).toMatchObject({ installed: true })
        expect(announced).toContain('wallpaper.getWallpapers')
        expect(
          await provider('provider.mutate', { provider: 'steam', action: { kind: 'install' } }),
        ).toEqual({
          success: false,
          error: 'Everything Steam Wallpaper Engine needs is installed.',
        })
        expect(
          await provider('provider.mutate', { provider: 'steam', action: { kind: 'cancel' } }),
        ).toEqual({
          success: false,
          error: 'Nothing is being installed for Steam Wallpaper Engine.',
        })
        expect(
          await provider('provider.mutate', { provider: 'wallhaven', action: { kind: 'install' } }),
        ).toEqual({ success: false, error: 'Wallhaven is not in this version yet.' })
        // Wallhaven, git and local are listed, though this version does not have them
        const { providers } = await wallpaper('wallpaper.getWallpapers')
        expect(providers.map((entry) => entry.id)).toEqual(['steam', 'wallhaven', 'git', 'local'])
        expect(providers.slice(1).every((entry) => entry.built === undefined)).toBe(true)
      } finally {
        await app.quit()
      }
    },
    timeout(20_000),
  )
})

// ── Finding a command on PATH ──────────────────────────────────────────────

describe('resolveHostCommand', () => {
  it('answers the first file on PATH this process can run, as spawn would', async () => {
    const folders = path.join(env.root, 'path-check')
    const savedPath = process.env.PATH
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.constantFrom('runnable', 'not-runnable', 'folder', 'none'), {
          minLength: 1,
          maxLength: 5,
        }),
        async (entries) => {
          fs.rmSync(folders, { recursive: true, force: true })
          const dirs = entries.map((entry, index) => {
            const dir = path.join(folders, String(index))
            fs.mkdirSync(dir, { recursive: true })
            const file = path.join(dir, 'lwe-tool')
            if (entry === 'runnable') fs.writeFileSync(file, '#!/bin/sh\n', { mode: 0o755 })
            if (entry === 'not-runnable') fs.writeFileSync(file, '#!/bin/sh\n', { mode: 0o644 })
            if (entry === 'folder') fs.mkdirSync(file)
            return dir
          })
          process.env.PATH = dirs.join(path.delimiter)
          try {
            const first = entries.indexOf('runnable')
            expect(await resolveHostCommand('lwe-tool')).toBe(
              first === -1 ? undefined : path.join(dirs[first], 'lwe-tool'),
            )
          } finally {
            process.env.PATH = savedPath
          }
        },
      ),
      params(30),
    )
  })
})

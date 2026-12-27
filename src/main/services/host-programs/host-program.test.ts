import * as fs from 'node:fs'
import * as path from 'node:path'
import { Effect, Exit, Scope } from 'effect'
import { TestClock } from 'effect/testing'
import fc from 'fast-check'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vite-plus/test'
import {
  AWWW_HOST_PROGRAM,
  IMAGE_HOST_PROGRAM,
  type HostProgram,
  type HostProgramInstall,
  type HostProgramSource,
  type HostProgramState,
  type InstallRoute,
  type ProviderSnapshot,
} from '@wallpaperx/contracts/provider'
import {
  hostProgramOrigin,
  needsUpdate,
  providerProblem,
  providerSetup,
  providerState,
} from '@wallpaperx/provider-setup/provider-state'
import { params, timeout } from '#test/helpers/arbitraries'
import {
  HOST_PROGRAM_HELP,
  FORK_ENGINE,
  PACKAGED_ENGINE,
  printText,
  processAlive,
  waitFor,
  writeFakeHostProgram,
  type StubAnswer,
} from '#test/helpers/fake-commands'
import { SAMPLE_WALLPAPERS } from '#test/helpers/steam-library'
import { startFakeReleases, type FakeReleases } from '#test/helpers/github-releases'
import { createTestEnv } from '#test/helpers/test-env'
import { releaseFolder, resolveHostCommand, withReleaseFolders } from '../../utils/host'
import { InvalidationService } from '../invalidation'
import { HostProgramService } from './host-program'
import { HEALTH_TIMEOUT_MS } from './host-program.utils'

// Installing a provider's host program (JAG-239) through the host program service, on a machine
// whose PATH holds only fakes: pacman, paru, yay, nix and pkexec are guarded stubs that
// fail until a test answers them, so nothing is ever installed and no password is asked.
// The distribution is a generated os-release file. No linux-wallpaperengine is on PATH
// until a fake installer writes one. pacman also answers who owns the program on PATH
// (`-Qo`), as the app asks it to tell which package to update.

const env = createTestEnv({ noHostProgram: true, wallpapers: SAMPLE_WALLPAPERS })
afterAll(() => env.dispose())

const BIN = env.bin.binDir
const HOST_PROGRAM = path.join(BIN, 'linux-wallpaperengine')
const OS_RELEASE = path.join(env.root, 'os-release')
const PACKAGE = 'linux-wallpaperengine-git'
const TOOLS = ['pacman', 'paru', 'yay', 'nix', 'pkexec'] as const
type Tool = (typeof TOOLS)[number]

// chmod and rm are not on the sealed PATH, so a fake installer calls them by their full paths
const CHMOD = ['/usr/bin/chmod', '/bin/chmod'].find((file) => fs.existsSync(file)) ?? 'chmod'
const RM = ['/usr/bin/rm', '/bin/rm'].find((file) => fs.existsSync(file)) ?? 'rm'

// The optional flags our fork's help lists, which the help of every engine here prints
const ENGINE_ACCEPTS = ['--headless', '--frame-stream', '--properties-file']
// Prints the real help, which lists every flag the app passes
const HEALTHY = `${printText(HOST_PROGRAM_HELP.engine)}\nexit 0`
const LOADER_ERRORS = [
  'error while loading shared libraries: libavcodec.so.61: cannot open shared object file: No such file or directory',
  'symbol lookup error: /usr/bin/linux-wallpaperengine: undefined symbol: _ZN5boost6system',
  "/usr/lib/libc.so.6: version `GLIBC_2.42' not found (required by linux-wallpaperengine)",
]
const BROKEN = `echo "linux-wallpaperengine: ${LOADER_ERRORS[0]}" >&2; exit 127`

/** Bash that installs a host program running `body` at `file`, as a package manager would. */
const installs = (body: string, file = HOST_PROGRAM) =>
  [
    `printf '%s\\n' '#!/usr/bin/env bash' ${quote(body)} > ${quote(file)}`,
    `${CHMOD} 755 ${quote(file)}`,
  ].join('\n')
const quote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`

const writeHostProgram = (body: string | null) => {
  fs.rmSync(HOST_PROGRAM, { force: true })
  if (body !== null)
    fs.writeFileSync(HOST_PROGRAM, `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 })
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

// pacman's answers when `owner` holds the host program on PATH: a repository package, or
// one built from the AUR, which `-Qm` lists
const ownedBy = (owner: 'pacman' | 'aur', version = 'r1520.a76a18a') => [
  {
    args: `-Qo ${fs.realpathSync(BIN)}/linux-wallpaperengine`,
    stdout: `${HOST_PROGRAM} is owned by ${PACKAGE} ${version}-1\n`,
  },
  {
    args: `-Qmq ${PACKAGE}`,
    stdout: owner === 'aur' ? `${PACKAGE}\n` : '',
    exitCode: owner === 'aur' ? 0 : 1,
  },
]
// The pacman queries that only read its databases
const READ_ONLY_PACMAN = new Set(['-Si', '-Qo', '-Qmq', '-Qq', '-T'])
const OMARCHY = 'NAME="Omarchy"\nPRETTY_NAME="Omarchy"\nID=omarchy\nID_LIKE=arch\n'

type HostPrograms = HostProgramService['Service']
// The services' scope lasts the file, so an install still running at the end is stopped with it
const scope = Scope.makeUnsafe()
afterAll(() => Effect.runPromise(Scope.close(scope, Exit.void)))
const service = (announce: () => void = () => {}): HostPrograms =>
  Effect.runSync(
    HostProgramService.make({ osReleaseFile: OS_RELEASE, announce }).pipe(
      Scope.provide(scope),
      Effect.provide(InvalidationService.layer),
    ),
  )
const stateOf = async (hostPrograms: HostPrograms): Promise<HostProgramState> => {
  const state = (await Effect.runPromise(hostPrograms.query([PACKAGED_ENGINE]))).get(
    'linux-wallpaperengine',
  )
  if (!state) throw new Error('no state for linux-wallpaperengine')
  return state
}
// Waits until the install has ended, and answers where the host program stands then
const settled = (hostPrograms: HostPrograms) =>
  waitFor(
    () => stateOf(hostPrograms),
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
  writeHostProgram(null)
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
          // Looking is read only: pacman's databases are asked, and nothing else runs
          for (const tool of ['paru', 'yay', 'nix', 'pkexec'] as const) {
            expect(env.calls(tool)).toEqual([])
          }
          for (const [query] of env.calls('pacman')) expect(READ_ONLY_PACMAN).toContain(query)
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
            writeHostProgram(null)
            let announced = 0
            const hostPrograms = service(() => {
              announced += 1
            })
            for (const name of outcomes) {
              const outcome = PKEXEC_OUTCOMES[name]
              setTools({
                pacman: [{ args: `-Si ${PACKAGE}`, exitCode: 0 }, ...ownedBy('pacman')],
                yay: [],
                pkexec: [
                  { args: `pacman -S --noconfirm --color never ${PACKAGE}`, ...outcome.answer },
                ],
              })
              const installed = (await stateOf(hostPrograms)).installed
              const result = await Effect.runPromise(
                hostPrograms.mutate({
                  kind: 'install',
                  hostProgram: PACKAGED_ENGINE,
                }),
              )
              if (installed) {
                expect(result).toEqual({
                  success: false,
                  error: 'linux-wallpaperengine is already installed.',
                })
                continue
              }
              expect(result).toEqual({ success: true })
              const state = await settled(hostPrograms)
              if (outcome.error) {
                expect(state.installed).toBe(false)
                expect(state.install).toMatchObject({ state: 'failed', error: outcome.error })
              } else {
                expect(state).toEqual({
                  installed: true,
                  source: { kind: 'pacman', package: PACKAGE },
                  version: 'r1520.a76a18a',
                  accepts: ENGINE_ACCEPTS,
                })
              }
            }
            // pacman runs only through pkexec, and the AUR helper never runs
            for (const call of env.calls('pkexec')) {
              expect(call).toEqual(['pacman', '-S', '--noconfirm', '--color', 'never', PACKAGE])
            }
            expect(env.calls('yay')).toEqual([])
            expect(announced).toBeGreaterThan(0)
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
const expectedEnd = (lines: readonly string[]): Pick<HostProgramInstall, 'phase' | 'progress'> => {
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
          const hostPrograms = service()

          await Effect.runPromise(
            hostPrograms.mutate({ kind: 'install', hostProgram: PACKAGED_ENGINE }),
          )
          const { install } = await settled(hostPrograms)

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

// ── Announcing progress ────────────────────────────────────────────────────

describe('announcing progress', () => {
  it('announces a new phase at once, and other lines at most once a second by the clock', async () => {
    // The helper writes a new phase and progress in it, then builds until the test opens the gate
    const gate = path.join(env.root, 'announce-gate')
    fs.rmSync(gate, { force: true })
    const lines = [
      '==> Making package: linux-wallpaperengine-git',
      '[ 10%] Building CXX object',
      '[ 20%] Building CXX object',
      '[ 30%] Building CXX object',
    ]
    setTools({
      pacman: [{ exitCode: 1 }],
      yay: [
        {
          stdout: `${lines.join('\n')}\n`,
          script: `until [ -e ${quote(gate)} ]; do sleep 0.05; done`,
          exitCode: 1,
        },
      ],
      pkexec: [],
    })
    let announced = 0
    const hostPrograms = service(() => {
      announced += 1
    })

    // The install runs on this test's clock, which moves only when the test moves it
    await Effect.runPromise(
      Effect.gen(function* () {
        yield* hostPrograms.mutate({ kind: 'install', hostProgram: PACKAGED_ENGINE })
        const read = yield* Effect.promise(() =>
          waitFor(
            () => stateOf(hostPrograms),
            (state) => state.install?.output.length === lines.length,
          ),
        )
        expect(read.install).toMatchObject({ phase: 'building', progress: 0.3 })
        // Its start and the building phase at once; the progress after it waits out the second
        expect(announced).toBe(2)
        yield* TestClock.adjust('999 millis')
        expect(announced).toBe(2)
        // Well before a second of real time, so only the test clock can have moved it
        yield* TestClock.adjust('1 millis')
        yield* Effect.promise(() =>
          waitFor(
            () => announced,
            (count) => count === 3,
            { timeoutMs: 300 },
          ),
        )
      }).pipe(Effect.provide(TestClock.layer())),
    )

    fs.writeFileSync(gate, '')
    expect((await settled(hostPrograms)).install).toMatchObject({ state: 'failed' })
  })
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
    const hostPrograms = service()

    expect(
      await Effect.runPromise(
        hostPrograms.mutate({ kind: 'install', hostProgram: PACKAGED_ENGINE }),
      ),
    ).toEqual({
      success: true,
    })
    const building = await waitFor(
      () => stateOf(hostPrograms),
      (state) => state.install?.phase === 'building',
    )
    expect(building.install).toMatchObject({ state: 'running', cancellable: true })
    // The sleeping helper is a process of this run: find it by the marker in its environment
    const helper = await waitFor(
      () => fs.readdirSync('/proc').filter((pid) => /^\d+$/.test(pid) && isHelper(Number(pid))),
      (pids) => pids.length === 1,
    )
    expect(
      await Effect.runPromise(
        hostPrograms.mutate({ kind: 'install', hostProgram: PACKAGED_ENGINE }),
      ),
    ).toEqual({
      success: false,
      error: 'linux-wallpaperengine is being installed already.',
    })

    expect(
      await Effect.runPromise(
        hostPrograms.mutate({ kind: 'cancel', hostProgram: PACKAGED_ENGINE }),
      ),
    ).toEqual({
      success: true,
    })
    const state = await settled(hostPrograms)

    expect(state).toMatchObject({ installed: false, install: { state: 'cancelled' } })
    expect(processAlive(Number(helper[0]))).toBe(false)
    expect(
      await Effect.runPromise(
        hostPrograms.mutate({ kind: 'cancel', hostProgram: PACKAGED_ENGINE }),
      ),
    ).toEqual({
      success: false,
      error: 'linux-wallpaperengine is not being installed.',
    })
  })

  it('is refused while the helper runs pacman as root, and the install ends as pacman does', async () => {
    // The helper builds, then runs pacman through pkexec, which takes a moment
    setTools({
      pacman: [{ exitCode: 1 }],
      yay: [
        {
          stdout: '==> Making package: linux-wallpaperengine-git\n',
          script: `pkexec pacman -U --noconfirm /tmp/${PACKAGE}.pkg.tar.zst`,
        },
      ],
      pkexec: [
        {
          stdout: '(1/1) installing linux-wallpaperengine-git\n',
          script: `sleep 1\n${installs(HEALTHY)}`,
        },
      ],
    })
    const hostPrograms = service()

    await Effect.runPromise(hostPrograms.mutate({ kind: 'install', hostProgram: PACKAGED_ENGINE }))
    await waitFor(
      () => env.calls('pkexec'),
      (calls) => calls.length === 1,
    )
    const elevated = await stateOf(hostPrograms)
    expect(elevated.install).toMatchObject({ state: 'running', cancellable: false })
    expect(
      await Effect.runPromise(
        hostPrograms.mutate({ kind: 'cancel', hostProgram: PACKAGED_ENGINE }),
      ),
    ).toEqual({
      success: false,
      error:
        'The package manager is running as root, so the app cannot stop it. Dismiss the password prompt if it is open, or let it finish.',
    })

    expect(await settled(hostPrograms)).toEqual({
      installed: true,
      source: { kind: 'path' },
      accepts: ENGINE_ACCEPTS,
    })
  })

  it('reports what the package manager did when part of it outlives the cancel', async () => {
    // A process that ignores SIGTERM stands in for pacman under pkexec, which the app
    // cannot signal and which would start just as Cancel is pressed
    const survivor = `( trap '' TERM; sleep 0.8\n${installs(HEALTHY)}\n) >/dev/null 2>&1 &`
    setTools({
      pacman: [{ exitCode: 1 }],
      yay: [
        {
          stdout: '==> Making package: linux-wallpaperengine-git\n',
          script: `${survivor}\nexec sleep 600`,
        },
      ],
      pkexec: [],
    })
    const hostPrograms = service()

    await Effect.runPromise(hostPrograms.mutate({ kind: 'install', hostProgram: PACKAGED_ENGINE }))
    await waitFor(
      () => fs.readdirSync('/proc').filter((pid) => /^\d+$/.test(pid) && isHelper(Number(pid))),
      (pids) => pids.length === 1,
    )
    expect(
      await Effect.runPromise(
        hostPrograms.mutate({ kind: 'cancel', hostProgram: PACKAGED_ENGINE }),
      ),
    ).toEqual({
      success: true,
    })

    expect(await settled(hostPrograms)).toEqual({
      installed: true,
      source: { kind: 'path' },
      accepts: ENGINE_ACCEPTS,
    })
  })

  it('is refused while the app checks the installed host program', async () => {
    // The new host program takes a second to answer its help, so the check is still running
    setTools({
      pacman: [{ exitCode: 1 }],
      yay: [{ script: installs(`sleep 1\n${HEALTHY}`) }],
      pkexec: [],
    })
    const hostPrograms = service()

    await Effect.runPromise(hostPrograms.mutate({ kind: 'install', hostProgram: PACKAGED_ENGINE }))
    const verifying = await waitFor(
      () => stateOf(hostPrograms),
      (state) => state.install?.phase === 'verifying',
    )
    expect(verifying.install).toMatchObject({ state: 'running', cancellable: false })
    expect(
      await Effect.runPromise(
        hostPrograms.mutate({ kind: 'cancel', hostProgram: PACKAGED_ENGINE }),
      ),
    ).toEqual({
      success: false,
      error:
        'linux-wallpaperengine is installed, and the app is checking that it starts. It cannot be cancelled now.',
    })

    expect(await settled(hostPrograms)).toEqual({
      installed: true,
      source: { kind: 'path' },
      accepts: ENGINE_ACCEPTS,
    })
  })

  it('refuses an install of what is there, and one with no route', async () => {
    writeHostProgram(HEALTHY)
    setTools({ pacman: [{ exitCode: 1 }], yay: [], pkexec: [] })
    expect(
      await Effect.runPromise(service().mutate({ kind: 'install', hostProgram: PACKAGED_ENGINE })),
    ).toEqual({
      success: false,
      error: 'linux-wallpaperengine is already installed.',
    })
    writeHostProgram(null)
    setTools({})
    expect(
      await Effect.runPromise(service().mutate({ kind: 'install', hostProgram: PACKAGED_ENGINE })),
    ).toMatchObject({
      success: false,
      error: expect.stringContaining('no package for Omarchy'),
    })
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

describe('closing the service', () => {
  it('stops the install running in it, and every process of its step', async () => {
    // The helper builds in the background too, in its own process group
    setTools({
      pacman: [{ exitCode: 1 }],
      yay: [
        {
          stdout: '==> Making package: linux-wallpaperengine-git\n',
          script: '( exec sleep 600 ) &\nexec sleep 600',
        },
      ],
      pkexec: [],
    })
    // Its own scope, closed as the app's runtime is when it is disposed
    const own = Scope.makeUnsafe()
    const hostPrograms = Effect.runSync(
      HostProgramService.make({ osReleaseFile: OS_RELEASE }).pipe(
        Scope.provide(own),
        Effect.provide(InvalidationService.layer),
      ),
    )

    await Effect.runPromise(hostPrograms.mutate({ kind: 'install', hostProgram: PACKAGED_ENGINE }))
    const helpers = await waitFor(
      () => fs.readdirSync('/proc').filter((pid) => /^\d+$/.test(pid) && isHelper(Number(pid))),
      (pids) => pids.length === 2,
    )
    await Effect.runPromise(Scope.close(own, Exit.void))

    await waitFor(
      () => helpers.filter((pid) => processAlive(Number(pid))),
      (alive) => alive.length === 0,
    )
  })
})

// ── Broken, and reinstall ──────────────────────────────────────────────────

// How an installed host program can answer `--help`, and whether that means it does not start
const helpRun = fc.oneof(
  fc
    .record({ code: fc.integer({ min: 0, max: 126 }), text: fc.stringMatching(/^[a-z ]{0,20}$/) })
    .map(({ code, text }) => ({
      body: `${printText(HOST_PROGRAM_HELP.engine)}\necho "${text}" >&2; exit ${code}`,
      broken: false,
    })),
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

describe('a broken host program', () => {
  it(
    'is told apart from one that starts by its --help run, and offers a reinstall',
    async () => {
      await fc.assert(
        fc.asyncProperty(helpRun, async (run) => {
          setTools({ pacman: [...ownedBy('aur'), { exitCode: 1 }], yay: [], pkexec: [] })
          writeHostProgram(run.body)

          const state = await stateOf(service())
          const snapshot = steamWith(state)

          expect(state.installed).toBe(true)
          expect(Boolean(state.broken)).toBe(run.broken)
          expect(providerSetup(snapshot)?.kind).toBe(run.broken ? 'reinstall' : 'configure')
          expect(providerState(snapshot)).toBe(run.broken ? 'needs-host-program' : 'installed')
        }),
        params(20),
      )
    },
    timeout(30_000),
  )

  it('is rebuilt by a reinstall, and an install that leaves it broken or missing fails', async () => {
    writeHostProgram(BROKEN)
    const pacman = [...ownedBy('aur'), { exitCode: 1 }]
    setTools({ pacman, yay: [{ script: installs(HEALTHY) }], pkexec: [] })
    const hostPrograms = service()
    expect((await stateOf(hostPrograms)).broken).toContain('libavcodec.so.61')

    await Effect.runPromise(
      hostPrograms.mutate({ kind: 'reinstall', hostProgram: PACKAGED_ENGINE }),
    )
    expect(await settled(hostPrograms)).toEqual({
      installed: true,
      source: { kind: 'aur', package: PACKAGE },
      version: 'r1520.a76a18a',
      accepts: ENGINE_ACCEPTS,
    })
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

    writeHostProgram(`${BROKEN}\n# changed`)
    setTools({ pacman, yay: [{}], pkexec: [] })
    await Effect.runPromise(
      hostPrograms.mutate({ kind: 'reinstall', hostProgram: PACKAGED_ENGINE }),
    )
    expect((await settled(hostPrograms)).install).toMatchObject({
      state: 'failed',
      error: expect.stringContaining('was installed, but it does not start'),
    })

    writeHostProgram(null)
    await Effect.runPromise(hostPrograms.mutate({ kind: 'install', hostProgram: PACKAGED_ENGINE }))
    expect((await settled(hostPrograms)).install).toMatchObject({
      state: 'failed',
      error: expect.stringContaining('is still not on PATH'),
    })
  })

  it('replaces the host program behind a launcher, and checks the new one, not what it knew', async () => {
    // An AUR build puts a launcher on PATH that runs the program in /opt; a rebuild
    // replaces only the program, so the launcher's size and time stay the same
    const program = path.join(env.root, 'opt/linux-wallpaperengine/linux-wallpaperengine')
    fs.mkdirSync(path.dirname(program), { recursive: true })
    fs.writeFileSync(program, `#!/usr/bin/env bash\n${BROKEN}\n`, { mode: 0o755 })
    writeHostProgram(`exec ${quote(program)} "$@"`)
    setTools({
      pacman: [...ownedBy('aur'), { exitCode: 1 }],
      yay: [{ script: installs(HEALTHY, program) }],
      pkexec: [],
    })
    const hostPrograms = service()
    expect((await stateOf(hostPrograms)).broken).toContain('libavcodec.so.61')

    await Effect.runPromise(
      hostPrograms.mutate({ kind: 'reinstall', hostProgram: PACKAGED_ENGINE }),
    )

    expect(await settled(hostPrograms)).toEqual({
      installed: true,
      source: { kind: 'aur', package: PACKAGE },
      version: 'r1520.a76a18a',
      accepts: ENGINE_ACCEPTS,
    })
  })
})

// ── Nix profiles ───────────────────────────────────────────────────────────

describe('a Nix install', () => {
  // The host program in the user's own Nix profile, linked from a Nix store this run owns
  const store = path.join(env.root, 'nix-store')
  const profileDir = path.join(env.home, '.nix-profile')
  const profileBin = path.join(profileDir, 'bin')
  const link = path.join(profileBin, 'linux-wallpaperengine')
  const program = path.join(
    store,
    '0123456789abcdfghijklmnpqrsvwxyz-linux-wallpaperengine-0-unstable-2026-10-28',
    'bin/linux-wallpaperengine',
  )
  const flags = ['--extra-experimental-features', 'nix-command flakes', 'profile']
  const profile = flags.join(' ')
  const inProfile = (body: string) => {
    fs.mkdirSync(path.dirname(program), { recursive: true })
    fs.mkdirSync(profileBin, { recursive: true })
    fs.writeFileSync(program, `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 })
    fs.symlinkSync(program, link)
    process.env.PATH = `${BIN}:${profileBin}`
  }
  // What `nix profile remove` does to the profile: the link to the host program goes
  const removes = `${RM} -f ${quote(link)}`

  beforeEach(() => {
    setOs('ID=nixos\nNAME=NixOS\n')
    fs.mkdirSync(store, { recursive: true })
    process.env.NIX_STORE_DIR = fs.realpathSync(store)
  })
  afterEach(() => {
    delete process.env.NIX_STORE_DIR
    process.env.PATH = BIN
    for (const dir of [profileDir, store]) fs.rmSync(dir, { recursive: true, force: true })
    env.stub('nix-env', [])
  })

  it('reinstalls by upgrading the profile in one step, without elevation', async () => {
    inProfile(BROKEN)
    setTools({
      nix: [
        { args: `${profile} remove linux-wallpaperengine`, script: removes },
        { args: `${profile} upgrade linux-wallpaperengine`, script: installs(HEALTHY, program) },
      ],
      pkexec: [],
    })
    const hostPrograms = service()

    await Effect.runPromise(
      hostPrograms.mutate({ kind: 'reinstall', hostProgram: PACKAGED_ENGINE }),
    )

    expect(await settled(hostPrograms)).toEqual({
      installed: true,
      source: { kind: 'nix', package: 'linux-wallpaperengine' },
      version: '0-unstable-2026-10-28',
      accepts: ENGINE_ACCEPTS,
    })
    expect(env.calls('nix')).toEqual([[...flags, 'upgrade', 'linux-wallpaperengine']])
    expect(env.calls('pkexec')).toEqual([])
  })

  it('leaves the old host program in the profile when a reinstall is cancelled', async () => {
    inProfile(BROKEN)
    // Downloading the new build takes until it is cancelled
    const downloads = {
      stdout: "copying path '/nix/store/x' from 'https://cache.nixos.org'\n",
      script: 'exec sleep 600',
    }
    setTools({
      nix: [
        { args: `${profile} remove linux-wallpaperengine`, script: removes },
        { args: `${profile} install nixpkgs#linux-wallpaperengine`, ...downloads },
        { args: `${profile} upgrade linux-wallpaperengine`, ...downloads },
      ],
      pkexec: [],
    })
    const hostPrograms = service()

    await Effect.runPromise(
      hostPrograms.mutate({ kind: 'reinstall', hostProgram: PACKAGED_ENGINE }),
    )
    await waitFor(
      () => fs.readdirSync('/proc').filter((pid) => /^\d+$/.test(pid) && isHelper(Number(pid))),
      (pids) => pids.length === 1,
    )
    expect(
      await Effect.runPromise(
        hostPrograms.mutate({ kind: 'cancel', hostProgram: PACKAGED_ENGINE }),
      ),
    ).toEqual({
      success: true,
    })

    expect(await settled(hostPrograms)).toMatchObject({
      installed: true,
      broken: expect.stringContaining('libavcodec.so.61'),
      install: { state: 'cancelled' },
    })
    expect(fs.existsSync(link)).toBe(true)
  })

  it('installs into a profile nix-env made with nix-env, so the profile keeps its format', async () => {
    // A profile nix-env manages: a manifest.nix and no manifest.json
    fs.mkdirSync(profileBin, { recursive: true })
    fs.writeFileSync(path.join(profileDir, 'manifest.nix'), '[ ]\n')
    setOs('NAME="Ubuntu"\nPRETTY_NAME="Ubuntu 24.04 LTS"\nID=ubuntu\nID_LIKE=debian\n')
    const writes = installs(HEALTHY, link)
    setTools({
      nix: [{ args: `${profile} install nixpkgs#linux-wallpaperengine`, script: writes }],
      pkexec: [],
    })
    env.stub('nix-env', [
      {
        args: '-f <nixpkgs> -iA linux-wallpaperengine',
        stdout: 'installing linux-wallpaperengine\n',
        script: writes,
      },
    ])
    process.env.PATH = `${BIN}:${profileBin}`
    const hostPrograms = service()
    expect((await stateOf(hostPrograms)).route).toEqual({
      method: 'nix',
      tool: 'nix-env',
      package: 'linux-wallpaperengine',
      elevated: false,
    })

    await Effect.runPromise(hostPrograms.mutate({ kind: 'install', hostProgram: PACKAGED_ENGINE }))

    expect(await settled(hostPrograms)).toMatchObject({ installed: true })
    expect(env.calls('nix-env')).toEqual([['-f', '<nixpkgs>', '-iA', 'linux-wallpaperengine']])
    expect(env.calls('nix')).toEqual([])
  })
})

describe("the test machine's fake host program", () => {
  it('answers --help and exits at once, so the check that it starts leaves no host program running', async () => {
    writeFakeHostProgram(env.bin)
    setTools({ pacman: [{ exitCode: 1 }], yay: [], pkexec: [] })

    const started = Date.now()
    const state = await stateOf(service())

    // A fake that stayed alive would be killed by the check's timeout, and then counted beside
    // the host program Apply starts
    expect(Date.now() - started).toBeLessThan(HEALTH_TIMEOUT_MS / 2)
    expect(state).toMatchObject({ installed: true })
    expect(state.broken).toBeUndefined()
    // Its help is the real one, so the version check passes too
    expect(state.unusable).toBeUndefined()
    expect(env.liveHostPrograms()).toEqual([])
  })
})

const steamWith = (state: HostProgramState): ProviderSnapshot => ({
  id: 'steam',
  built: { status: { state: 'ready' }, wallpaperCount: 0 },
  hostPrograms: [{ kind: 'wallpaper-engine', hostProgram: PACKAGED_ENGINE, ...state }],
})

// ── The programs a user already has (JAG-269) ──────────────────────────────
// Which version the help says it is, where it came from, and how the app updates it
// without installing a second build. The programs are bash scripts that print generated
// help, and the Nix store is a folder of this run (`NIX_STORE_DIR`).

const REAL_BIN = fs.realpathSync(BIN)
const HELP_LOG = path.join(env.root, 'help-runs')
const STORE = path.join(env.root, 'nix-store')
const PROFILE_BIN = path.join(env.home, '.nix-profile/bin')
const SYSTEM_BIN = path.join(env.root, 'run/current-system/sw/bin')
const savedStore = process.env.NIX_STORE_DIR
afterAll(() => {
  if (savedStore === undefined) delete process.env.NIX_STORE_DIR
  else process.env.NIX_STORE_DIR = savedStore
})

const HOST_PROGRAMS = [PACKAGED_ENGINE, AWWW_HOST_PROGRAM] as const
const HELP_OF = new Map<HostProgram, string>([
  [PACKAGED_ENGINE, HOST_PROGRAM_HELP.engine],
  [AWWW_HOST_PROGRAM, HOST_PROGRAM_HELP.awwwImg],
])
const requires = (hostProgram: HostProgram) => {
  if (!hostProgram.requires) throw new Error(`${hostProgram.command} requires nothing`)
  return hostProgram.requires
}
const helpCommand = (hostProgram: HostProgram) => requires(hostProgram).helpArgs ?? ['--help']

const LOADER_ERROR =
  'error while loading shared libraries: libavcodec.so.61: cannot open shared object file: No such file or directory'

/** How a program answers its help command. */
type HelpRun =
  | { kind: 'help'; text: string; stream: 'stdout' | 'stderr'; code: number }
  | { kind: 'broken' }
  | { kind: 'stopped'; signal: 'TERM' | 'KILL' | 'HUP' | 'INT' }

// Bash for `hostProgram`'s program: it logs each help run, and answers only its help command
const programBody = (hostProgram: HostProgram, run: HelpRun) => {
  const answer =
    run.kind === 'broken'
      ? `echo ${quote(`${hostProgram.command}: ${LOADER_ERROR}`)} >&2; exit 127`
      : run.kind === 'stopped'
        ? `kill -${run.signal} $$`
        : `{ ${printText(run.text)}\n} ${run.stream === 'stderr' ? '>&2' : ''}\nexit ${run.code}`
  return [
    `if [ "$*" = ${quote(helpCommand(hostProgram).join(' '))} ]; then`,
    `printf '%s\\n' ${quote(hostProgram.command)} >> ${quote(HELP_LOG)}`,
    answer,
    'fi',
    'echo "not a help run: $*" >&2; exit 2',
  ].join('\n')
}

const writeFile = (file: string, body: string) => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.rmSync(file, { force: true })
  fs.writeFileSync(file, `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 })
}

const helpRuns = (command: string) =>
  fs.existsSync(HELP_LOG)
    ? fs
        .readFileSync(HELP_LOG, 'utf8')
        .split('\n')
        .filter((line) => line === command).length
    : 0

const stateFor = async (
  hostPrograms: HostPrograms,
  hostProgram: HostProgram,
): Promise<HostProgramState> => {
  const state = (await Effect.runPromise(hostPrograms.query([hostProgram]))).get(
    hostProgram.command,
  )
  if (!state) throw new Error(`no state for ${hostProgram.command}`)
  return state
}

const clearMachine = () => {
  for (const file of fs.readdirSync(env.bin.logDir)) fs.rmSync(path.join(env.bin.logDir, file))
  fs.rmSync(HELP_LOG, { force: true })
  for (const hostProgram of HOST_PROGRAMS) {
    for (const dir of [BIN, PROFILE_BIN, SYSTEM_BIN]) {
      fs.rmSync(path.join(dir, hostProgram.command), { force: true })
    }
  }
  fs.rmSync(STORE, { recursive: true, force: true })
  // A test above deletes the Nix profile when it ends, so the folders are made each time
  for (const dir of [STORE, PROFILE_BIN, SYSTEM_BIN]) fs.mkdirSync(dir, { recursive: true })
  process.env.PATH = BIN
  process.env.NIX_STORE_DIR = fs.realpathSync(STORE)
  for (const tool of TOOLS) env.stub(tool, [])
}

const prepareMachine = () => {
  clearMachine()
  setOs(OMARCHY)
}

// ── Which version: the help lists what the app passes ──────────────────────

const DESCRIPTIONS = ['Sets the value', 'Turns it off', 'Which screen to use', 'Name of the type']

// One option line, as argparse or clap prints it, or in a usage line
const optionLine = (flag: string) =>
  fc
    .record({
      style: fc.constantFrom('argparse', 'argparse-short', 'clap', 'usage', 'equals'),
      text: fc.constantFrom(...DESCRIPTIONS),
    })
    .map(({ style, text }) => {
      if (style === 'argparse') return `  ${flag}                    ${text}`
      if (style === 'argparse-short')
        return `  -${flag.at(2) ?? 'x'}, ${flag}               ${text}`
      if (style === 'clap') return `      ${flag} <VALUE>\n          ${text}`
      if (style === 'usage') return `Usage: tool [${flag} VAR] [--help]`
      return `  ${flag}=<VALUE>  ${text}`
    })

// A flag that only starts with a required one, which must not count for it
const lookalike = (flag: string) =>
  fc.constantFrom(`${flag}-span`, `${flag}s`, `${flag}2`, `${flag}_x`)

/** A help that lists some of `hostProgram`'s required flags, with lookalikes of others. */
const generatedHelp = (hostProgram: HostProgram) => {
  const { flags } = requires(hostProgram)
  return fc
    .record({
      listed: fc.shuffledSubarray([...flags]),
      lookalikes: fc.subarray([...flags]),
      // The host program's optional flags the help also lists, such as awww's --no-cache. A
      // flag that is also required, as linux-wallpaperengine's --headless, is in `listed`
      optional: fc.subarray(
        (hostProgram.requires?.optional ?? []).filter((flag) => !flags.includes(flag)),
      ),
      stream: fc.constantFrom('stdout', 'stderr'),
      code: fc.constantFrom(0, 1, 2, 64),
    })
    .chain(({ listed, lookalikes, optional, stream, code }) =>
      fc
        .tuple(
          fc.tuple(...listed.map(optionLine)),
          fc.tuple(...lookalikes.map((flag) => lookalike(flag).chain(optionLine))),
        )
        .chain(([lines, fakes]) =>
          fc.shuffledSubarray([...lines, ...fakes], {
            minLength: lines.length + fakes.length,
          }),
        )
        .map((lines) => ({
          listed,
          optional,
          run: {
            kind: 'help' as const,
            text: `${[
              'Usage: tool [OPTIONS]',
              ...lines,
              ...optional.map((flag) => `      ${flag}  An optional flag`),
              '  -h, --help  Print help',
            ].join('\n')}\n`,
            stream,
            code,
          },
        })),
    )
}

/** What the app says about a version whose help lacks `missing`. */
const unusableMessage = (hostProgram: HostProgram, missing: readonly string[]) => {
  const shown = [hostProgram.command, ...helpCommand(hostProgram).filter((arg) => arg !== '--help')]
  return `This version of ${hostProgram.label} cannot be used: \`${shown.join(' ')}\` has no ${missing.join(', ')}. ${hostProgram.label} ${requires(hostProgram).since} or later${hostProgram.packages.release ? ` from ${hostProgram.packages.release}` : ''} is needed.`
}
const notFromAPackage = (hostProgram: HostProgram) =>
  `The ${hostProgram.label} on PATH was not installed by a package manager, so the app cannot update it. Update it the way you installed it, or remove it so the app can install ${hostProgram.label}.`

describe('the version check (JAG-269)', () => {
  beforeEach(prepareMachine)

  it(
    'calls a version unusable exactly when its help leaves out a required flag, naming them in order',
    async () => {
      await fc.assert(
        fc.asyncProperty(
          fc
            .constantFrom(...HOST_PROGRAMS)
            .chain((hostProgram) =>
              generatedHelp(hostProgram).map((help) => ({ hostProgram, ...help })),
            ),
          async ({ hostProgram, listed, optional, run }) => {
            clearMachine()
            writeFile(path.join(BIN, hostProgram.command), programBody(hostProgram, run))

            const state = await stateFor(service(), hostProgram)

            const missing = requires(hostProgram).flags.filter((flag) => !listed.includes(flag))
            // A file no package owns: the app cannot update it, so it says so instead of a route
            expect(state).toEqual({
              installed: true,
              source: { kind: 'path' },
              ...(missing.length > 0 && {
                unusable: unusableMessage(hostProgram, missing),
                unsupported: notFromAPackage(hostProgram),
              }),
              ...(hostProgram.requires?.optional && {
                accepts: hostProgram.requires.optional.filter(
                  (flag) => listed.includes(flag) || optional.includes(flag),
                ),
              }),
            })
            expect(helpRuns(hostProgram.command)).toBe(1)
          },
        ),
        params(60),
      )
    },
    timeout(30_000),
  )

  it(
    'says nothing about flags when the help did not run to its end: broken, or stopped from outside',
    async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.constantFrom(...HOST_PROGRAMS),
          fc.oneof(
            fc.constant<HelpRun>({ kind: 'broken' }),
            fc
              .constantFrom('TERM', 'KILL', 'HUP', 'INT')
              .map((signal): HelpRun => ({ kind: 'stopped', signal })),
          ),
          async (hostProgram, run) => {
            clearMachine()
            writeFile(path.join(BIN, hostProgram.command), programBody(hostProgram, run))

            const state = await stateFor(service(), hostProgram)

            expect(state.installed).toBe(true)
            expect(state.unusable).toBeUndefined()
            expect(state.accepts).toBeUndefined()
            if (run.kind === 'broken') expect(state.broken).toBe(LOADER_ERROR)
            else expect(state.broken).toBeUndefined()
          },
        ),
        params(12),
      )
    },
    timeout(30_000),
  )

  it(
    'runs the help once per build of the file, however often it is asked',
    async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.constantFrom(...HOST_PROGRAMS),
          // Each step asks again, or replaces the program with a new build first
          fc.array(fc.boolean(), { minLength: 1, maxLength: 6 }),
          async (hostProgram, rebuilds) => {
            clearMachine()
            const file = path.join(BIN, hostProgram.command)
            const help = HELP_OF.get(hostProgram) ?? ''
            let builds = 1
            const asked = new Set<number>()
            writeFile(
              file,
              programBody(hostProgram, { kind: 'help', text: help, stream: 'stdout', code: 0 }),
            )
            const hostPrograms = service()

            for (const rebuild of rebuilds) {
              if (rebuild) {
                builds += 1
                // A new build is a new file, as a package manager writes it
                writeFile(
                  file,
                  `${programBody(hostProgram, { kind: 'help', text: help, stream: 'stdout', code: 0 })}\n# build ${builds}`,
                )
              }
              const states = await Promise.all([
                stateFor(hostPrograms, hostProgram),
                stateFor(hostPrograms, hostProgram),
              ])
              for (const state of states) expect(state.unusable).toBeUndefined()
              asked.add(builds)
            }
            expect(helpRuns(hostProgram.command)).toBe(asked.size)
          },
        ),
        params(10),
      )
    },
    timeout(30_000),
  )
})

// ── Where it came from ─────────────────────────────────────────────────────

/** Where the program on PATH comes from, as generated. */
type Origin =
  | { kind: 'path' }
  | { kind: 'pacman' | 'aur'; package: string; version: string; release: number }
  | { kind: 'nix-profile' | 'nix-system'; package: string; version?: string }

const NIX_HASH = '0123456789abcdfghijklmnpqrsvwxyz'
const builds = (name: string) => {
  const base = name.replace(/-(git|bin)$/, '')
  return [base, `${base}-git`, `${base}-bin`]
}
const pacmanVersion = fc.oneof(
  fc
    .tuple(fc.nat(9), fc.nat(20), fc.nat(9))
    .map(([major, minor, patch]) => `${major}.${minor}.${patch}`),
  fc
    .tuple(fc.integer({ min: 1, max: 2000 }), fc.stringMatching(/^[0-9a-f]{7}$/))
    .map(([count, hash]) => `r${count}.${hash}`),
  fc.nat(9).map((epoch) => `${epoch + 1}:0.12.1`),
)
const origin = (hostProgram: HostProgram): fc.Arbitrary<Origin> => {
  const names = builds(
    hostProgram.packages.pacman ?? hostProgram.packages.aur ?? hostProgram.command,
  )
  const nix = hostProgram.packages.nix ?? hostProgram.command
  return fc.oneof(
    fc.constant<Origin>({ kind: 'path' }),
    fc
      .record({
        kind: fc.constantFrom('pacman' as const, 'aur' as const),
        package: fc.constantFrom(...names),
        version: pacmanVersion,
        release: fc.integer({ min: 1, max: 9 }),
      })
      .map((value): Origin => value),
    fc
      .record({
        kind: fc.constantFrom('nix-profile' as const, 'nix-system' as const),
        package: fc.constantFrom(nix, `${nix}-unstable`),
        version: fc.option(fc.constantFrom('0.12.1', '0-unstable-2026-10-28', '1.2'), {
          nil: undefined,
        }),
      })
      .map((value): Origin => value),
  )
}

// Puts `hostProgram`'s program where `place` says, and gives pacman's answers to who owns it
const install = (
  hostProgram: HostProgram,
  place: Origin,
  body: string,
  tools: readonly Tool[],
): StubAnswer[] => {
  if (place.kind === 'nix-profile' || place.kind === 'nix-system') {
    const name = place.version ? `${place.package}-${place.version}` : place.package
    const file = path.join(STORE, `${NIX_HASH}-${name}`, 'bin', hostProgram.command)
    writeFile(file, body)
    const dir = place.kind === 'nix-profile' ? PROFILE_BIN : SYSTEM_BIN
    fs.symlinkSync(file, path.join(dir, hostProgram.command))
    process.env.PATH = `${BIN}:${dir}`
    return []
  }
  writeFile(path.join(BIN, hostProgram.command), body)
  if (!tools.includes('pacman')) return []
  const file = path.join(REAL_BIN, hostProgram.command)
  if (place.kind === 'pacman' || place.kind === 'aur') {
    const aur = place.kind === 'aur'
    return [
      {
        args: `-Qo ${file}`,
        stdout: `${file} is owned by ${place.package} ${place.version}-${place.release}\n`,
      },
      {
        args: `-Qmq ${place.package}`,
        stdout: aur ? `${place.package}\n` : '',
        exitCode: aur ? 0 : 1,
      },
    ]
  }
  return [{ args: `-Qo ${file}`, stderr: `error: No package owns ${file}\n`, exitCode: 1 }]
}

/** The source and version the app should read for `place` on a machine with `tools`. */
const expectedSource = (
  place: Origin,
  tools: readonly Tool[],
): { source: HostProgramSource; version?: string } => {
  if (place.kind === 'nix-profile' || place.kind === 'nix-system') {
    return {
      source: { kind: 'nix', package: place.package },
      ...(place.version && { version: place.version }),
    }
  }
  // Without pacman nothing owns it
  if (place.kind === 'path' || !tools.includes('pacman')) return { source: { kind: 'path' } }
  return { source: { kind: place.kind, package: place.package }, version: place.version }
}

/** How Settings names where `place` came from beside the host program: its version, then its source. */
const expectedOrigin = (place: Origin, tools: readonly Tool[]): string => {
  const { source, version } = expectedSource(place, tools)
  const from =
    source.kind === 'path'
      ? 'not from a package'
      : source.kind === 'aur'
        ? `AUR ${source.package}`
        : source.kind === 'nix'
          ? 'Nix'
          : source.kind
  return version ? `${version} · ${from}` : from
}

describe('where a program came from', () => {
  beforeEach(prepareMachine)

  it(
    'reads its package and version from pacman or the Nix store, and calls anything else path',
    async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.constantFrom(...HOST_PROGRAMS).chain((hostProgram) =>
            fc.record({
              hostProgram: fc.constant(hostProgram),
              place: origin(hostProgram),
              pacman: fc.boolean(),
            }),
          ),
          async ({ hostProgram, place, pacman }) => {
            clearMachine()
            const tools: Tool[] = pacman ? ['pacman'] : []
            if (!pacman) fs.rmSync(path.join(BIN, 'pacman'), { force: true })
            const help = HELP_OF.get(hostProgram) ?? ''
            const answers = install(
              hostProgram,
              place,
              programBody(hostProgram, { kind: 'help', text: help, stream: 'stdout', code: 0 }),
              tools,
            )
            if (pacman) env.stub('pacman', answers ?? [])

            const state = await stateFor(service(), hostProgram)

            expect(state).toMatchObject({ installed: true, ...expectedSource(place, tools) })
            expect(hostProgramOrigin(state)).toBe(expectedOrigin(place, tools))
            if (expectedSource(place, tools).version === undefined) {
              expect(state.version).toBeUndefined()
            }
            // A program in the Nix store is never asked of pacman
            const queried = env.calls('pacman').map(([query]) => query)
            if (place.kind === 'nix-profile' || place.kind === 'nix-system') {
              expect(queried).not.toContain('-Qo')
            }
          },
        ),
        params(40),
      )
    },
    timeout(30_000),
  )
})

// ── How it is updated, and what is never installed over ────────────────────

const MACHINE_OS = {
  arch: 'NAME="Omarchy"\nPRETTY_NAME="Omarchy"\nID=omarchy\nID_LIKE=arch\n',
  ubuntu: 'NAME="Ubuntu"\nPRETTY_NAME="Ubuntu 24.04 LTS"\nID=ubuntu\nID_LIKE=debian\n',
  nixos: 'NAME=NixOS\nPRETTY_NAME="NixOS 25.11 (Xantusia)"\nID=nixos\n',
} as const
type MachineOs = keyof typeof MACHINE_OS

/** One machine: its distribution, tools, packages, and the host program's program if it has one. */
interface Machine {
  hostProgram: HostProgram
  distro: MachineOs
  tools: Tool[]
  repoHasPackage: boolean
  /** The packages pacman lists as installed, from the host program's builds and conflicts. */
  installed: string[]
  /** The host program's packages another installed package provides. */
  provided: string[]
  program?: { place: Origin; state: 'unusable' | 'broken' }
}

const packageNames = (hostProgram: HostProgram) => [
  ...new Set([
    ...[hostProgram.packages.pacman, hostProgram.packages.aur]
      .filter((name): name is string => Boolean(name))
      .flatMap(builds),
    ...(hostProgram.conflicts ?? []),
  ]),
]
const ownPackages = (hostProgram: HostProgram) => [
  ...new Set(
    [hostProgram.packages.pacman, hostProgram.packages.aur].filter((name): name is string =>
      Boolean(name),
    ),
  ),
]

const anyMachine: fc.Arbitrary<Machine> = fc.constantFrom(...HOST_PROGRAMS).chain((hostProgram) =>
  fc.record({
    hostProgram: fc.constant(hostProgram),
    distro: fc.constantFrom<MachineOs>('arch', 'ubuntu', 'nixos'),
    tools: fc.subarray([...TOOLS]),
    repoHasPackage: fc.boolean(),
    installed: fc.subarray(packageNames(hostProgram)),
    provided: fc.subarray(ownPackages(hostProgram)),
    program: fc.option(
      fc.record({
        place: origin(hostProgram),
        state: fc.constantFrom('unusable' as const, 'broken' as const),
      }),
      { nil: undefined },
    ),
  }),
)

// pacman for `m`: its sync database, the installed packages and what they provide.
// Every other query fails as an unanswered stub does
const pacmanAnswers = (m: Machine, owner: readonly StubAnswer[]): StubAnswer[] => {
  const names = packageNames(m.hostProgram)
  const own = ownPackages(m.hostProgram)
  return [
    ...owner,
    ...(m.hostProgram.packages.pacman
      ? [{ args: `-Si ${m.hostProgram.packages.pacman}`, exitCode: m.repoHasPackage ? 0 : 1 }]
      : []),
    {
      args: `-Qq ${names.join(' ')}`,
      stdout: m.installed.map((name) => `${name}\n`).join(''),
      stderr: names
        .filter((name) => !m.installed.includes(name))
        .map((name) => `error: package '${name}' was not found\n`)
        .join(''),
      exitCode: m.installed.length === names.length ? 0 : 1,
    },
    ...own.map((name) =>
      m.provided.includes(name)
        ? { args: `-T ${name}`, exitCode: 0 }
        : { args: `-T ${name}`, stdout: `${name}\n`, exitCode: 127 },
    ),
  ]
}

type Choice = { route: InstallRoute } | { unsupported: RegExp }

const listed = (names: readonly string[]) =>
  names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * The rule, said again. A program on PATH is updated through the package that holds it:
 * pacman reinstalls a repository package, the AUR helper rebuilds an AUR one, and nix
 * reinstalls one in the user's own profile; a file no package owns, or a Nix package
 * from a system configuration, has no route. A missing host program gets the distribution's
 * route, refused when pacman shows another build installed, or a package that provides it.
 */
const expectedChoice = (m: Machine): Choice => {
  const has = (tool: Tool) => m.tools.includes(tool)
  const { hostProgram } = m
  const helper = (['paru', 'yay'] as const).find(has)
  if (m.program) {
    const source = expectedSource(m.program.place, m.tools).source
    if (source.kind === 'path') return { unsupported: /was not installed by a package manager/ }
    const name = 'package' in source ? source.package : ''
    if (source.kind === 'pacman') {
      return has('pkexec')
        ? { route: { method: 'pacman', tool: 'pacman', package: name, elevated: true } }
        : { unsupported: /pkexec is not installed/ }
    }
    if (source.kind === 'aur') {
      if (!helper) return { unsupported: /was built from the AUR\. Install paru or yay/ }
      return has('pkexec')
        ? { route: { method: 'aur', tool: helper, package: name, elevated: true } }
        : { unsupported: /pkexec is not installed/ }
    }
    if (m.program.place.kind === 'nix-system') {
      return { unsupported: /in your system or Home Manager configuration\. Update it there\./ }
    }
    return has('nix') && name === hostProgram.packages.nix
      ? { route: { method: 'nix', tool: 'nix', package: name, elevated: false } }
      : { unsupported: /in your profile\. Update it with `nix profile upgrade`/ }
  }

  const nix: InstallRoute | undefined =
    hostProgram.packages.nix && has('nix')
      ? { method: 'nix', tool: 'nix', package: hostProgram.packages.nix, elevated: false }
      : undefined
  let route: InstallRoute | undefined
  if (m.distro === 'nixos') {
    if (!nix) return { unsupported: /to your NixOS configuration/ }
    route = nix
  } else if (m.distro === 'arch' && has('pacman')) {
    if (has('pkexec') && hostProgram.packages.pacman && m.repoHasPackage) {
      route = {
        method: 'pacman',
        tool: 'pacman',
        package: hostProgram.packages.pacman,
        elevated: true,
      }
    } else if (has('pkexec') && hostProgram.packages.aur && helper) {
      route = { method: 'aur', tool: helper, package: hostProgram.packages.aur, elevated: true }
    } else if (nix) route = nix
    else return { unsupported: has('pkexec') ? /No AUR helper found|has no package for/ : /pkexec/ }
  } else {
    if (!nix) return { unsupported: /has no package for .*install Nix and try again/ }
    route = nix
  }

  // pacman's lists are read only where pacman is
  const installed = has('pacman') ? m.installed : []
  const provided = has('pacman') ? m.provided : []
  const others = installed.filter((name) => route.method === 'nix' || name !== route.package)
  if (others.length > 0) {
    return {
      unsupported: new RegExp(
        `^${escape(listed(others))} (is|are) installed and holds? another build of ${escape(hostProgram.label)}, so the app will not install ${escape(route.package)} over`,
      ),
    }
  }
  if (
    route.method !== 'nix' &&
    provided.includes(route.package) &&
    !installed.includes(route.package)
  ) {
    return {
      unsupported: new RegExp(`^An installed package already provides ${escape(route.package)}`),
    }
  }
  return { route }
}

// The newest required flag, which an older build lacks
const NEWEST_FLAG = new Map<HostProgram, string>([
  [PACKAGED_ENGINE, '--disable-particles'],
  [AWWW_HOST_PROGRAM, '--namespace'],
])
const newestFlag = (hostProgram: HostProgram) => NEWEST_FLAG.get(hostProgram) ?? ''
/** The real help without its newest required flag: an older build. */
const OLD_HELP = (hostProgram: HostProgram) =>
  (HELP_OF.get(hostProgram) ?? '').replaceAll(
    new RegExp(`(?<=^|[\\s,\\[(|])${escape(newestFlag(hostProgram))}(?=[\\s,=<\\[\\])|]|$)`, 'gm'),
    '',
  )

describe('the install route for a program already there, or another build', () => {
  beforeEach(prepareMachine)

  it(
    'updates the package that holds a broken or unusable program, and never installs over another build',
    async () => {
      await fc.assert(
        fc.asyncProperty(anyMachine, async (m) => {
          clearMachine()
          setOs(MACHINE_OS[m.distro])
          for (const tool of TOOLS) {
            if (!m.tools.includes(tool)) fs.rmSync(path.join(BIN, tool), { force: true })
          }
          for (const tool of TOOLS)
            if (m.tools.includes(tool) && tool !== 'pacman') env.stub(tool, [])
          const owner: StubAnswer[] = m.program
            ? install(
                m.hostProgram,
                m.program.place,
                programBody(
                  m.hostProgram,
                  m.program.state === 'broken'
                    ? { kind: 'broken' }
                    : { kind: 'help', text: OLD_HELP(m.hostProgram), stream: 'stdout', code: 0 },
                ),
                m.tools,
              )
            : []
          if (m.tools.includes('pacman')) env.stub('pacman', pacmanAnswers(m, owner))

          const state = await stateFor(service(), m.hostProgram)
          const expected = expectedChoice(m)

          expect(state.installed).toBe(m.program !== undefined)
          if (m.program?.state === 'unusable') expect(state.unusable).toEqual(expect.any(String))
          if (m.program?.state === 'broken') expect(state.broken).toBe(LOADER_ERROR)
          if ('route' in expected) {
            expect(state.route).toEqual(expected.route)
            expect(state.unsupported).toBeUndefined()
          } else {
            expect(state.route).toBeUndefined()
            expect(state.unsupported).toMatch(expected.unsupported)
          }
          // The provider's one button in Settings and the problem beside its name
          const snapshot: ProviderSnapshot = {
            id: 'steam',
            built: { status: { state: 'ready' }, wallpaperCount: 0 },
            hostPrograms: [{ kind: 'wallpaper-engine', hostProgram: m.hostProgram, ...state }],
          }
          expect(providerSetup(snapshot)).toEqual(
            'route' in expected
              ? {
                  kind: m.program ? 'reinstall' : 'install',
                  hostProgram: m.hostProgram,
                  route: expected.route,
                  ...(m.program?.state === 'unusable' && { update: true }),
                }
              : { kind: 'manual', hostProgram: m.hostProgram, reason: state.unsupported },
          )
          expect(providerProblem(snapshot)).toBe(
            !m.program
              ? `${m.hostProgram.label} is not installed`
              : m.program.state === 'broken'
                ? `${m.hostProgram.label} does not start: ${LOADER_ERROR}`
                : unusableMessage(m.hostProgram, [newestFlag(m.hostProgram)]),
          )
          // Looking only reads: no installer, helper or password prompt runs
          for (const tool of ['paru', 'yay', 'nix', 'pkexec'] as const) {
            expect(env.calls(tool)).toEqual([])
          }
          for (const [query] of env.calls('pacman')) {
            expect(['-Si', '-Qo', '-Qmq', '-Qq', '-T']).toContain(query)
          }
        }),
        params(80),
      )
    },
    timeout(60_000),
  )
})

// ── Installing over what is there ──────────────────────────────────────────

const installsProgram = (hostProgram: HostProgram, help: string) => {
  const file = path.join(BIN, hostProgram.command)
  const body = programBody(hostProgram, { kind: 'help', text: help, stream: 'stdout', code: 0 })
  return [
    `printf '%s\\n' '#!/usr/bin/env bash' ${quote(body)} > ${quote(file)}`,
    `${CHMOD} 755 ${quote(file)}`,
  ].join('\n')
}
const settledFor = (hostPrograms: HostPrograms, hostProgram: HostProgram) =>
  waitFor(
    () => stateFor(hostPrograms, hostProgram),
    (state) => state.install?.state !== 'running',
    { timeoutMs: timeout(5000) },
  )

describe('installing over a version the app cannot use', () => {
  beforeEach(prepareMachine)

  const engine = PACKAGED_ENGINE
  const pkg = 'linux-wallpaperengine-git'
  const file = path.join(REAL_BIN, engine.command)
  const fromAur = [
    { args: `-Qo ${file}`, stdout: `${file} is owned by ${pkg} r1400.abcdef0-1\n` },
    { args: `-Qmq ${pkg}`, stdout: `${pkg}\n` },
  ]

  it('rebuilds the AUR package that holds an unusable version, as a reinstall', async () => {
    writeFile(
      path.join(BIN, engine.command),
      programBody(engine, { kind: 'help', text: OLD_HELP(engine), stream: 'stdout', code: 0 }),
    )
    env.stub('pacman', [...fromAur, { exitCode: 1 }])
    env.stub('yay', [{ script: installsProgram(engine, HOST_PROGRAM_HELP.engine) }])
    env.stub('pkexec', [])
    fs.rmSync(path.join(BIN, 'paru'), { force: true })
    const hostPrograms = service()
    expect(await stateFor(hostPrograms, engine)).toMatchObject({
      unusable: unusableMessage(engine, ['--disable-particles']),
      route: { method: 'aur', tool: 'yay', package: pkg },
    })

    // Install, not only reinstall, is allowed for a version the app cannot use
    expect(
      await Effect.runPromise(hostPrograms.mutate({ kind: 'install', hostProgram: engine })),
    ).toEqual({
      success: true,
    })
    expect(await settledFor(hostPrograms, engine)).toEqual({
      installed: true,
      source: { kind: 'aur', package: pkg },
      version: 'r1400.abcdef0',
      accepts: ENGINE_ACCEPTS,
    })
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
        pkg,
      ],
    ])
    expect(env.calls('pkexec')).toEqual([])
  })

  it('fails an install that leaves a version the app cannot use', async () => {
    writeFile(
      path.join(BIN, engine.command),
      programBody(engine, { kind: 'help', text: OLD_HELP(engine), stream: 'stdout', code: 0 }),
    )
    env.stub('pacman', [...fromAur, { exitCode: 1 }])
    env.stub('yay', [{ script: installsProgram(engine, `${OLD_HELP(engine)}# rebuilt\n`) }])
    env.stub('pkexec', [])
    fs.rmSync(path.join(BIN, 'paru'), { force: true })
    const hostPrograms = service()

    await Effect.runPromise(hostPrograms.mutate({ kind: 'reinstall', hostProgram: engine }))

    expect((await settledFor(hostPrograms, engine)).install).toMatchObject({
      state: 'failed',
      error: `linux-wallpaperengine was installed, but the app cannot use it. ${unusableMessage(engine, ['--disable-particles'])}`,
    })
  })

  it('refuses to install awww while swww, which it replaces, is installed', async () => {
    const m: Machine = {
      hostProgram: AWWW_HOST_PROGRAM,
      distro: 'arch',
      tools: ['pacman', 'yay', 'pkexec'],
      repoHasPackage: true,
      installed: ['swww'],
      provided: ['awww'],
    }
    env.stub('pacman', pacmanAnswers(m, []))
    env.stub('pkexec', [])

    expect(
      await Effect.runPromise(
        service().mutate({ kind: 'install', hostProgram: AWWW_HOST_PROGRAM }),
      ),
    ).toEqual({
      success: false,
      error:
        'swww is installed and holds another build of awww, so the app will not install awww over it. Remove swww first, or install awww yourself.',
    })
    expect(env.calls('pkexec')).toEqual([])
    expect(env.calls('yay')).toEqual([])
  })
})

// ── swaybg, the image host program (ADR 0010) ────────────────────────────────────
//
// The route it is installed by on each distribution, an install through pkexec with
// apt-get or dnf, and a swaybg already on PATH that dpkg or rpm owns, which is
// updated through its own package manager. apt-get, dnf, dpkg-query and rpm are
// guarded stubs too; a fake installer writes the swaybg it installs.

const SWAYBG = path.join(BIN, 'swaybg')
const REAL_SWAYBG = path.join(fs.realpathSync(BIN), 'swaybg')
const IMAGE_TOOLS = [
  'pacman',
  'paru',
  'apt-get',
  'dnf',
  'dpkg-query',
  'rpm',
  'nix',
  'pkexec',
] as const
type ImageTool = (typeof IMAGE_TOOLS)[number]
const SWAYBG_FLAGS = IMAGE_HOST_PROGRAM.requires?.flags ?? []

const SWAYBG_HEALTHY = `${printText(HOST_PROGRAM_HELP.swaybg)}\nexit 0`
const SWAYBG_BROKEN =
  'echo "swaybg: error while loading shared libraries: libcairo.so.2: cannot open shared object file: No such file or directory" >&2; exit 127'
// A swaybg whose help lacks `missing`, as an unrelated `swaybg` on PATH would
const lacking = (missing: readonly string[]) =>
  `${printText(
    HOST_PROGRAM_HELP.swaybgArgNames
      .split('\n')
      .filter((line) => !missing.some((flag) => line.includes(`${flag} `)))
      .join('\n'),
  )}\nexit 0`

const resetSwaybg = () => {
  clearCalls()
  writeSwaybg(null)
}
const writeSwaybg = (body: string | null) => {
  fs.rmSync(SWAYBG, { force: true })
  if (body !== null) fs.writeFileSync(SWAYBG, `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 })
}
/** Bash that installsSwaybg a swaybg running `body`, as a package manager would. */
const installsSwaybg = (body: string) =>
  [
    `printf '%s\\n' '#!/usr/bin/env bash' ${quote(body)} > ${quote(SWAYBG)}`,
    `${CHMOD} 755 ${quote(SWAYBG)}`,
  ].join('\n')

// The tools this machine has: each present one is a stub, each absent one is gone from PATH
const setImageTools = (present: Partial<Record<ImageTool, readonly StubAnswer[]>>) => {
  for (const tool of IMAGE_TOOLS) {
    const answers = present[tool]
    if (answers) env.stub(tool, answers)
    else fs.rmSync(path.join(BIN, tool), { force: true })
  }
}
const swaybgState = async (hostPrograms: HostPrograms): Promise<HostProgramState> => {
  const state = (await Effect.runPromise(hostPrograms.query([IMAGE_HOST_PROGRAM]))).get('swaybg')
  if (!state) throw new Error('no state for swaybg')
  return state
}
const swaybgSettled = (hostPrograms: HostPrograms) =>
  waitFor(
    () => swaybgState(hostPrograms),
    (state) => state.install?.state !== 'running',
    { timeoutMs: timeout(5000) },
  )

// What dpkg and rpm answer about the swaybg on PATH, when `owner` holds it
const dpkgOwns = (version: string): StubAnswer[] => [
  { args: '-L swaybg', stdout: `/.\n/usr\n${REAL_SWAYBG}\n/usr/share/man/man1/swaybg.1.gz\n` },
  { args: '-W -f=${Version} swaybg', stdout: version },
]
const rpmOwns = (version: string): StubAnswer[] => [{ stdout: `swaybg ${version}\n` }]
const NOT_OWNED = {
  'dpkg-query': [
    { args: '-L swaybg', stderr: "dpkg-query: package 'swaybg' is not installed\n", exitCode: 1 },
  ],
  rpm: [{ stdout: `file ${REAL_SWAYBG} is not owned by any package\n`, exitCode: 1 }],
} satisfies Partial<Record<ImageTool, StubAnswer[]>>

// ── The route on each distribution ─────────────────────────────────────────

const IMAGE_DISTROS = [
  { id: 'arch', like: '', name: 'Arch Linux', family: 'arch' },
  { id: 'omarchy', like: 'arch', name: 'Omarchy', family: 'arch' },
  { id: 'debian', like: '', name: 'Debian GNU/Linux 12 (bookworm)', family: 'debian' },
  { id: 'ubuntu', like: 'debian', name: 'Ubuntu 24.04.1 LTS', family: 'debian' },
  { id: 'linuxmint', like: 'ubuntu debian', name: 'Linux Mint 22', family: 'debian' },
  { id: 'fedora', like: '', name: 'Fedora Linux 42 (Workstation Edition)', family: 'fedora' },
  {
    id: 'opensuse-tumbleweed',
    like: 'opensuse suse',
    name: 'openSUSE Tumbleweed',
    family: 'other',
  },
  { id: 'nixos', like: '', name: 'NixOS 25.11 (Xantusia)', family: 'nixos' },
] as const
type ImageDistro = (typeof IMAGE_DISTROS)[number]

const osText = (distro: ImageDistro, mark: string) =>
  [
    `NAME=${mark}${distro.name}${mark}`,
    `PRETTY_NAME=${mark}${distro.name}${mark}`,
    `ID=${mark}${distro.id}${mark}`,
    ...(distro.like ? [`ID_LIKE=${mark}${distro.like}${mark}`] : []),
  ].join('\n') + '\n'

const IMAGE_INSTALL_TOOLS = ['pacman', 'paru', 'apt-get', 'dnf', 'nix', 'pkexec'] as const

/**
 * The rule for swaybg, which has a package in pacman's extra, Debian, Ubuntu,
 * Fedora and nixpkgs, and none in the AUR: NixOS takes Nix; Arch takes pacman with
 * pkexec when a repository has swaybg; Debian and Ubuntu take apt-get, Fedora dnf,
 * both with pkexec; anything else, or a machine without those, takes Nix when it is
 * there. An AUR helper is never used.
 */
const expectedImageRoute = (
  distro: ImageDistro,
  tools: readonly string[],
  repoHasPackage: boolean,
): Pick<InstallRoute, 'method' | 'tool'> | undefined => {
  const has = (tool: string) => tools.includes(tool)
  const nix = has('nix') ? ({ method: 'nix', tool: 'nix' } as const) : undefined
  if (distro.family === 'nixos') return nix
  if (has('pkexec')) {
    if (distro.family === 'arch' && has('pacman') && repoHasPackage)
      return { method: 'pacman', tool: 'pacman' }
    if (distro.family === 'debian' && has('apt-get')) return { method: 'apt', tool: 'apt-get' }
    if (distro.family === 'fedora' && has('dnf')) return { method: 'dnf', tool: 'dnf' }
  }
  return nix
}

describe('the route swaybg is installed by', () => {
  beforeEach(resetSwaybg)

  it(
    'is the one the rule gives for any distribution and set of tools, and looking runs no installer',
    async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.constantFrom(...IMAGE_DISTROS),
          fc.constantFrom('', '"', "'"),
          fc.subarray([...IMAGE_INSTALL_TOOLS]),
          fc.boolean(),
          async (distro, mark, tools, repoHasPackage) => {
            clearCalls()
            setOs(osText(distro, mark))
            setImageTools(
              Object.fromEntries(
                tools.map((tool) => [
                  tool,
                  tool === 'pacman'
                    ? [{ args: '-Si swaybg', exitCode: repoHasPackage ? 0 : 1 }]
                    : [],
                ]),
              ),
            )

            const state = await swaybgState(service())
            const expected = expectedImageRoute(distro, tools, repoHasPackage)

            expect(state.installed).toBe(false)
            if (expected) {
              expect(state.route).toEqual({
                ...expected,
                package: 'swaybg',
                elevated: expected.method !== 'nix',
              })
              expect(state.unsupported).toBeUndefined()
            } else {
              expect(state.route).toBeUndefined()
              expect(state.unsupported).toEqual(expect.any(String))
            }
            // Looking never installsSwaybg, elevates or builds anything
            for (const tool of ['pkexec', 'apt-get', 'dnf', 'nix', 'paru'] as const) {
              expect({ tool, calls: env.calls(tool) }).toEqual({ tool, calls: [] })
            }
            for (const call of env.calls('pacman')) expect(call[0]).toMatch(/^-(Si|Qq|T|Qo)$/)
          },
        ),
        params(40),
      )
    },
    timeout(30_000),
  )

  it('says why, naming the distribution, when it has none there', async () => {
    setOs(osText(IMAGE_DISTROS[3], '"'))
    setImageTools({ 'apt-get': [] })
    expect((await swaybgState(service())).unsupported).toBe(
      'swaybg has no package for Ubuntu 24.04.1 LTS. Build it from source, or install Nix and try again.',
    )
  })
})

// ── Installing with apt-get or dnf ─────────────────────────────────────────

// What apt-get and dnf write, line by line, with the phase each one names
const APT_LINES = [
  ['Reading package lists...', 'resolving'],
  ['Building dependency tree...', 'resolving'],
  [
    'Get:1 http://deb.debian.org/debian bookworm/main amd64 swaybg amd64 1.2-1 [16.6 kB]',
    'downloading',
  ],
  ['Fetched 16.6 kB in 0s (120 kB/s)', 'downloading'],
  ['Unpacking swaybg (1.2-1) ...', 'installing'],
  ['Setting up swaybg (1.2-1) ...', 'installing'],
  ['Processing triggers for man-db (2.11.2-2) ...', null],
] as const
const DNF_LINES = [
  ['Dependencies resolved.', 'resolving'],
  ['Downloading Packages:', 'downloading'],
  ['swaybg-1.2.1-1.fc42.x86_64.rpm           31 kB/s |  20 kB     00:00', null],
  ['Running transaction check', 'installing'],
  ['Running transaction', 'installing'],
  ['  Installing       : swaybg-1.2.1-1.fc42.x86_64      1/1', null],
  ['Complete!', null],
] as const

const IMAGE_METHODS = {
  apt: {
    distro: IMAGE_DISTROS[3],
    tool: 'apt-get',
    lines: APT_LINES,
    args: (reinstall: boolean) => [
      'env',
      'DEBIAN_FRONTEND=noninteractive',
      'apt-get',
      'install',
      '-y',
      ...(reinstall ? ['--reinstall'] : []),
      'swaybg',
    ],
    owner: (version: string) => ({ 'dpkg-query': dpkgOwns(version), rpm: [] }),
    failure: { line: 'E: Unable to locate package swaybg', code: 100 },
  },
  dnf: {
    distro: IMAGE_DISTROS[5],
    tool: 'dnf',
    lines: DNF_LINES,
    args: (reinstall: boolean) => ['dnf', reinstall ? 'reinstall' : 'install', '-y', 'swaybg'],
    owner: (version: string) => ({ 'dpkg-query': [], rpm: rpmOwns(version) }),
    failure: { line: 'Error: Unable to find a match: swaybg', code: 1 },
  },
} as const

describe('installing swaybg with apt-get or dnf', () => {
  beforeEach(resetSwaybg)

  it(
    'runs it through pkexec only, reads its phase, and ends with swaybg from that package, or why it failed',
    async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.constantFrom('apt', 'dnf'),
          fc.boolean(),
          fc.boolean(),
          fc.nat(12),
          async (name, fails, reinstall, take) => {
            const method = IMAGE_METHODS[name]
            clearCalls()
            setOs(osText(method.distro, '"'))
            const lines = method.lines.slice(0, take % (method.lines.length + 1))
            const output = [...lines.map(([line]) => line), ...(fails ? [method.failure.line] : [])]
            const version = name === 'apt' ? '1.2-1' : '1.2.1'
            const owner = method.owner(version)
            writeSwaybg(reinstall ? SWAYBG_BROKEN : null)
            setImageTools({
              [method.tool]: [],
              pkexec: [
                {
                  args: method.args(reinstall).join(' '),
                  stdout: output.length > 0 ? `${output.join('\n')}\n` : '',
                  ...(fails
                    ? { exitCode: method.failure.code }
                    : { script: installsSwaybg(SWAYBG_HEALTHY), exitCode: 0 }),
                },
              ],
              // Who owns the swaybg on PATH, once there is one
              'dpkg-query': reinstall || !fails ? owner['dpkg-query'] : NOT_OWNED['dpkg-query'],
              rpm: reinstall || !fails ? owner.rpm : NOT_OWNED.rpm,
            })
            const hostPrograms = service()
            const before = await swaybgState(hostPrograms)
            if (reinstall) {
              expect(before).toMatchObject({
                installed: true,
                source: { kind: name, package: 'swaybg' },
                broken: expect.stringContaining('libcairo.so.2'),
                route: { method: name, tool: method.tool, package: 'swaybg', elevated: true },
              })
            } else {
              expect(before.route).toEqual({
                method: name,
                tool: method.tool,
                package: 'swaybg',
                elevated: true,
              })
            }

            expect(
              await Effect.runPromise(
                hostPrograms.mutate({
                  kind: reinstall ? 'reinstall' : 'install',
                  hostProgram: IMAGE_HOST_PROGRAM,
                }),
              ),
            ).toEqual({ success: true })
            const after = await swaybgSettled(hostPrograms)

            // The package manager runs once, under pkexec, and never on its own
            expect(env.calls('pkexec')).toEqual([method.args(reinstall)])
            expect(env.calls(method.tool)).toEqual([])
            if (fails) {
              const phase = lines.map(([, named]) => named).findLast((named) => named !== null)
              expect(after.install).toMatchObject({
                state: 'failed',
                phase: phase ?? 'starting',
                // Each line as written, without its indent
                output: output.map((line) => line.trim()),
                error: `${method.tool} exited with code ${method.failure.code}: ${method.failure.line}`,
              })
            } else {
              expect(after).toEqual({
                installed: true,
                source: { kind: name, package: 'swaybg' },
                version,
              })
            }
          },
        ),
        params(16),
      )
    },
    timeout(30_000),
  )
})

// ── A swaybg already on PATH ────────────────────────────────────────────────

const onPath = fc.record({
  owner: fc.constantFrom('apt', 'dnf', 'none'),
  help: fc.oneof(
    fc.constant({ kind: 'healthy' as const, missing: [] as string[] }),
    fc.constant({ kind: 'broken' as const, missing: [] as string[] }),
    fc
      .subarray([...SWAYBG_FLAGS], { minLength: 1 })
      .map((missing) => ({ kind: 'unusable' as const, missing })),
  ),
  tools: fc.subarray(['apt-get', 'dnf', 'pkexec'] as const),
  distro: fc.constantFrom(IMAGE_DISTROS[2], IMAGE_DISTROS[3], IMAGE_DISTROS[5]),
  version: fc.stringMatching(/^[0-9]\.[0-9]{1,2}(\.[0-9])?(-[0-9])?$/),
})

describe('a swaybg already on PATH', () => {
  beforeEach(resetSwaybg)

  it(
    'is read as the dpkg or rpm package that owns it, and a broken or unusable one is updated through that package',
    async () => {
      await fc.assert(
        fc.asyncProperty(onPath, async ({ owner, help, tools, distro, version }) => {
          clearCalls()
          setOs(osText(distro, ''))
          writeSwaybg(
            help.kind === 'healthy'
              ? SWAYBG_HEALTHY
              : help.kind === 'broken'
                ? SWAYBG_BROKEN
                : lacking(help.missing),
          )
          setImageTools({
            ...Object.fromEntries(tools.map((tool) => [tool, []])),
            'dpkg-query': owner === 'apt' ? dpkgOwns(version) : NOT_OWNED['dpkg-query'],
            rpm: owner === 'dnf' ? rpmOwns(version) : NOT_OWNED.rpm,
          })

          const state = await swaybgState(service())

          const source = owner === 'none' ? { kind: 'path' } : { kind: owner, package: 'swaybg' }
          expect(state).toMatchObject({ installed: true, source })
          expect(state.version).toBe(owner === 'none' ? undefined : version)
          // What Settings shows beside swaybg, and whether its button says Update
          expect(hostProgramOrigin(state)).toBe(
            owner === 'none' ? 'not from a package' : `${version} · ${owner}`,
          )
          expect(needsUpdate(state)).toBe(help.kind === 'unusable')
          expect(Boolean(state.broken)).toBe(help.kind === 'broken')
          if (help.kind === 'unusable') {
            const named = SWAYBG_FLAGS.filter((flag) => help.missing.includes(flag))
            expect(state.unusable).toContain(named.join(', '))
          } else {
            expect(state.unusable).toBeUndefined()
          }
          // dpkg is asked about swaybg's own package only, never to search every package
          for (const call of env.calls('dpkg-query')) expect(call.at(-1)).toBe('swaybg')

          if (help.kind === 'healthy') {
            expect(state.route).toBeUndefined()
            expect(state.unsupported).toBeUndefined()
            return
          }
          const tool = owner === 'apt' ? 'apt-get' : 'dnf'
          if (owner !== 'none' && tools.includes(tool) && tools.includes('pkexec')) {
            expect(state.route).toEqual({ method: owner, tool, package: 'swaybg', elevated: true })
          } else {
            expect(state.route).toBeUndefined()
            expect(state.unsupported).toBe(
              owner === 'none'
                ? 'The swaybg on PATH was not installed by a package manager, so the app cannot update it. Update it the way you installed it, or remove it so the app can install swaybg.'
                : !tools.includes(tool)
                  ? `swaybg was installed with ${tool}, but ${tool} is not on PATH.`
                  : "polkit's pkexec is not installed, so the app cannot ask for your password to update swaybg.",
            )
          }
          expect(env.calls('pkexec')).toEqual([])
        }),
        params(40),
      )
    },
    timeout(30_000),
  )
})

// ── Our fork's release, downloaded by the app ───────────────────────────────

// A fork build script that answers --help and --version as our fork does
const forkBuild = (version: string, help: string = HOST_PROGRAM_HELP.engine) =>
  [
    `if [ "$*" = --help ]; then ${printText(help)}\nexit 0; fi`,
    `if [ "$*" = --version ]; then printf '%s\\n' ${quote(version)}; exit 0; fi`,
    'exit 1',
  ].join('\n')

describe('a host program downloaded from its release', () => {
  const engine = FORK_ENGINE
  const repo = engine.packages.release ?? ''
  const folder = releaseFolder(env.userData, engine)
  const current = path.join(folder, 'current', 'linux-wallpaperengine')
  // A build older than the app: its help lacks --playlist
  const OLD = `${printText(HOST_PROGRAM_HELP.engine.replaceAll('--playlist', '--playlisx'))}\nexit 0`
  let github: FakeReleases
  let savedPath: string | undefined

  const engineState = async (
    hostPrograms: HostPrograms,
    hostProgram: HostProgram = engine,
  ): Promise<HostProgramState> => {
    const state = (await Effect.runPromise(hostPrograms.query([hostProgram]))).get(engine.command)
    if (!state) throw new Error('no state for linux-wallpaperengine')
    return state
  }
  const installEnded = (hostPrograms: HostPrograms, hostProgram: HostProgram = engine) =>
    waitFor(
      () => engineState(hostPrograms, hostProgram),
      (state) => state.install?.state !== 'running',
      { timeoutMs: timeout(10_000) },
    )
  const downloaded = () => fs.readdirSync(folder).toSorted()
  // The downloaded build `tag` becomes one older than the app, as when the app starts passing a new flag
  const outdate = (tag: string) =>
    fs.writeFileSync(path.join(folder, tag, engine.command), `#!/usr/bin/env bash\n${OLD}\n`)

  beforeAll(async () => {
    savedPath = process.env.PATH
    // As main does
    process.env.PATH = withReleaseFolders(process.env.PATH, env.userData, [engine])
    github = await startFakeReleases()
  })
  afterAll(async () => {
    process.env.PATH = savedPath
    await github.close()
  })
  beforeEach(() => {
    fs.rmSync(folder, { recursive: true, force: true })
    setTools({ pacman: [{ exitCode: 1 }], yay: [], pkexec: [] })
    // No package owns the copy on PATH
    for (const tool of ['rpm', 'dpkg-query']) env.stub(tool, [{ exitCode: 1 }])
  })

  it('is the route on every distribution but NixOS, with no password and no package manager', async () => {
    await fc.assert(
      fc.asyncProperty(osRelease, async ({ distro, text }) => {
        setOs(text)
        const state = await engineState(service())
        if (distro.id === 'nixos') {
          expect(state.route).toBeUndefined()
          expect(state.unsupported).toContain('does not run on NixOS')
        } else {
          expect(state.route).toEqual({
            method: 'release',
            tool: 'github',
            package: repo,
            elevated: false,
          })
        }
      }),
      params(20),
    )
    // Choosing it downloads nothing
    expect(github.requests).toEqual([])
  })

  it('installs the latest release into the app folder, ahead of the copy on PATH, and keeps the one before on update', async () => {
    // An old build on PATH, which no package manager owns
    writeHostProgram(OLD)
    github.publish(repo, engine.command, { tag: 'v1.2.0' })
    const hostPrograms = service()
    const before = await engineState(hostPrograms)
    expect(before).toMatchObject({ installed: true, source: { kind: 'path' } })
    expect(before.unusable).toContain('--playlist')
    expect(providerSetup(steamWith(before))).toMatchObject({ kind: 'reinstall', update: true })

    expect(
      await Effect.runPromise(hostPrograms.mutate({ kind: 'install', hostProgram: engine })),
    ).toEqual({
      success: true,
    })
    const after = await installEnded(hostPrograms)

    expect(after.install).toBeUndefined()
    expect(after).toMatchObject({
      installed: true,
      source: { kind: 'release', package: repo },
      version: '1.2.0',
      accepts: ENGINE_ACCEPTS,
    })
    expect(after.unusable).toBeUndefined()
    expect(hostProgramOrigin(after)).toBe('1.2.0 · GitHub release')
    // Found first, so every spawn of the bare command runs it; the copy on PATH is left alone
    expect(await resolveHostCommand(engine.command)).toBe(current)
    expect(fs.readFileSync(HOST_PROGRAM, 'utf8')).toContain('--playlisx')
    expect(downloaded()).toEqual(['current', 'v1.2.0'])
    expect(fs.readlinkSync(path.join(folder, 'current'))).toBe('v1.2.0')
    for (const tool of ['yay', 'pkexec']) expect(env.calls(tool)).toEqual([])
    expect(env.calls('pacman').filter(([flag]) => flag === '-S')).toEqual([])

    // Once the app needs a flag a build lacks, an update keeps that build, which a
    // wallpaper may still run, and drops older ones
    for (const [old, tag] of [
      ['v1.2.0', 'v1.3.0'],
      ['v1.3.0', 'v1.4.0'],
    ]) {
      outdate(old)
      github.publish(repo, engine.command, { tag })
      const updater = service()
      expect(await engineState(updater)).toMatchObject({ unusable: expect.any(String) })
      expect(
        await Effect.runPromise(updater.mutate({ kind: 'install', hostProgram: engine })),
      ).toEqual({ success: true })
      expect(await installEnded(updater)).toMatchObject({ version: tag.slice(1) })
    }
    expect(downloaded()).toEqual(['current', 'v1.3.0', 'v1.4.0'])
  })

  it('updates a working download once the app ships with a newer release of the fork', async () => {
    github.publish(repo, engine.command, { tag: 'v1.2.0' })
    const hostPrograms = service()
    await Effect.runPromise(hostPrograms.mutate({ kind: 'install', hostProgram: engine }))
    expect(await installEnded(hostPrograms)).toMatchObject({ version: '1.2.0' })
    github.publish(repo, engine.command, { tag: 'v1.3.0' })
    // The app still on 1.2.0 has nothing to update
    expect((await engineState(service())).unusable).toBeUndefined()

    // The next app release names 1.3.0, the fork's latest
    const shipped: HostProgram = { ...engine, requires: { ...requires(engine), since: '1.3.0' } }
    const updater = service()
    const stale = await engineState(updater, shipped)
    expect(stale).toMatchObject({
      installed: true,
      version: '1.2.0',
      unusable:
        'This version of linux-wallpaperengine is too old for this version of the app: 1.2.0 is installed, 1.3.0 or later is needed.',
    })
    expect(providerSetup(steamWith(stale))).toMatchObject({ kind: 'reinstall', update: true })
    expect(
      await Effect.runPromise(updater.mutate({ kind: 'install', hostProgram: shipped })),
    ).toEqual({
      success: true,
    })
    const updated = await installEnded(updater, shipped)
    expect(updated.install).toBeUndefined()
    expect(updated).toMatchObject({ version: '1.3.0' })
    expect(updated.unusable).toBeUndefined()
    expect(downloaded()).toEqual(['current', 'v1.2.0', 'v1.3.0'])
  })

  it('runs a downloaded build ahead of a working copy on PATH, and the copy on PATH once it is gone', async () => {
    github.publish(repo, engine.command, { tag: 'v2.0.0' })
    const hostPrograms = service()
    await Effect.runPromise(hostPrograms.mutate({ kind: 'install', hostProgram: engine }))
    expect(await installEnded(hostPrograms)).toMatchObject({ version: '2.0.0' })

    writeHostProgram(HEALTHY)
    expect(await engineState(service())).toMatchObject({
      installed: true,
      source: { kind: 'release', package: repo },
      version: '2.0.0',
    })
    expect(await resolveHostCommand(engine.command)).toBe(current)
    // Installed and usable: there is nothing to install
    expect(
      await Effect.runPromise(service().mutate({ kind: 'install', hostProgram: engine })),
    ).toEqual({
      success: false,
      error: 'linux-wallpaperengine is already installed.',
    })

    fs.rmSync(folder, { recursive: true })
    expect(await engineState(service())).toMatchObject({
      installed: true,
      source: { kind: 'path' },
    })
    expect(await resolveHostCommand(engine.command)).toBe(HOST_PROGRAM)
  })

  it('fails, leaving the build that was there, when the release cannot be used', async () => {
    github.publish(repo, engine.command, { tag: 'v1.2.0' })
    const hostPrograms = service()
    await Effect.runPromise(hostPrograms.mutate({ kind: 'install', hostProgram: engine }))
    await installEnded(hostPrograms)
    // The app now needs a flag that build lacks, so it offers an update
    outdate('v1.2.0')
    expect(providerSetup(steamWith(await engineState(service())))).toMatchObject({
      kind: 'reinstall',
      update: true,
    })

    const failures: [() => void, string][] = [
      [() => github.unpublish(repo), `${repo} has no release yet.`],
      [
        () => github.publish(repo, engine.command, { tag: 'v1.3.0', archive: false }),
        'has no build for x86_64 Linux',
      ],
      [
        () => github.publish(repo, engine.command, { tag: 'v1.3.0', checksum: 'missing' }),
        'has no checksum for linux-wallpaperengine-1.3.0-linux-x86_64.tar.gz',
      ],
      [
        () => github.publish(repo, engine.command, { tag: 'v1.3.0', checksum: 'wrong' }),
        'does not match its published checksum',
      ],
      [
        () => github.publish(repo, engine.command, { tag: 'v1.3.0' }, { body: BROKEN }),
        'does not start: error while loading shared libraries',
      ],
      [
        () => github.publish(repo, engine.command, { tag: 'v1.3.0' }, { body: OLD }),
        'cannot be used. This version of linux-wallpaperengine cannot be used',
      ],
      [
        () => github.publish(repo, 'something-else', { tag: 'v1.3.0' }),
        'has no build for x86_64 Linux',
      ],
      [
        () => github.publish(repo, engine.command, { tag: 'v1.1.0' }),
        'release is 1.1.0, older than the 1.2.0 this version of the app needs',
      ],
    ]
    for (const [publish, error] of failures) {
      publish()
      const attempt = service()
      expect(
        await Effect.runPromise(attempt.mutate({ kind: 'install', hostProgram: engine })),
      ).toEqual({ success: true })
      const state = await installEnded(attempt)
      expect(state.install).toMatchObject({
        state: 'failed',
        error: expect.stringContaining(error),
      })
      // The build from before still runs, and nothing half done is left
      expect(state).toMatchObject({ installed: true, version: '1.2.0' })
      expect(downloaded()).toEqual(['current', 'v1.2.0'])
    }
  })

  it('cancels a download, leaving nothing behind', async () => {
    github.publish(repo, engine.command, { tag: 'v1.2.0' })
    github.hold()
    const hostPrograms = service()
    await Effect.runPromise(hostPrograms.mutate({ kind: 'install', hostProgram: engine }))
    const downloading = await waitFor(
      () => engineState(hostPrograms),
      (state) => state.install?.phase === 'downloading' && (state.install.progress ?? 0) > 0,
    )
    expect(downloading.install).toMatchObject({ state: 'running', cancellable: true })

    expect(
      await Effect.runPromise(hostPrograms.mutate({ kind: 'cancel', hostProgram: engine })),
    ).toEqual({
      success: true,
    })
    const state = await installEnded(hostPrograms)
    github.release()

    expect(state).toMatchObject({ installed: false, install: { state: 'cancelled' } })
    expect(downloaded()).toEqual([])
  })

  it('catches an outdated fork build on PATH via --version and updates by downloading ahead of it', async () => {
    writeHostProgram(forkBuild('1.1.9'))
    github.publish(repo, engine.command, { tag: 'v1.2.0' })
    const hostPrograms = service()
    const before = await engineState(hostPrograms)

    expect(before).toMatchObject({
      installed: true,
      source: { kind: 'path' },
      version: '1.1.9',
      unusable:
        'This version of linux-wallpaperengine is too old for this version of the app: 1.1.9 is installed, 1.2.0 or later is needed.',
      route: { method: 'release', tool: 'github', package: repo, elevated: false },
    })
    expect(hostProgramOrigin(before)).toBe('1.1.9 · not from a package')
    expect(providerSetup(steamWith(before))).toMatchObject({ kind: 'reinstall', update: true })

    expect(
      await Effect.runPromise(hostPrograms.mutate({ kind: 'install', hostProgram: engine })),
    ).toEqual({
      success: true,
    })
    const after = await installEnded(hostPrograms)
    expect(after).toMatchObject({
      installed: true,
      source: { kind: 'release', package: repo },
      version: '1.2.0',
    })
    expect(after.unusable).toBeUndefined()
  })

  it('accepts a current fork build on PATH and catches an outdated packaged fork build', async () => {
    writeHostProgram(forkBuild('1.3.3'))
    const currentOnPath = await engineState(service())
    expect(currentOnPath).toMatchObject({
      installed: true,
      source: { kind: 'path' },
      version: '1.3.3',
    })
    expect(currentOnPath.unusable).toBeUndefined()
    expect(hostProgramOrigin(currentOnPath)).toBe('1.3.3 · not from a package')

    // A packaged fork build (e.g. AUR -git) older than requires.since is caught via --version
    writeHostProgram(forkBuild('1.1.9'))
    setTools({ pacman: ownedBy('aur', 'r1800.b5a38a6'), yay: [], pkexec: [] })
    const packagedFork = await engineState(service())
    expect(packagedFork).toMatchObject({
      installed: true,
      source: { kind: 'aur', package: PACKAGE },
      version: '1.1.9',
      unusable:
        'This version of linux-wallpaperengine is too old for this version of the app: 1.1.9 is installed, 1.2.0 or later is needed.',
    })
    expect(hostProgramOrigin(packagedFork)).toBe(`1.1.9 · AUR ${PACKAGE}`)
  })

  it('does not call upstream or non-fork distro packages outdated by their package version', async () => {
    // Upstream build from AUR with a low package version: caught by missing flags, never outdatedReason
    writeHostProgram(
      `if [ "$*" = --help ]; then ${printText(HOST_PROGRAM_HELP.engineUpstream)}\nexit 0; fi\necho "At least one background ID must be specified" >&2; exit 1`,
    )
    setTools({ pacman: ownedBy('aur', '0.1'), yay: [], pkexec: [] })
    const upstream = await engineState(service())
    expect(upstream).toMatchObject({
      installed: true,
      source: { kind: 'aur', package: PACKAGE },
      version: '0.1',
      unusable: expect.stringContaining('has no --headless, --frame-stream'),
    })

    // A distro build whose help passes flags but does not answer --version: not called outdated
    writeHostProgram(
      `if [ "$*" = --help ]; then ${printText(HOST_PROGRAM_HELP.engine)}\nexit 0; fi\nexit 1`,
    )
    setTools({ pacman: ownedBy('aur', '0.1'), yay: [], pkexec: [] })
    const unknownLine = await engineState(service())
    expect(unknownLine).toMatchObject({
      installed: true,
      source: { kind: 'aur', package: PACKAGE },
      version: '0.1',
    })
    expect(unknownLine.unusable).toBeUndefined()
  })
})

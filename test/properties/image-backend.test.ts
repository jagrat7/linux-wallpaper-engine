import * as fs from 'node:fs'
import * as path from 'node:path'
import fc from 'fast-check'
import { afterAll, beforeEach, describe, expect, it } from 'vite-plus/test'
import {
  IMAGE_BACKEND,
  WALLPAPER_ENGINE_BACKEND,
  type BackendState,
  type InstallRoute,
} from '@wallpaperx/contracts/provider'
import { BackendService } from '../../src/main/services/backends/backend'
import { bootApp } from '../helpers/app'
import { params, timeout } from '../helpers/arbitraries'
import { BACKEND_HELP, printText, waitFor, type StubAnswer } from '../helpers/fake-commands'
import { createTestEnv } from '../helpers/test-env'

// swaybg, the image backend (ADR 0010), through `BackendService.query` and `mutate`:
// the route it is installed by on each distribution, an install through pkexec with
// apt-get or dnf, and a swaybg already on PATH that dpkg or rpm owns, which is
// reinstalled through its own package manager. pacman, apt-get, dnf, dpkg-query, rpm,
// nix and pkexec are guarded stubs that fail until a test answers them; a fake
// installer writes the swaybg it installs. Nothing is ever installed.

const env = createTestEnv({ noBackend: true })
afterAll(() => env.dispose())

const BIN = env.bin.binDir
const SWAYBG = path.join(BIN, 'swaybg')
const REAL_SWAYBG = path.join(fs.realpathSync(BIN), 'swaybg')
const OS_RELEASE = path.join(env.root, 'os-release')
const TOOLS = ['pacman', 'paru', 'apt-get', 'dnf', 'dpkg-query', 'rpm', 'nix', 'pkexec'] as const
type Tool = (typeof TOOLS)[number]
const FLAGS = IMAGE_BACKEND.requires?.flags ?? []

// chmod is not on the sealed PATH, so a fake installer calls it by its full path
const CHMOD = ['/usr/bin/chmod', '/bin/chmod'].find((file) => fs.existsSync(file)) ?? 'chmod'
const quote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`

const HEALTHY = `${printText(BACKEND_HELP.swaybg)}\nexit 0`
const BROKEN =
  'echo "swaybg: error while loading shared libraries: libcairo.so.2: cannot open shared object file: No such file or directory" >&2; exit 127'
// A swaybg whose help lacks `missing`, as an unrelated `swaybg` on PATH would
const lacking = (missing: readonly string[]) =>
  `${printText(
    BACKEND_HELP.swaybgArgNames
      .split('\n')
      .filter((line) => !missing.some((flag) => line.includes(`${flag} `)))
      .join('\n'),
  )}\nexit 0`

const writeSwaybg = (body: string | null) => {
  fs.rmSync(SWAYBG, { force: true })
  if (body !== null) fs.writeFileSync(SWAYBG, `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 })
}
/** Bash that installs a swaybg running `body`, as a package manager would. */
const installs = (body: string) =>
  [
    `printf '%s\\n' '#!/usr/bin/env bash' ${quote(body)} > ${quote(SWAYBG)}`,
    `${CHMOD} 755 ${quote(SWAYBG)}`,
  ].join('\n')

// The tools this machine has: each present one is a stub, each absent one is gone from PATH
const setTools = (present: Partial<Record<Tool, readonly StubAnswer[]>>) => {
  for (const tool of TOOLS) {
    const answers = present[tool]
    if (answers) env.stub(tool, answers)
    else fs.rmSync(path.join(BIN, tool), { force: true })
  }
}
const setOs = (text: string) => fs.writeFileSync(OS_RELEASE, text)

const clearCalls = () => {
  for (const file of fs.readdirSync(env.bin.logDir)) {
    if (file.endsWith('.calls')) fs.rmSync(path.join(env.bin.logDir, file))
  }
}

const service = () => new BackendService({ osReleaseFile: OS_RELEASE, announce: () => {} })
const stateOf = async (backends: BackendService): Promise<BackendState> => {
  const state = (await backends.query([IMAGE_BACKEND])).get('swaybg')
  if (!state) throw new Error('no state for swaybg')
  return state
}
const settled = (backends: BackendService) =>
  waitFor(
    () => stateOf(backends),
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
} satisfies Partial<Record<Tool, StubAnswer[]>>

beforeEach(() => {
  clearCalls()
  writeSwaybg(null)
})

// ── The route on each distribution ─────────────────────────────────────────

const DISTROS = [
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
type Distro = (typeof DISTROS)[number]

const osText = (distro: Distro, mark: string) =>
  [
    `NAME=${mark}${distro.name}${mark}`,
    `PRETTY_NAME=${mark}${distro.name}${mark}`,
    `ID=${mark}${distro.id}${mark}`,
    ...(distro.like ? [`ID_LIKE=${mark}${distro.like}${mark}`] : []),
  ].join('\n') + '\n'

const INSTALL_TOOLS = ['pacman', 'paru', 'apt-get', 'dnf', 'nix', 'pkexec'] as const

/**
 * The rule for swaybg, which has a package in pacman's extra, Debian, Ubuntu,
 * Fedora and nixpkgs, and none in the AUR: NixOS takes Nix; Arch takes pacman with
 * pkexec when a repository has swaybg; Debian and Ubuntu take apt-get, Fedora dnf,
 * both with pkexec; anything else, or a machine without those, takes Nix when it is
 * there. An AUR helper is never used.
 */
const expectedRoute = (
  distro: Distro,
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
  it(
    'is the one the rule gives for any distribution and set of tools, and looking runs no installer',
    async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.constantFrom(...DISTROS),
          fc.constantFrom('', '"', "'"),
          fc.subarray([...INSTALL_TOOLS]),
          fc.boolean(),
          async (distro, mark, tools, repoHasPackage) => {
            clearCalls()
            setOs(osText(distro, mark))
            setTools(
              Object.fromEntries(
                tools.map((tool) => [
                  tool,
                  tool === 'pacman'
                    ? [{ args: '-Si swaybg', exitCode: repoHasPackage ? 0 : 1 }]
                    : [],
                ]),
              ),
            )

            const state = await stateOf(service())
            const expected = expectedRoute(distro, tools, repoHasPackage)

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
            // Looking never installs, elevates or builds anything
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
    setOs(osText(DISTROS[3], '"'))
    setTools({ 'apt-get': [] })
    expect((await stateOf(service())).unsupported).toBe(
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

const METHODS = {
  apt: {
    distro: DISTROS[3],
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
    distro: DISTROS[5],
    tool: 'dnf',
    lines: DNF_LINES,
    args: (reinstall: boolean) => ['dnf', reinstall ? 'reinstall' : 'install', '-y', 'swaybg'],
    owner: (version: string) => ({ 'dpkg-query': [], rpm: rpmOwns(version) }),
    failure: { line: 'Error: Unable to find a match: swaybg', code: 1 },
  },
} as const

describe('installing swaybg with apt-get or dnf', () => {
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
            const method = METHODS[name]
            clearCalls()
            setOs(osText(method.distro, '"'))
            const lines = method.lines.slice(0, take % (method.lines.length + 1))
            const output = [...lines.map(([line]) => line), ...(fails ? [method.failure.line] : [])]
            const version = name === 'apt' ? '1.2-1' : '1.2.1'
            const owner = method.owner(version)
            writeSwaybg(reinstall ? BROKEN : null)
            setTools({
              [method.tool]: [],
              pkexec: [
                {
                  args: method.args(reinstall).join(' '),
                  stdout: output.length > 0 ? `${output.join('\n')}\n` : '',
                  ...(fails
                    ? { exitCode: method.failure.code }
                    : { script: installs(HEALTHY), exitCode: 0 }),
                },
              ],
              // Who owns the swaybg on PATH, once there is one
              'dpkg-query': reinstall || !fails ? owner['dpkg-query'] : NOT_OWNED['dpkg-query'],
              rpm: reinstall || !fails ? owner.rpm : NOT_OWNED.rpm,
            })
            const backends = service()
            const before = await stateOf(backends)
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
              await backends.mutate({
                kind: reinstall ? 'reinstall' : 'install',
                backend: IMAGE_BACKEND,
              }),
            ).toEqual({ success: true })
            const after = await settled(backends)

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
      .subarray([...FLAGS], { minLength: 1 })
      .map((missing) => ({ kind: 'unusable' as const, missing })),
  ),
  tools: fc.subarray(['apt-get', 'dnf', 'pkexec'] as const),
  distro: fc.constantFrom(DISTROS[2], DISTROS[3], DISTROS[5]),
  version: fc.stringMatching(/^[0-9]\.[0-9]{1,2}(\.[0-9])?(-[0-9])?$/),
})

describe('a swaybg already on PATH', () => {
  it(
    'is read as the dpkg or rpm package that owns it, and a broken or unusable one is updated through that package',
    async () => {
      await fc.assert(
        fc.asyncProperty(onPath, async ({ owner, help, tools, distro, version }) => {
          clearCalls()
          setOs(osText(distro, ''))
          writeSwaybg(
            help.kind === 'healthy'
              ? HEALTHY
              : help.kind === 'broken'
                ? BROKEN
                : lacking(help.missing),
          )
          setTools({
            ...Object.fromEntries(tools.map((tool) => [tool, []])),
            'dpkg-query': owner === 'apt' ? dpkgOwns(version) : NOT_OWNED['dpkg-query'],
            rpm: owner === 'dnf' ? rpmOwns(version) : NOT_OWNED.rpm,
          })

          const state = await stateOf(service())

          const source = owner === 'none' ? { kind: 'path' } : { kind: owner, package: 'swaybg' }
          expect(state).toMatchObject({ installed: true, source })
          expect(state.version).toBe(owner === 'none' ? undefined : version)
          expect(Boolean(state.broken)).toBe(help.kind === 'broken')
          if (help.kind === 'unusable') {
            const named = FLAGS.filter((flag) => help.missing.includes(flag))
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

// ── What the catalog says ───────────────────────────────────────────────────

describe('the catalog', () => {
  it(
    'gives Wallhaven, git and local swaybg as their backend, as installed as it is, and Steam linux-wallpaperengine only',
    async () => {
      const app = await bootApp(env)
      const { inProcessCaller } = await import('../../src/main/rpc/client')
      const { WallpaperRpcs } = await import('../../src/shared/rpc/wallpaper')
      const { WallpaperHandlers } = await import('../../src/main/rpc/routes/wallpaper')
      const wallpaper = inProcessCaller(WallpaperRpcs, WallpaperHandlers)
      try {
        await fc.assert(
          fc.asyncProperty(fc.constantFrom('missing', 'healthy', 'broken'), async (swaybg) => {
            setTools({ dnf: [], pkexec: [], 'dpkg-query': [], rpm: rpmOwns('1.2.1') })
            writeSwaybg(swaybg === 'missing' ? null : swaybg === 'healthy' ? HEALTHY : BROKEN)

            // The backend service trusts a lookup for a few seconds, so wait for this one
            const providers = await waitFor(
              async () => (await wallpaper('wallpaper.getWallpapers')).providers,
              (read) =>
                read.every(({ backends }) =>
                  backends.every(
                    ({ backend, installed }) =>
                      backend?.command !== 'swaybg' || installed === (swaybg !== 'missing'),
                  ),
                ),
              { timeoutMs: timeout(10_000), intervalMs: 200 },
            )

            expect(providers.map(({ id }) => id)).toEqual(['steam', 'wallhaven', 'git', 'local'])
            expect(providers[0].backends.map(({ backend }) => backend)).toEqual([
              WALLPAPER_ENGINE_BACKEND,
            ])
            for (const { backends } of providers.slice(1)) {
              expect(backends).toHaveLength(1)
              expect(backends[0]).toMatchObject({
                kind: 'image',
                backend: IMAGE_BACKEND,
                installed: swaybg !== 'missing',
              })
              // The app reads this host's os-release, so the route is whatever this host gives
              const { route, unsupported } = backends[0]
              if (swaybg === 'healthy') expect({ route, unsupported }).toEqual({})
              else expect(route ?? unsupported).toBeDefined()
            }
          }),
          params(4),
        )
      } finally {
        await app.quit()
      }
    },
    timeout(60_000),
  )
})

import * as fs from 'node:fs/promises'
import { createHash } from 'node:crypto'
import * as nodePath from 'node:path'
import { Data, Effect, Schedule, Stream } from 'effect'
import type {
  HostProgram,
  HostProgramInstall,
  HostProgramSource,
  InstallPhase,
  InstallRoute,
} from '@wallpaperx/contracts/provider'
import { DownloadFailed, messageOf, writeStream } from '../../utils/downloads'
import {
  escapeRegExp,
  hostExecFile,
  hostProcess,
  RELEASE_CURRENT,
  releaseFolder,
} from '../../utils/host'
import { isNewerVersion } from '../../utils/version'
import type {
  HealthRun,
  HostFacts,
  InstallStep,
  OsRelease,
  ProgramFacts,
  ProgramFile,
  RouteChoice,
  StepExit,
} from './host-program.types'

/** How long a PATH lookup of a host program is trusted, so a host program installed by hand shows up soon. */
export const LOOKUP_TTL_MS = 5000
/** How long the install route picked for a host program is trusted. */
export const ROUTE_TTL_MS = 60_000
/** How many PATH lookups, routes and programs' facts the service keeps; far more than it ever meets. */
export const CACHE_CAPACITY = 256
/** How long a host program's `--help` may run before it counts as started. */
export const HEALTH_TIMEOUT_MS = 5000
/** At most one progress announcement per this long; a new phase or a finished install announces at once. */
export const ANNOUNCE_INTERVAL_MS = 1000
/** How many of the package manager's last lines an install keeps. */
export const OUTPUT_LINES = 12
/** How often the app looks whether a cancelled step's processes have all ended. */
export const GROUP_POLL_MS = 100
/** Why Cancel is refused while a step runs as root. */
export const ROOT_RUNNING =
  'The package manager is running as root, so the app cannot stop it. Dismiss the password prompt if it is open, or let it finish.'
/** How much of a host program's help is kept to look for flags in. */
export const HELP_OUTPUT_LIMIT = 64_000

/** The elevation prompt: polkit's, so the app never sees the password. */
export const ELEVATE = 'pkexec'
/** The commands any install route may run, looked up on PATH to pick one. */
export const ROUTE_TOOLS = [
  'pacman',
  'paru',
  'yay',
  'nix',
  'nix-env',
  'apt-get',
  'dnf',
  ELEVATE,
] as const
/** AUR helpers, the one the app prefers first. */
const AUR_HELPERS = ['paru', 'yay'] as const

// ── Why an install or a cancel did not happen ───────────────────────────────

/** Why `mutate` turned an install or a cancel away, in words the UI shows. */
export class HostProgramRefused extends Data.TaggedError('HostProgramRefused')<{
  readonly message: string
}> {}

/** Cancel stopped the install before its package manager changed anything. */
export class InstallCancelled extends Data.TaggedError('InstallCancelled') {}

/** The install ended without a host program the app can use, for the reason in `message`. */
export class InstallFailed extends Data.TaggedError('InstallFailed')<{
  readonly message: string
}> {}

// ── Picking a route ─────────────────────────────────────────────────────────

/** Reads `/etc/os-release` text. Values may be quoted; unknown keys are ignored. */
export const parseOsRelease = (text: string): OsRelease => {
  const values = new Map<string, string>()
  for (const line of text.split('\n')) {
    const match = /^([A-Z_]+)=(.*)$/.exec(line.trim())
    if (match) values.set(match[1], match[2].replace(/^(["'])(.*)\1$/, '$2'))
  }
  return {
    id: values.get('ID')?.toLowerCase() ?? '',
    like: (values.get('ID_LIKE') ?? '').toLowerCase().split(/\s+/).filter(Boolean),
    name: values.get('PRETTY_NAME') ?? values.get('NAME') ?? 'this distribution',
  }
}

/** The distribution as the first of `files` that says anything describes it (`parseOsRelease`). */
export const readOsRelease = Effect.fnUntraced(function* (files: readonly string[]) {
  let text = ''
  for (const file of files) {
    text = (yield* readText(file)) ?? ''
    if (text) break
  }
  return parseOsRelease(text)
})

const isLike = (os: OsRelease, family: string): boolean =>
  os.id === family || os.like.includes(family)

/** `name` and its `-git` and `-bin` builds, such as `awww`, `awww-git` and `awww-bin`. */
export const packageBuilds = (name: string): string[] => {
  const base = name.replace(/-(git|bin)$/, '')
  return [base, `${base}-git`, `${base}-bin`]
}

/**
 * Every package that could hold a build of `hostProgram` on an Arch machine: its
 * pacman and AUR packages, their `-git` and `-bin` builds, and its `conflicts`.
 * The app looks for these before it offers an install.
 */
export const hostProgramPackageNames = (hostProgram: HostProgram): string[] => [
  ...new Set([
    ...[hostProgram.packages.pacman, hostProgram.packages.aur].flatMap((name) =>
      name ? packageBuilds(name) : [],
    ),
    ...(hostProgram.conflicts ?? []),
  ]),
]

/** Whether `path`, as found on PATH, is in the user's own Nix profile rather than a system or Home Manager one. */
export const inNixProfile = (path: string, env: NodeJS.ProcessEnv = process.env): boolean => {
  const home = env.HOME ?? ''
  const state = env.XDG_STATE_HOME || `${home}/.local/state`
  return [`${home}/.nix-profile/`, `${state}/nix/profile/`, `${state}/nix/profiles/`].some(
    (folder) => home !== '' && path.startsWith(folder),
  )
}

const exists = (file: string): Effect.Effect<boolean> =>
  Effect.promise(() =>
    fs.access(file).then(
      () => true,
      () => false,
    ),
  )

const readText = (file: string): Effect.Effect<string | undefined> =>
  Effect.promise(() => fs.readFile(file, 'utf8').catch(() => undefined))

/**
 * Whether the user's default Nix profile was made by `nix-env`: it has a
 * `manifest.nix` and no `manifest.json`. `nix profile` converts such a profile
 * the first time it changes it, and `nix-env` then refuses to manage any package
 * in it, so the app installs there with `nix-env` instead.
 */
export const isNixEnvProfile = Effect.fnUntraced(function* (env: NodeJS.ProcessEnv = process.env) {
  const home = env.HOME
  if (!home) return false
  const state = env.XDG_STATE_HOME || `${home}/.local/state`
  // Nix uses ~/.nix-profile when it is there, and the XDG one otherwise
  for (const profile of [`${home}/.nix-profile`, `${state}/nix/profile`]) {
    if (!(yield* exists(profile))) continue
    return (
      (yield* exists(`${profile}/manifest.nix`)) && !(yield* exists(`${profile}/manifest.json`))
    )
  }
  return false
})

/** The route that installs Nix package `name` into the user's default profile, in the profile's own format. */
const nixRoute = (name: string, facts: HostFacts): InstallRoute | undefined => {
  const tool = facts.nixEnvProfile ? 'nix-env' : 'nix'
  return facts.commands.has(tool)
    ? { method: 'nix', tool, package: name, elevated: false }
    : undefined
}

const listed = (names: readonly string[]): string =>
  names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`

/**
 * How the app updates the program on PATH through the package that holds it,
 * never by installing another build beside it:
 * - a pacman package: `pacman -S` of that package, which takes the repository's build;
 * - an AUR package, such as a `-git` build: the AUR helper rebuilds that package;
 * - a Debian, Ubuntu or Fedora package: apt-get or dnf reinstalls that package;
 * - a Nix package in the user's own profile: removed and installed again from nixpkgs.
 * A file no package owns, or a Nix package from a NixOS or Home Manager
 * configuration, has no route.
 */
const updateRoute = (
  hostProgram: HostProgram,
  facts: HostFacts,
  program: NonNullable<HostFacts['program']>,
): RouteChoice => {
  const has = (command: string) => facts.commands.has(command)
  const { source } = program
  const { label } = hostProgram
  if (source.kind === 'path') {
    return {
      unsupported: `The ${label} on PATH was not installed by a package manager, so the app cannot update it. Update it the way you installed it, or remove it so the app can install ${label}.`,
    }
  }
  const noElevation = `polkit's pkexec is not installed, so the app cannot ask for your password to update ${source.package}.`
  if (source.kind === 'pacman') {
    if (!has('pacman'))
      return { unsupported: `${source.package} is a pacman package, but pacman is not on PATH.` }
    if (!has(ELEVATE)) return { unsupported: noElevation }
    return { route: { method: 'pacman', tool: 'pacman', package: source.package, elevated: true } }
  }
  if (source.kind === 'apt' || source.kind === 'dnf') {
    const tool = source.kind === 'apt' ? 'apt-get' : 'dnf'
    if (!has(tool))
      return {
        unsupported: `${source.package} was installed with ${tool}, but ${tool} is not on PATH.`,
      }
    if (!has(ELEVATE)) return { unsupported: noElevation }
    return { route: { method: source.kind, tool, package: source.package, elevated: true } }
  }
  if (source.kind === 'aur') {
    const helper = AUR_HELPERS.find(has)
    if (!helper) {
      return {
        unsupported: `${source.package} was built from the AUR. Install paru or yay, or update ${source.package} yourself.`,
      }
    }
    if (!has(ELEVATE)) return { unsupported: noElevation }
    return { route: { method: 'aur', tool: helper, package: source.package, elevated: true } }
  }
  // On NixOS too: the user's own profile is where the app installs, so it updates there as well
  if (!program.inNixProfile) {
    return {
      unsupported: `${label} comes from the Nix package ${source.package} in your system or Home Manager configuration. Update it there.`,
    }
  }
  const route =
    source.package === hostProgram.packages.nix ? nixRoute(source.package, facts) : undefined
  if (!route) {
    return {
      unsupported: `${label} comes from the Nix package ${source.package} in your profile. Update it with \`${facts.nixEnvProfile ? 'nix-env --upgrade' : 'nix profile upgrade'}\`.`,
    }
  }
  return { route }
}

/** Why installing by `route` would clash with a build of the host program already installed, if it would. */
const conflictWith = (
  hostProgram: HostProgram,
  facts: HostFacts,
  route: InstallRoute,
): string | undefined => {
  // pacman and the AUR replace their own package; Nix would add a second build beside any of them
  const own = (name: string) => route.method !== 'nix' && name === route.package
  const others = facts.installedPackages.filter((name) => !own(name))
  if (others.length > 0) {
    const one = others.length === 1
    return `${listed(others)} ${one ? 'is' : 'are'} installed and ${one ? 'holds' : 'hold'} another build of ${hostProgram.label}, so the app will not install ${route.package} over ${one ? 'it' : 'them'}. Remove ${listed(others)} first, or install ${hostProgram.label} yourself.`
  }
  if (
    route.method !== 'nix' &&
    facts.provided.includes(route.package) &&
    !facts.installedPackages.includes(route.package)
  ) {
    return `An installed package already provides ${route.package}, so the app will not install ${route.package} over it. Remove that package first, or install ${hostProgram.label} yourself.`
  }
  return undefined
}

/**
 * How the app installs `hostProgram` on this machine, or why it cannot. A program
 * already on PATH (`facts.program`), broken or too old, is updated through the
 * package that holds it (`updateRoute`). Otherwise:
 * - NixOS: the user's Nix profile.
 * - Arch and its derivatives: pacman when a configured repository has the package
 *   (such as chaotic-aur), else an AUR helper (paru, then yay), both elevated
 *   through polkit.
 * - Debian and Ubuntu (`ID_LIKE` has `debian`): apt-get, and Fedora: dnf, both
 *   elevated through polkit, when the host program has a package there (`apt`, `dnf`).
 * - Anywhere else with Nix: the user's Nix profile, which downloads binaries from
 *   the Nix cache.
 * A new install is refused when an installed package already holds another
 * build of the host program (`conflictWith`), such as `awww-git` or `swww` for awww.
 * A host program with a GitHub release (`packages.release`), as `linux-wallpaperengine`
 * has, is downloaded from it instead, on any machine where that build runs
 * (`releaseRoute`). The download runs ahead of any copy on PATH, so it also
 * stands in for one that is broken or too old.
 */
export const pickInstallRoute = (hostProgram: HostProgram, facts: HostFacts): RouteChoice => {
  if (hostProgram.packages.release)
    return releaseRoute(hostProgram, facts, hostProgram.packages.release)
  if (facts.program) return updateRoute(hostProgram, facts, facts.program)
  const choice = newInstallRoute(hostProgram, facts)
  if (!('route' in choice)) return choice
  const conflict = conflictWith(hostProgram, facts, choice.route)
  return conflict ? { unsupported: conflict } : choice
}

/**
 * The release download of `repo`, wherever its build runs: x86_64, and not NixOS,
 * whose loader is not where a build for other distributions looks for it. Nothing
 * else on the machine is touched, so neither a password nor another build matters.
 */
const releaseRoute = (hostProgram: HostProgram, facts: HostFacts, repo: string): RouteChoice => {
  if (facts.os.id === 'nixos') {
    return {
      unsupported: `The ${hostProgram.label} build the app downloads does not run on NixOS. Install the wallpaperx Nix package, which brings ${hostProgram.label}.`,
    }
  }
  if (facts.arch !== 'x64') {
    return { unsupported: `${hostProgram.label} is built for x86_64 only.` }
  }
  return { route: { method: 'release', tool: 'github', package: repo, elevated: false } }
}

const newInstallRoute = (hostProgram: HostProgram, facts: HostFacts): RouteChoice => {
  const { packages } = hostProgram
  const has = (command: string) => facts.commands.has(command)
  const nix = (): InstallRoute | undefined =>
    packages.nix ? nixRoute(packages.nix, facts) : undefined

  if (facts.os.id === 'nixos') {
    const route = nix()
    return route
      ? { route }
      : { unsupported: `Add ${hostProgram.label} to your NixOS configuration.` }
  }

  if (isLike(facts.os, 'arch') && has('pacman')) {
    const helper = AUR_HELPERS.find(has)
    if (has(ELEVATE)) {
      if (packages.pacman && facts.pacmanHasPackage) {
        return {
          route: { method: 'pacman', tool: 'pacman', package: packages.pacman, elevated: true },
        }
      }
      if (packages.aur && helper) {
        return { route: { method: 'aur', tool: helper, package: packages.aur, elevated: true } }
      }
    }
    const route = nix()
    if (route) return { route }
    if (!has(ELEVATE)) {
      return {
        unsupported: `polkit's pkexec is not installed, so the app cannot ask for your password to install ${hostProgram.label}.`,
      }
    }
    return {
      unsupported: packages.aur
        ? `No AUR helper found. Install paru or yay, or install ${packages.aur} from the AUR yourself.`
        : `${hostProgram.label} has no package for ${facts.os.name}.`,
    }
  }

  const native = nativeRoute(hostProgram, facts)
  if (native) return { route: native }
  const route = nix()
  if (route) return { route }
  return {
    unsupported: `${hostProgram.label} has no package for ${facts.os.name}. Build it from source, or install Nix and try again.`,
  }
}

/**
 * The packages in `names` installed here, from `pacman -Qq`, which lists those
 * it finds even when it fails for the rest. Empty without pacman.
 */
export const readInstalledPackages = Effect.fnUntraced(function* (names: readonly string[]) {
  if (names.length === 0) return []
  const { stdout } = yield* hostExecFile('pacman', ['-Qq', ...names]).pipe(
    Effect.catchTag('HostCommandFailed', (failed) => Effect.succeed(failed)),
  )
  return stdout
    .split('\n')
    .map((line) => line.trim())
    .filter((name) => names.includes(name))
})

/** The packages in `names` that some installed package provides, from `pacman -T`, which exits 0 when one does. */
export const readProvidedPackages = (names: readonly string[]): Effect.Effect<string[]> =>
  Effect.filter(names, (name) => succeeds(hostExecFile('pacman', ['-T', name])), {
    concurrency: 'unbounded',
  })

/** Whether a configured pacman repository has package `name`, from `pacman -Si`, which reads its sync databases. */
export const pacmanRepoHas = (name: string): Effect.Effect<boolean> =>
  succeeds(hostExecFile('pacman', ['-Si', name]))

/** Whether `run` succeeds, as for a lookup whose exit code is its answer. */
const succeeds = <A, E>(run: Effect.Effect<A, E>): Effect.Effect<boolean> =>
  run.pipe(
    Effect.as(true),
    Effect.orElseSucceed(() => false),
  )

// The distribution's own package manager outside Arch: apt-get on Debian and Ubuntu, dnf on Fedora
const nativeRoute = (hostProgram: HostProgram, facts: HostFacts): InstallRoute | undefined => {
  if (!facts.commands.has(ELEVATE)) return undefined
  const { apt, dnf } = hostProgram.packages
  if (apt && isLike(facts.os, 'debian') && facts.commands.has('apt-get')) {
    return { method: 'apt', tool: 'apt-get', package: apt, elevated: true }
  }
  if (dnf && isLike(facts.os, 'fedora') && facts.commands.has('dnf')) {
    return { method: 'dnf', tool: 'dnf', package: dnf, elevated: true }
  }
  return undefined
}

// ── Running a route ─────────────────────────────────────────────────────────

/** The programs that install, or reinstall, a host program by `route`, in order. */
export const installSteps = (route: InstallRoute, kind: 'install' | 'reinstall'): InstallStep[] => {
  const reinstall = kind === 'reinstall'
  // The app downloads a release itself, then unpacks it (`unpackStep`)
  if (route.method === 'release') return []
  if (route.method === 'pacman') {
    // -S reinstalls a package that is already there, so both kinds are the same
    return [
      { file: ELEVATE, args: ['pacman', '-S', '--noconfirm', '--color', 'never', route.package] },
    ]
  }
  if (route.method === 'apt') {
    // pkexec clears the environment, so apt's frontend is told to ask nothing through env
    return [
      {
        file: ELEVATE,
        args: [
          'env',
          'DEBIAN_FRONTEND=noninteractive',
          'apt-get',
          'install',
          '-y',
          ...(reinstall ? ['--reinstall'] : []),
          route.package,
        ],
      },
    ]
  }
  if (route.method === 'dnf') {
    // dnf install leaves a package that is there alone, so a reinstall asks for one
    return [
      { file: ELEVATE, args: ['dnf', reinstall ? 'reinstall' : 'install', '-y', route.package] },
    ]
  }
  if (route.method === 'aur') {
    // The helper builds as the user and runs pacman through pkexec, never sudo
    const review =
      route.tool === 'yay'
        ? ['--answerclean', 'None', '--answerdiff', 'None', '--answeredit', 'None']
        : ['--skipreview']
    return [
      {
        file: route.tool,
        args: [
          '-S',
          '--noconfirm',
          '--sudo',
          ELEVATE,
          ...review,
          '--removemake',
          ...(reinstall ? ['--rebuild'] : []),
          route.package,
        ],
      },
    ]
  }
  if (route.tool === 'nix-env') {
    // A profile nix-env made keeps its format. -i replaces a package of the same name in
    // one new generation, so a reinstall that fails or is cancelled leaves the old one
    return [{ file: 'nix-env', args: ['-f', '<nixpkgs>', '-iA', route.package] }]
  }
  const profile = ['--extra-experimental-features', 'nix-command flakes', 'profile']
  // An upgrade swaps the package in one new generation, once the new build is there, so a
  // reinstall that fails or is cancelled leaves the old one
  return [
    reinstall
      ? { file: 'nix', args: [...profile, 'upgrade', route.package] }
      : { file: 'nix', args: [...profile, 'install', `nixpkgs#${route.package}`] },
  ]
}

// ── The processes of a step ─────────────────────────────────────────────────

/** A process in a step's process group, and whether it runs as another user, so the app cannot stop it. */
export interface GroupProcess {
  pid: number
  elevated: boolean
}

/**
 * The live processes in process group `pgid`, from `/proc`. A process is
 * elevated when its real or effective user is not the app's, as pacman under
 * pkexec is, or when it is pkexec itself, run directly or as a script.
 */
export const groupProcesses = Effect.fnUntraced(function* (pgid: number) {
  const uid = process.getuid?.()
  const pids = (yield* Effect.promise(() => fs.readdir('/proc').catch(() => []))).filter((name) =>
    /^\d+$/.test(name),
  )
  const found = yield* Effect.forEach(pids, (pid) => groupProcess(pid, pgid, uid), {
    concurrency: 'unbounded',
  })
  return found.flat()
})

// Process `pid` when it is live and in group `pgid`
const groupProcess = Effect.fnUntraced(function* (
  pid: string,
  pgid: number,
  uid: number | undefined,
) {
  const stat = yield* readText(`/proc/${pid}/stat`)
  if (!stat) return []
  // After the command name in parentheses: state, ppid, process group
  const [state, , group] = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
  if (Number(group) !== pgid || state === 'Z') return []
  const [status, cmdline] = yield* Effect.all(
    [readText(`/proc/${pid}/status`), readText(`/proc/${pid}/cmdline`)],
    { concurrency: 'unbounded' },
  )
  const users = /^Uid:\s+(\d+)\s+(\d+)/m.exec(status ?? '')
  const asOther =
    users !== null && uid !== undefined && users.slice(1).some((id) => Number(id) !== uid)
  const argv = (cmdline ?? '').split('\0').slice(0, 2)
  const elevates = argv.some((arg) => nodePath.basename(arg) === ELEVATE)
  return [{ pid: Number(pid), elevated: asOther || elevates } satisfies GroupProcess]
})

/**
 * Waits until no process of the cancelled step's group `pgid` is left, looking
 * again every `GROUP_POLL_MS`, and answers whether one outlived the signal, as
 * pacman under pkexec does.
 */
export const waitForGroup = Effect.fnUntraced(function* (pgid: number) {
  let outlived = false
  yield* groupProcesses(pgid).pipe(
    Effect.tap((left) =>
      Effect.sync(() => {
        if (left.length > 0) outlived = true
      }),
    ),
    Effect.repeat({ schedule: Schedule.spaced(GROUP_POLL_MS), until: (left) => left.length === 0 }),
  )
  return outlived
})

// oxlint-disable-next-line no-control-regex
const ANSI = /\u001B\[[0-9;?]*[ -/]*[@-~]/g

/** Lines in a chunk of output, without color codes. Progress bars redraw with `\r`, so it splits lines too. */
export const outputLines = (text: string): string[] =>
  text
    .replace(ANSI, '')
    .split(/\r\n|\r|\n/)
    .map((line) => line.trim())
    .filter(Boolean)

const PHASES: { phase: InstallPhase; pattern: RegExp }[] = [
  {
    phase: 'resolving',
    pattern:
      /resolving dependencies|looking for conflicting|checking dependencies|these \d+ paths? will be|evaluating|reading package lists|building dependency tree|dependencies resolved/i,
  },
  {
    phase: 'downloading',
    pattern:
      /retrieving|downloading|cloning|fetching|==> retrieving sources|copying path|copying \d+ paths?|^get:\d+ /i,
  },
  {
    phase: 'building',
    pattern: /==> (making package|starting (prepare|build|package))|^\[\s*\d+%\]|building '/i,
  },
  {
    phase: 'installing',
    pattern:
      /checking (keyring|package integrity|keys)|loading packages|^\(\s*\d+\/\d+\) (installing|reinstalling|upgrading)|processing package changes|installing .*\.\.\.$|^unpacking |^setting up |running transaction/i,
  },
]

/**
 * `install` after the package manager wrote `line`: the line joins its output,
 * and a line that names a step moves it to that phase. A CMake `[ 42%]` gives
 * the build's progress, and pacman's `(1/2) installing` the install's.
 */
export const readInstallLine = (install: HostProgramInstall, line: string): HostProgramInstall => {
  const output = [...install.output, line].slice(-OUTPUT_LINES)
  const phase = PHASES.find((entry) => entry.pattern.test(line))?.phase ?? install.phase
  const percent = /^\[\s*(\d+)%\]/.exec(line)
  const counted = /^\(\s*(\d+)\/(\d+)\)/.exec(line)
  let progress = phase === install.phase ? install.progress : undefined
  if (percent) progress = Number(percent[1]) / 100
  else if (counted && phase === 'installing') progress = Number(counted[1]) / Number(counted[2])
  const next: HostProgramInstall = { ...install, output, phase }
  if (progress === undefined) delete next.progress
  else next.progress = Math.min(1, Math.max(0, progress))
  return next
}

/** Why the polkit prompt did not give root, from what was written, if that is why it failed. */
const elevationFailure = (output: readonly string[]): string | undefined => {
  const text = output.join('\n')
  if (/no authentication agent found/i.test(text)) {
    return 'No polkit authentication agent is running, so the password prompt could not open.'
  }
  if (/not authorized|authentication failed|request dismissed/i.test(text)) {
    return 'Admin rights were not granted.'
  }
  return undefined
}

/** Why an install step failed, for the user: the elevation prompt, or the package manager's last error. */
export const installFailure = (input: {
  step: InstallStep
  exit: StepExit
  output: readonly string[]
}): string => {
  const { step, exit, output } = input
  if (exit.error) return `Could not run ${step.file}: ${exit.error}`
  const elevated = step.file === ELEVATE || step.args.includes(ELEVATE)
  if (elevated) {
    const reason = elevationFailure(output)
    if (reason) return reason
    if (step.file === ELEVATE && exit.code === 126) return 'The password prompt was dismissed.'
    if (step.file === ELEVATE && exit.code === 127) return 'Admin rights could not be obtained.'
  }
  // Under pkexec the tool is the first argument, after any `env NAME=value`
  const tool =
    step.file === ELEVATE
      ? (step.args.find((arg) => arg !== 'env' && !arg.includes('=')) ?? step.args[0])
      : step.file
  // apt-get starts its errors with `E:`
  const last = output.findLast((line) => /error|failed|cannot|not found|^E: /i.test(line))
  const how = exit.signal ? `was stopped (${exit.signal})` : `exited with code ${exit.code}`
  return last ? `${tool} ${how}: ${last}` : `${tool} ${how}.`
}

// ── Health ──────────────────────────────────────────────────────────────────

// Signals a program raises on itself when it crashes. Others, such as SIGTERM or
// SIGKILL, come from outside, as from the app's own `pkill`, and say nothing about it
const CRASH_SIGNALS = new Set<NodeJS.Signals>([
  'SIGSEGV',
  'SIGBUS',
  'SIGILL',
  'SIGFPE',
  'SIGABRT',
  'SIGSYS',
  'SIGTRAP',
])

const LOADER_ERROR =
  /error while loading shared libraries[^\n]*|symbol lookup error[^\n]*|version `[^`']+' not found[^\n]*|cannot open shared object file[^\n]*/i

/**
 * Why an installed host program does not start, from one `--help` run, or undefined
 * when it starts. Only a run that never reached its own code counts: the loader
 * failing on a library, a crash, or a file the kernel cannot run. An exit code
 * of its own, running too long, or being stopped from outside means it started.
 */
export const brokenReason = (run: HealthRun): string | undefined => {
  if (run.errorCode) return `it cannot be run (${run.errorCode})`
  if (run.timedOut) return undefined
  const loader = LOADER_ERROR.exec(run.stderr)
  if (loader) return loader[0].trim()
  if (run.signal && CRASH_SIGNALS.has(run.signal)) return `it crashed (${run.signal})`
  if (run.code === 127) return 'it exits with code 127'
  return undefined
}

/** The arguments that print `hostProgram`'s help: its `requires.helpArgs`, or `--help`. */
export const helpArgs = (hostProgram: HostProgram): string[] => [
  ...(hostProgram.requires?.helpArgs ?? ['--help']),
]

/**
 * One help run of the host program at `path`, with `args` (`helpArgs`). It tells
 * whether the host program starts (`brokenReason`) and which flags it takes
 * (`unusableReason`), so it is the only time the app runs it to look.
 */
export const runHelp = Effect.fnUntraced(function* (
  path: string,
  args: readonly string[] = ['--help'],
) {
  const help = yield* hostProcess(path, args, {
    env: { ...process.env, LC_ALL: 'C', NO_COLOR: '1' },
  })
  let timedOut = false
  // Running too long means it started: it is stopped, and what it printed is kept
  const stop = Effect.sync(() => {
    timedOut = true
  }).pipe(Effect.andThen(help.kill('SIGKILL')))
  yield* Effect.forkScoped(Effect.delay(stop, HEALTH_TIMEOUT_MS))
  const printed = yield* help.output.pipe(
    Stream.runFold(
      () => ({ stdout: '', stderr: '' }),
      (kept, { from, text }) => ({
        ...kept,
        [from]: (kept[from] + text).slice(-HELP_OUTPUT_LIMIT),
      }),
    ),
  )
  const { code, signal, error } = yield* help.exit
  const errorCode = error && (error.code ?? error.message)
  return { code, signal, timedOut, ...printed, ...(errorCode && { errorCode }) } satisfies HealthRun
}, Effect.scoped)

// ── Versions ────────────────────────────────────────────────────────────────

/**
 * Whether `help` lists long flag `flag` as an option: after the start of a
 * line, a space, a comma or a bracket, and before a space, a comma, `=`, `<`,
 * a bracket or the end. So `--screen` is not found in `--screen-root`.
 */
export const helpListsFlag = (help: string, flag: string): boolean =>
  new RegExp(`(^|[\\s,\\[(|])${escapeRegExp(flag)}(?=[\\s,=<\\[\\])|]|$)`, 'm').test(help)

/** The flags in `flags` that `help` does not list. */
export const missingFlags = (help: string, flags: readonly string[]): string[] =>
  flags.filter((flag) => !helpListsFlag(help, flag))

// A help run that never got to print all of its help: it did not start, it did not
// stop, or a signal ended it, as when it is stopped from outside
const unreadable = (run: HealthRun): boolean =>
  Boolean(run.errorCode) || run.timedOut || run.signal !== null || brokenReason(run) !== undefined

/**
 * Why the app cannot drive the `hostProgram` that printed `run`: its help lacks a
 * flag in `requires.flags`. Undefined when it lists them all, when the host program
 * requires nothing, or when the help could not be read, as then the run says
 * nothing about the flags.
 */
export const unusableReason = (hostProgram: HostProgram, run: HealthRun): string | undefined => {
  const { requires } = hostProgram
  if (!requires || unreadable(run)) return undefined
  const missing = missingFlags(`${run.stdout}\n${run.stderr}`, requires.flags)
  if (missing.length === 0) return undefined
  const command = [
    hostProgram.command,
    ...helpArgs(hostProgram).filter((arg) => arg !== '--help'),
  ].join(' ')
  const from = hostProgram.packages.release ? ` from ${hostProgram.packages.release}` : ''
  return `This version of ${hostProgram.label} cannot be used: \`${command}\` has no ${missing.join(', ')}. ${hostProgram.label} ${requires.since} or later${from} is needed.`
}

const PROGRAM_VERSION = /^v?(\d+(?:\.\d+)+(?:-[A-Za-z0-9.-]+)?)$/

/**
 * The version a program printed to stdout for `--version`, without a leading `v`.
 * Undefined when the run failed, was interrupted, or printed anything else.
 */
export const parseProgramVersion = (run: HealthRun): string | undefined => {
  if (unreadable(run) || run.code !== 0) return undefined
  return PROGRAM_VERSION.exec(run.stdout.trim())?.[1]
}

/**
 * Reads the version from a release-tracked host program binary via `--version` when it
 * did not come from the app's own release folder. Runs only after `--help` proved
 * the binary starts, passes `requires.flags` (identifying our fork), and lists
 * `--version`, so upstream or non-fork builds are never queried or misread.
 */
export const readProgramVersion = Effect.fnUntraced(function* (
  hostProgram: HostProgram,
  path: string,
  run: HealthRun,
  origin: { source: HostProgramSource; version?: string },
) {
  if (!hostProgram.packages.release || !hostProgram.requires?.since) return undefined
  if (origin.source.kind === 'release') return undefined
  if (unreadable(run) || unusableReason(hostProgram, run) !== undefined) return undefined
  if (!helpListsFlag(`${run.stdout}\n${run.stderr}`, '--version')) return undefined
  return parseProgramVersion(yield* runHelp(path, ['--version']))
})

/**
 * Why the app cannot drive a build of `hostProgram`: its fork version is older than
 * `requires.since`, the release this version of the app ships with. Checked for
 * downloaded releases (`origin.version`) and for any other build whose fork
 * version was read from the binary (`programVersion`). Undefined for distro
 * package versions or builds whose line cannot be told.
 */
export const outdatedReason = (
  hostProgram: HostProgram,
  origin: { source: HostProgramSource; version?: string },
  programVersion?: string,
): string | undefined => {
  const since = hostProgram.requires?.since
  if (!hostProgram.packages.release || !since) return undefined
  const version = origin.source.kind === 'release' ? origin.version : programVersion
  if (!version || !isNewerVersion(since, version)) return undefined
  return `This version of ${hostProgram.label} is too old for this version of the app: ${version} is installed, ${since} or later is needed.`
}

/**
 * The flags in `hostProgram.requires.optional` that the help in `run` lists.
 * Undefined when the host program has none, or the help could not be read.
 */
export const acceptedFlags = (hostProgram: HostProgram, run: HealthRun): string[] | undefined => {
  const optional = hostProgram.requires?.optional
  if (!optional || unreadable(run)) return undefined
  const help = `${run.stdout}\n${run.stderr}`
  return optional.filter((flag) => helpListsFlag(help, flag))
}

/**
 * The package and version in `pacman -Qo` output, `<file> is owned by <package> <version>`.
 * The version drops pacman's release number: `0.12.1-2` is `0.12.1`.
 */
export const parsePacmanOwner = (
  stdout: string,
): { package: string; version: string } | undefined => {
  const match = / is owned by (\S+) (\S+)\s*$/m.exec(stdout)
  return match ? { package: match[1], version: match[2].replace(/-[^-]+$/, '') } : undefined
}

/**
 * The package and version of a file in the Nix store, from its store name
 * `/nix/store/<hash>-<name>-<version>/...`. The version starts at the first
 * `-` followed by a digit, as Nix's `parseDrvName` reads it. The store is
 * `NIX_STORE_DIR` when it is set, as Nix reads it.
 */
export const parseNixStorePath = (
  file: string,
  store: string = process.env.NIX_STORE_DIR || '/nix/store',
): { package: string; version?: string } | undefined => {
  const folder = store.replace(/\/+$/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = new RegExp(`^${folder}/[0-9a-z]{32}-([^/]+)`).exec(file)
  if (!match) return undefined
  const name = match[1]
  const split = /-(?=\d)/.exec(name)
  if (!split) return { package: name }
  return { package: name.slice(0, split.index), version: name.slice(split.index + 1) }
}

/** Where the program at `file`, with its links followed, came from, and its version when a package says. */
export const readSource = Effect.fnUntraced(function* (
  file: string,
  hostProgram: HostProgram,
): Effect.fn.Return<{ source: HostProgramSource; version?: string }> {
  const nix = parseNixStorePath(file)
  if (nix) {
    return {
      source: { kind: 'nix', package: nix.package },
      ...(nix.version && { version: nix.version }),
    }
  }
  // Reading pacman's local database needs no root; it fails where there is no pacman
  const owner = yield* answer(hostExecFile('pacman', ['-Qo', file]), parsePacmanOwner)
  if (!owner) return yield* readNativeSource(file, hostProgram)
  // -Qm lists the package only when no repository has it: built here, usually from the AUR
  const foreign = yield* succeeds(hostExecFile('pacman', ['-Qmq', owner.package]))
  return {
    source: { kind: foreign ? 'aur' : 'pacman', package: owner.package },
    version: owner.version,
  }
})

/** What `read` makes of a lookup's stdout, or undefined when the lookup fails. */
const answer = <A>(
  lookup: Effect.Effect<{ stdout: string }, unknown>,
  read: (stdout: string) => A | undefined,
): Effect.Effect<A | undefined> =>
  lookup.pipe(
    Effect.map(({ stdout }) => read(stdout)),
    Effect.orElseSucceed(() => undefined),
  )

/** The package and version in `rpm -qf --queryformat '%{NAME} %{VERSION}\n'` output. */
export const parseRpmOwner = (stdout: string): { package: string; version: string } | undefined => {
  const match = /^(\S+) (\S+)\s*$/m.exec(stdout)
  return match ? { package: match[1], version: match[2] } : undefined
}

/**
 * Who owns `file` on Debian, Ubuntu (dpkg) or Fedora (rpm); a file on PATH when
 * neither does. dpkg is asked only about the host program's own `apt` package
 * (`dpkg-query -L`), as searching every package for a file (`dpkg-query -S`)
 * takes seconds on a large system.
 */
const readNativeSource = Effect.fnUntraced(function* (
  file: string,
  hostProgram: HostProgram,
): Effect.fn.Return<{ source: HostProgramSource; version?: string }> {
  const { apt } = hostProgram.packages
  const owned = apt
    ? yield* answer(hostExecFile('dpkg-query', ['-L', apt]), (stdout) =>
        stdout.split('\n').some((line) => line.trim() === file),
      )
    : false
  if (apt && owned) {
    const version = yield* answer(
      hostExecFile('dpkg-query', ['-W', '-f=${Version}', apt]),
      (stdout) => stdout.trim() || undefined,
    )
    return { source: { kind: 'apt', package: apt }, ...(version && { version }) }
  }
  const rpm = yield* answer(
    hostExecFile('rpm', ['-qf', '--queryformat', '%{NAME} %{VERSION}\n', file]),
    parseRpmOwner,
  )
  if (rpm) return { source: { kind: 'dnf', package: rpm.package }, version: rpm.version }
  return { source: { kind: 'path' } }
})

/** `hostProgram`'s program at `path`, as one build of it: the file its links lead to, its size and modification time. Undefined when it is gone. */
export const programFile = (
  hostProgram: HostProgram,
  path: string,
): Effect.Effect<ProgramFile | undefined> =>
  Effect.gen(function* () {
    const file = yield* Effect.tryPromise(() => fs.realpath(path))
    const { size, mtimeMs } = yield* Effect.tryPromise(() => fs.stat(file))
    return { hostProgram, path, file, size, mtimeMs }
  }).pipe(Effect.orElseSucceed(() => undefined))

/** What one help run, optional `--version` probe and package lookup say about the program at `file`. */
export const programFacts = (
  hostProgram: HostProgram,
  run: HealthRun,
  origin: { source: HostProgramSource; version?: string },
  programVersion?: string,
): ProgramFacts => {
  const broken = brokenReason(run)
  const unusable =
    unusableReason(hostProgram, run) ?? outdatedReason(hostProgram, origin, programVersion)
  const accepts = acceptedFlags(hostProgram, run)
  const version = programVersion ?? origin.version
  return {
    ...origin,
    ...(version && { version }),
    ...(broken && { broken }),
    ...(unusable && { unusable }),
    ...(accepts && { accepts }),
  }
}

// ── Releases ────────────────────────────────────────────────────────────────

/** How long GitHub may take to answer, and how long a download may go without a byte. */
export const RELEASE_TIMEOUT_MS = 30_000

/**
 * Where the program at `file`, with its links followed, came from when it is a
 * build the app downloaded for `hostProgram`: `<releaseFolder>/<tag>/...`. Its version
 * is the tag without a leading `v`. Undefined for any other file.
 */
export const releaseSource = (
  file: string,
  userData: string,
  hostProgram: HostProgram,
): { source: HostProgramSource; version: string } | undefined => {
  const repo = hostProgram.packages.release
  if (!repo) return undefined
  const relative = nodePath.relative(releaseFolder(userData, hostProgram), file)
  const [tag, ...rest] = relative.split(nodePath.sep)
  if (!tag || rest.length === 0 || tag === '..' || nodePath.isAbsolute(relative)) return undefined
  return { source: { kind: 'release', package: repo }, version: tag.replace(/^v(?=\d)/, '') }
}

/** The app's userData folder, where it keeps the builds it downloads (`releaseFolder`). */
export const appUserData: Effect.Effect<string> = Effect.promise(async () =>
  (await import('electron')).app.getPath('userData'),
)

/** One build of a host program in a GitHub release. */
export interface ReleaseBuild {
  tag: string
  /** `<command>-<version>-linux-x86_64.tar.gz`. */
  name: string
  url: string
  /** Its `sha256sum` line, `<name>.sha256`. */
  checksumUrl: string
  /** In bytes, as GitHub lists it. */
  size?: number
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

// A tag becomes a folder name, so it may hold nothing that leaves the folder
const SAFE_TAG = /^[A-Za-z0-9][A-Za-z0-9._+-]*$/

/**
 * The x86_64 build of `hostProgram` in `release`, GitHub's answer to
 * `GET /repos/{repo}/releases/latest`: the asset `<command>-<version>-linux-x86_64.tar.gz`
 * beside its `.sha256`. An error for the user when the answer has none.
 */
export const pickReleaseBuild = (
  hostProgram: HostProgram,
  release: unknown,
): ReleaseBuild | { error: string } => {
  const where = `the latest ${hostProgram.packages.release ?? hostProgram.label} release`
  if (
    !isRecord(release) ||
    typeof release.tag_name !== 'string' ||
    !Array.isArray(release.assets)
  ) {
    return { error: `GitHub's answer about ${where} could not be read.` }
  }
  const tag = release.tag_name
  if (!SAFE_TAG.test(tag)) return { error: `${where} has a tag the app cannot use: ${tag}` }
  // A release older than the one the app ships with would read as outdated once installed
  const version = tag.replace(/^v(?=\d)/, '')
  const since = hostProgram.requires?.since
  if (since && isNewerVersion(since, version)) {
    return {
      error: `The latest ${hostProgram.packages.release ?? hostProgram.label} release is ${version}, older than the ${since} this version of the app needs.`,
    }
  }
  const files = release.assets.flatMap((asset: unknown) =>
    isRecord(asset) &&
    typeof asset.name === 'string' &&
    typeof asset.browser_download_url === 'string'
      ? [{ name: asset.name, url: asset.browser_download_url, size: asset.size }]
      : [],
  )
  const pattern = new RegExp(`^${escapeRegExp(hostProgram.command)}-.+-linux-x86_64\\.tar\\.gz$`)
  const archive = files.find((file) => pattern.test(file.name))
  if (!archive) return { error: `${where} (${tag}) has no build for x86_64 Linux.` }
  const checksum = files.find((file) => file.name === `${archive.name}.sha256`)
  if (!checksum) return { error: `${where} (${tag}) has no checksum for ${archive.name}.` }
  return {
    tag,
    name: archive.name,
    url: archive.url,
    checksumUrl: checksum.url,
    ...(typeof archive.size === 'number' && { size: archive.size }),
  }
}

/** The SHA-256 that `sha256sum` output `text` gives for file `name`, in lower case. */
export const parseChecksum = (text: string, name: string): string | undefined => {
  for (const line of text.split('\n')) {
    const match = /^([0-9a-fA-F]{64})\s+\*?(.+?)\s*$/.exec(line.trim())
    if (match && match[2] === name) return match[1].toLowerCase()
  }
  return undefined
}

/** The folder a release is unpacked into before it replaces anything, beside the builds. */
export const stagingFolder = (folder: string, tag: string): string =>
  nodePath.join(folder, `.unpack-${tag}`)

/** Where the archive of release `build` is downloaded to, beside the builds. */
export const archiveFile = (folder: string, build: ReleaseBuild): string =>
  nodePath.join(folder, `.download-${build.name}`)

/** The step that unpacks `archive` into `staging`, without the archive's own top folder. */
export const unpackStep = (archive: string, staging: string): InstallStep => ({
  file: 'tar',
  args: ['-xzf', archive, '-C', staging, '--strip-components=1', '--no-same-owner'],
})

/**
 * Makes the build unpacked in `staging` the one the app runs: it becomes
 * `<folder>/<tag>`, and the `current` link moves to it in one rename, so a lookup
 * meanwhile finds the old build or the new one, never neither. The build the link
 * left is kept, as a wallpaper may still be running from it; any older ones, and
 * whatever an earlier download left half done, are removed.
 */
export const activateRelease = async (
  folder: string,
  tag: string,
  staging: string,
): Promise<void> => {
  const link = nodePath.join(folder, RELEASE_CURRENT)
  const previous = await fs.readlink(link).catch(() => undefined)
  const target = nodePath.join(folder, tag)
  await fs.rm(target, { recursive: true, force: true })
  await fs.rename(staging, target)
  const next = nodePath.join(folder, `.${RELEASE_CURRENT}-${process.pid}`)
  await fs.rm(next, { force: true })
  await fs.symlink(tag, next)
  await fs.rename(next, link)
  const keep = new Set([tag, RELEASE_CURRENT, previous])
  for (const entry of await fs.readdir(folder)) {
    if (!keep.has(entry))
      await fs.rm(nodePath.join(folder, entry), { recursive: true, force: true })
  }
}

/** Removes `target`, a file or a folder, when it is there. */
export const removeFiles = (target: string): Effect.Effect<void> =>
  Effect.promise(() => fs.rm(target, { recursive: true, force: true }).catch(() => undefined))

/**
 * GitHub's answer to `url`, asked as a plain client, with no detail about the
 * user. Fails after `RELEASE_TIMEOUT_MS` without one.
 */
const fetchRelease = (url: string): Effect.Effect<Response, DownloadFailed> =>
  Effect.tryPromise({
    try: (signal) =>
      fetch(url, {
        signal,
        headers: { 'User-Agent': 'wallpaperx', Accept: 'application/vnd.github+json' },
        redirect: 'follow',
      }),
    catch: (error) => new DownloadFailed({ message: messageOf(error) }),
  }).pipe(
    Effect.timeoutOrElse({
      duration: RELEASE_TIMEOUT_MS,
      orElse: () => Effect.fail(new DownloadFailed({ message: 'GitHub did not answer in time.' })),
    }),
  )

/** The x86_64 build in the latest release of `hostProgram`'s `packages.release`; fails with why there is none. */
export const findReleaseBuild = Effect.fnUntraced(function* (hostProgram: HostProgram) {
  const repo = hostProgram.packages.release
  if (!repo) {
    return yield* new InstallFailed({ message: `${hostProgram.label} has no release to download.` })
  }
  const response = yield* fetchRelease(`https://api.github.com/repos/${repo}/releases/latest`)
  if (response.status === 404) {
    return yield* new InstallFailed({ message: `${repo} has no release yet.` })
  }
  if (!response.ok) {
    return yield* new InstallFailed({
      message: `GitHub answered ${response.status} when asked for the latest ${repo} release.`,
    })
  }
  const release: unknown = yield* Effect.promise(() => response.json().catch(() => undefined))
  const build = pickReleaseBuild(hostProgram, release)
  if ('error' in build) return yield* new InstallFailed({ message: build.error })
  return build
})

const failed = (message: string) => new DownloadFailed({ message })

/**
 * Downloads `build` to `file`, checking it against its published SHA-256 as it
 * arrives, and reports the share received to `onProgress`. Fails, with a
 * message for the user, when the download fails or stalls or the checksum
 * differs. What arrived is left at `file`, which the caller removes.
 */
export const downloadRelease = Effect.fnUntraced(function* (input: {
  build: ReleaseBuild
  file: string
  onProgress: (fraction: number) => Effect.Effect<void>
}) {
  const { build, file, onProgress } = input
  const sums = yield* fetchRelease(build.checksumUrl)
  if (!sums.ok) return yield* failed(`GitHub answered ${sums.status} for ${build.name}.sha256.`)
  const sumsText = yield* Effect.tryPromise({
    try: () => sums.text(),
    catch: (error) => failed(messageOf(error)),
  })
  const expected = parseChecksum(sumsText, build.name)
  if (!expected) return yield* failed(`${build.name}.sha256 has no checksum for ${build.name}.`)

  const response = yield* fetchRelease(build.url)
  const { body } = response
  if (!response.ok || !body) {
    return yield* failed(`GitHub answered ${response.status} for ${build.name}.`)
  }
  const total = Number(response.headers.get('content-length')) || build.size || 0
  const hash = createHash('sha256')
  let received = 0
  const bytes = Stream.fromReadableStream<Uint8Array, DownloadFailed>({
    evaluate: () => body,
    onError: (error) => failed(messageOf(error)),
  }).pipe(
    Stream.timeoutOrElse({
      duration: RELEASE_TIMEOUT_MS,
      orElse: () => Stream.fail(failed(`The download of ${build.name} stalled.`)),
    }),
    Stream.tap((chunk) => Effect.sync(() => hash.update(chunk))),
  )
  yield* writeStream(bytes, file, (size) => {
    received += size
    return total > 0 ? onProgress(Math.min(1, received / total)) : Effect.void
  })
  if (hash.digest('hex') !== expected) {
    return yield* failed(
      `${build.name} does not match its published checksum, so it was not installed. Try again.`,
    )
  }
  return undefined
})

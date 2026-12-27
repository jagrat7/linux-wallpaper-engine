import * as fs from 'node:fs'
import { tmpdir } from 'node:os'
import * as path from 'node:path'
import { Effect } from 'effect'
import fc from 'fast-check'
import { afterAll, describe, expect, it } from 'vite-plus/test'
import {
  AWWW_HOST_PROGRAM,
  IMAGE_HOST_PROGRAM,
  type HostProgramInstall,
  type InstallRoute,
} from '@wallpaperx/contracts/provider'
import { FORK_ENGINE, PACKAGED_ENGINE } from '#test/helpers/fake-commands'
import type { HealthRun, HostFacts } from './host-program.types'
import {
  acceptedFlags,
  hostProgramPackageNames,
  brokenReason,
  helpArgs,
  helpListsFlag,
  inNixProfile,
  installFailure,
  installSteps,
  isNixEnvProfile,
  missingFlags,
  outdatedReason,
  outputLines,
  packageBuilds,
  parseChecksum,
  parseNixStorePath,
  parseOsRelease,
  parsePacmanOwner,
  parseProgramVersion,
  parseRpmOwner,
  pickInstallRoute,
  pickReleaseBuild,
  programFacts,
  readInstallLine,
  releaseSource,
  unusableReason,
} from './host-program.utils'
import { releaseFolder, withReleaseFolders } from '../../utils/host'

const OMARCHY = 'NAME="Omarchy"\nPRETTY_NAME="Omarchy"\nID=omarchy\nID_LIKE=arch\n'
const UBUNTU =
  'PRETTY_NAME="Ubuntu 24.04 LTS"\nNAME="Ubuntu"\nID=ubuntu\nID_LIKE=debian\nVERSION_ID="24.04"\n'
const FEDORA = 'NAME="Fedora Linux"\nPRETTY_NAME="Fedora Linux 43"\nID=fedora\n'

const facts = (
  os: string,
  commands: string[],
  pacmanHasPackage = false,
  more: Partial<HostFacts> = {},
): HostFacts => ({
  os: parseOsRelease(os),
  arch: 'x64',
  commands: new Set(commands),
  pacmanHasPackage,
  installedPackages: [],
  provided: [],
  ...more,
})

const route = (input: Partial<InstallRoute> = {}): InstallRoute => ({
  method: 'aur',
  tool: 'yay',
  package: 'linux-wallpaperengine-git',
  elevated: true,
  ...input,
})

describe('parseOsRelease', () => {
  it('reads the id, the ids it is like and its name, quoted or not', () => {
    expect(parseOsRelease(OMARCHY)).toEqual({ id: 'omarchy', like: ['arch'], name: 'Omarchy' })
    expect(parseOsRelease("ID='fedora'\nNAME=Fedora Linux\n")).toEqual({
      id: 'fedora',
      like: [],
      name: 'Fedora Linux',
    })
  })

  it('reads an empty file as an unknown distribution', () => {
    expect(parseOsRelease('')).toEqual({ id: '', like: [], name: 'this distribution' })
  })
})

describe('pickInstallRoute', () => {
  it('builds from the AUR on an Arch derivative, with paru before yay', () => {
    expect(pickInstallRoute(PACKAGED_ENGINE, facts(OMARCHY, ['pacman', 'yay', 'pkexec']))).toEqual({
      route: route(),
    })
    expect(
      pickInstallRoute(PACKAGED_ENGINE, facts('ID=arch\n', ['pacman', 'yay', 'paru', 'pkexec'])),
    ).toEqual({ route: route({ tool: 'paru' }) })
  })

  it('takes a prebuilt package from a pacman repository that has one, such as chaotic-aur', () => {
    expect(
      pickInstallRoute(
        PACKAGED_ENGINE,
        facts('ID=cachyos\nID_LIKE=arch\n', ['pacman', 'yay', 'pkexec'], true),
      ),
    ).toEqual({ route: route({ method: 'pacman', tool: 'pacman' }) })
  })

  it('says to get an AUR helper when Arch has none', () => {
    expect(pickInstallRoute(PACKAGED_ENGINE, facts(OMARCHY, ['pacman', 'pkexec']))).toEqual({
      unsupported:
        'No AUR helper found. Install paru or yay, or install linux-wallpaperengine-git from the AUR yourself.',
    })
  })

  it('never elevates without polkit', () => {
    const choice = pickInstallRoute(PACKAGED_ENGINE, facts(OMARCHY, ['pacman', 'yay']))
    expect(choice).toEqual({ unsupported: expect.stringContaining('pkexec') })
  })

  it('uses the Nix profile on NixOS, without elevation', () => {
    expect(pickInstallRoute(PACKAGED_ENGINE, facts('ID=nixos\n', ['nix']))).toEqual({
      route: {
        method: 'nix',
        tool: 'nix',
        package: 'linux-wallpaperengine',
        elevated: false,
      },
    })
  })

  it('installs into a profile nix-env made with nix-env, never converting it', () => {
    const nixEnv = { nixEnvProfile: true }
    expect(
      pickInstallRoute(PACKAGED_ENGINE, facts(UBUNTU, ['nix', 'nix-env'], false, nixEnv)),
    ).toEqual({
      route: { method: 'nix', tool: 'nix-env', package: 'linux-wallpaperengine', elevated: false },
    })
    expect(
      pickInstallRoute(
        PACKAGED_ENGINE,
        facts(UBUNTU, ['nix', 'nix-env'], false, {
          ...nixEnv,
          ...program({ kind: 'nix', package: 'linux-wallpaperengine' }, true),
        }),
      ),
    ).toEqual({
      route: { method: 'nix', tool: 'nix-env', package: 'linux-wallpaperengine', elevated: false },
    })
    // Without nix-env there, nix profile is not used in its place
    expect(pickInstallRoute(PACKAGED_ENGINE, facts(UBUNTU, ['nix'], false, nixEnv))).toEqual({
      unsupported: expect.stringContaining('no package for Ubuntu'),
    })
  })

  it('falls back to Nix on a distribution with no package, and to the docs without it', () => {
    expect(pickInstallRoute(PACKAGED_ENGINE, facts(UBUNTU, ['nix', 'pkexec']))).toEqual({
      route: expect.objectContaining({ method: 'nix' }),
    })
    expect(pickInstallRoute(PACKAGED_ENGINE, facts(UBUNTU, ['pkexec']))).toEqual({
      unsupported:
        'linux-wallpaperengine has no package for Ubuntu 24.04 LTS. Build it from source, or install Nix and try again.',
    })
    expect(
      pickInstallRoute(PACKAGED_ENGINE, facts('ID=fedora\nNAME=Fedora Linux\n', ['dnf'])),
    ).toEqual({ unsupported: expect.stringContaining('no package for Fedora Linux') })
  })
})

const ARCH_TOOLS = ['pacman', 'yay', 'pkexec']
const NIXOS = 'NAME=NixOS\nID=nixos\n'

describe('pickInstallRoute for swaybg', () => {
  it('installs it from the distribution on Arch, Debian, Ubuntu and Fedora, and Nix on NixOS', () => {
    expect(
      pickInstallRoute(IMAGE_HOST_PROGRAM, facts(OMARCHY, ['pacman', 'pkexec', 'yay'], true)),
    ).toEqual({ route: { method: 'pacman', tool: 'pacman', package: 'swaybg', elevated: true } })
    expect(
      pickInstallRoute(IMAGE_HOST_PROGRAM, facts(UBUNTU, ['apt-get', 'pkexec', 'nix'])),
    ).toEqual({
      route: { method: 'apt', tool: 'apt-get', package: 'swaybg', elevated: true },
    })
    expect(
      pickInstallRoute(
        IMAGE_HOST_PROGRAM,
        facts('ID=debian\nNAME=Debian\n', ['apt-get', 'pkexec']),
      ),
    ).toEqual({ route: expect.objectContaining({ method: 'apt' }) })
    expect(pickInstallRoute(IMAGE_HOST_PROGRAM, facts(FEDORA, ['dnf', 'pkexec']))).toEqual({
      route: { method: 'dnf', tool: 'dnf', package: 'swaybg', elevated: true },
    })
    expect(pickInstallRoute(IMAGE_HOST_PROGRAM, facts('ID=nixos\nNAME=NixOS\n', ['nix']))).toEqual({
      route: { method: 'nix', tool: 'nix', package: 'swaybg', elevated: false },
    })
  })

  it('never builds it from the AUR, which has no package for it', () => {
    expect(
      pickInstallRoute(IMAGE_HOST_PROGRAM, facts(OMARCHY, ['pacman', 'pkexec', 'yay'])),
    ).toEqual({
      unsupported: 'swaybg has no package for Omarchy.',
    })
  })

  it('uses Nix on Debian or Fedora without polkit, and the docs without either', () => {
    expect(pickInstallRoute(IMAGE_HOST_PROGRAM, facts(FEDORA, ['dnf', 'nix']))).toEqual({
      route: expect.objectContaining({ method: 'nix' }),
    })
    expect(pickInstallRoute(IMAGE_HOST_PROGRAM, facts(UBUNTU, ['apt-get']))).toEqual({
      unsupported:
        'swaybg has no package for Ubuntu 24.04 LTS. Build it from source, or install Nix and try again.',
    })
  })
})

describe('pickInstallRoute, with a Debian or Fedora package installed', () => {
  it('reinstalls it through apt-get or dnf', () => {
    expect(
      pickInstallRoute(
        IMAGE_HOST_PROGRAM,
        facts(UBUNTU, ['apt-get', 'pkexec'], false, program({ kind: 'apt', package: 'swaybg' })),
      ),
    ).toEqual({ route: { method: 'apt', tool: 'apt-get', package: 'swaybg', elevated: true } })
    expect(
      pickInstallRoute(
        IMAGE_HOST_PROGRAM,
        facts(FEDORA, ['dnf', 'pkexec'], false, program({ kind: 'dnf', package: 'swaybg' })),
      ),
    ).toEqual({ route: { method: 'dnf', tool: 'dnf', package: 'swaybg', elevated: true } })
  })

  it('says which tool is missing, or that pkexec is', () => {
    expect(
      pickInstallRoute(
        IMAGE_HOST_PROGRAM,
        facts(UBUNTU, ['pkexec'], false, program({ kind: 'apt', package: 'swaybg' })),
      ),
    ).toEqual({ unsupported: 'swaybg was installed with apt-get, but apt-get is not on PATH.' })
    expect(
      pickInstallRoute(
        IMAGE_HOST_PROGRAM,
        facts(FEDORA, ['dnf'], false, program({ kind: 'dnf', package: 'swaybg' })),
      ),
    ).toEqual({
      unsupported:
        "polkit's pkexec is not installed, so the app cannot ask for your password to update swaybg.",
    })
  })
})

describe('packageBuilds and hostProgramPackageNames', () => {
  it('lists a package with its -git and -bin builds, whichever it is given', () => {
    expect(packageBuilds('awww')).toEqual(['awww', 'awww-git', 'awww-bin'])
    expect(packageBuilds('linux-wallpaperengine-git')).toEqual([
      'linux-wallpaperengine',
      'linux-wallpaperengine-git',
      'linux-wallpaperengine-bin',
    ])
  })

  it('adds the packages the host program names as conflicts', () => {
    expect(hostProgramPackageNames(AWWW_HOST_PROGRAM)).toEqual([
      'awww',
      'awww-git',
      'awww-bin',
      'swww',
    ])
    expect(hostProgramPackageNames(PACKAGED_ENGINE)).toEqual([
      'linux-wallpaperengine',
      'linux-wallpaperengine-git',
      'linux-wallpaperengine-bin',
    ])
  })
})

describe('inNixProfile', () => {
  const env = { HOME: '/home/u' }
  it('tells the user profile from a system or Home Manager one', () => {
    expect(inNixProfile('/home/u/.nix-profile/bin/awww', env)).toBe(true)
    expect(inNixProfile('/home/u/.local/state/nix/profile/bin/awww', env)).toBe(true)
    expect(inNixProfile('/run/current-system/sw/bin/awww', env)).toBe(false)
    expect(inNixProfile('/etc/profiles/per-user/u/bin/awww', env)).toBe(false)
    expect(inNixProfile('/home/u/.nix-profile/bin/awww', {})).toBe(false)
  })
})

// The program on PATH, from `source`; in the user's own Nix profile when `profiled`
const program = (source: NonNullable<HostFacts['program']>['source'], profiled = false) => ({
  program: { source, inNixProfile: profiled },
})

describe('pickInstallRoute, with a build already installed', () => {
  it('updates an AUR -git build through the AUR helper, never installing the repository package over it', () => {
    expect(
      pickInstallRoute(
        AWWW_HOST_PROGRAM,
        facts(OMARCHY, ARCH_TOOLS, true, {
          ...program({ kind: 'aur', package: 'awww-git' }),
          installedPackages: ['awww-git'],
          provided: ['awww'],
        }),
      ),
    ).toEqual({ route: { method: 'aur', tool: 'yay', package: 'awww-git', elevated: true } })
    expect(
      pickInstallRoute(
        PACKAGED_ENGINE,
        facts(OMARCHY, ['pacman', 'paru', 'pkexec'], false, {
          ...program({ kind: 'aur', package: 'linux-wallpaperengine-git' }),
        }),
      ),
    ).toEqual({ route: route({ tool: 'paru' }) })
  })

  it("updates a repository package, such as chaotic-aur's -git build, with pacman", () => {
    expect(
      pickInstallRoute(
        PACKAGED_ENGINE,
        facts(OMARCHY, ARCH_TOOLS, true, {
          ...program({ kind: 'pacman', package: 'linux-wallpaperengine-git' }),
        }),
      ),
    ).toEqual({
      route: {
        method: 'pacman',
        tool: 'pacman',
        package: 'linux-wallpaperengine-git',
        elevated: true,
      },
    })
  })

  it('says how to update an AUR build when there is no helper or no pkexec', () => {
    expect(
      pickInstallRoute(
        AWWW_HOST_PROGRAM,
        facts(OMARCHY, ['pacman', 'pkexec'], true, program({ kind: 'aur', package: 'awww-git' })),
      ),
    ).toEqual({
      unsupported:
        'awww-git was built from the AUR. Install paru or yay, or update awww-git yourself.',
    })
    expect(
      pickInstallRoute(
        AWWW_HOST_PROGRAM,
        facts(OMARCHY, ['pacman', 'yay'], true, program({ kind: 'aur', package: 'awww-git' })),
      ),
    ).toEqual({ unsupported: expect.stringContaining('pkexec is not installed') })
  })

  it("updates a package in the user's Nix profile from nixpkgs", () => {
    expect(
      pickInstallRoute(
        PACKAGED_ENGINE,
        facts(
          UBUNTU,
          ['nix'],
          false,
          program({ kind: 'nix', package: 'linux-wallpaperengine' }, true),
        ),
      ),
    ).toEqual({
      route: { method: 'nix', tool: 'nix', package: 'linux-wallpaperengine', elevated: false },
    })
  })

  it("updates a package in the user's own Nix profile on NixOS too, where the app installs it", () => {
    expect(
      pickInstallRoute(
        PACKAGED_ENGINE,
        facts(
          NIXOS,
          ['nix'],
          false,
          program({ kind: 'nix', package: 'linux-wallpaperengine' }, true),
        ),
      ),
    ).toEqual({
      route: { method: 'nix', tool: 'nix', package: 'linux-wallpaperengine', elevated: false },
    })
  })

  it('leaves a Nix package from a system or Home Manager configuration to that configuration', () => {
    const fromSystem = program({ kind: 'nix', package: 'awww' }, false)
    expect(pickInstallRoute(AWWW_HOST_PROGRAM, facts(NIXOS, ['nix'], false, fromSystem))).toEqual({
      unsupported:
        'awww comes from the Nix package awww in your system or Home Manager configuration. Update it there.',
    })
    expect(
      pickInstallRoute(
        AWWW_HOST_PROGRAM,
        facts(UBUNTU, ['nix'], false, program({ kind: 'nix', package: 'awww-unstable' }, true)),
      ),
    ).toEqual({ unsupported: expect.stringContaining('`nix profile upgrade`') })
  })

  it('offers nothing over a build no package manager owns, as it would stay first on PATH', () => {
    expect(
      pickInstallRoute(
        PACKAGED_ENGINE,
        facts(OMARCHY, ARCH_TOOLS, false, program({ kind: 'path' })),
      ),
    ).toEqual({
      unsupported:
        'The linux-wallpaperengine on PATH was not installed by a package manager, so the app cannot update it. Update it the way you installed it, or remove it so the app can install linux-wallpaperengine.',
    })
  })
})

describe('pickInstallRoute, with another build installed but not on PATH', () => {
  it('will not install awww while swww, which it replaces, is installed', () => {
    expect(
      pickInstallRoute(
        AWWW_HOST_PROGRAM,
        facts(OMARCHY, ARCH_TOOLS, true, { installedPackages: ['swww'], provided: [] }),
      ),
    ).toEqual({
      unsupported:
        'swww is installed and holds another build of awww, so the app will not install awww over it. Remove swww first, or install awww yourself.',
    })
  })

  it('will not install the repository package over a -git build, nor Nix beside a pacman one', () => {
    expect(
      pickInstallRoute(
        AWWW_HOST_PROGRAM,
        facts(OMARCHY, ARCH_TOOLS, true, { installedPackages: ['awww-git', 'swww'] }),
      ),
    ).toEqual({
      unsupported: expect.stringMatching(/^awww-git and swww are installed and hold another build/),
    })
    expect(
      pickInstallRoute(
        PACKAGED_ENGINE,
        facts(OMARCHY, ['pacman', 'nix'], false, {
          installedPackages: ['linux-wallpaperengine-git'],
        }),
      ),
    ).toEqual({
      unsupported: expect.stringContaining('will not install linux-wallpaperengine over it'),
    })
  })

  it('will not install a package another installed one provides under a name it does not know', () => {
    expect(
      pickInstallRoute(AWWW_HOST_PROGRAM, facts(OMARCHY, ARCH_TOOLS, true, { provided: ['awww'] })),
    ).toEqual({
      unsupported:
        'An installed package already provides awww, so the app will not install awww over it. Remove that package first, or install awww yourself.',
    })
  })

  it('reinstalls its own package when that is all that is installed', () => {
    expect(
      pickInstallRoute(
        AWWW_HOST_PROGRAM,
        facts(OMARCHY, ARCH_TOOLS, true, { installedPackages: ['awww'], provided: ['awww'] }),
      ),
    ).toEqual({ route: { method: 'pacman', tool: 'pacman', package: 'awww', elevated: true } })
  })
})

describe('installSteps', () => {
  it('installs from a pacman repository through pkexec', () => {
    expect(installSteps(route({ method: 'pacman', tool: 'pacman' }), 'install')).toEqual([
      {
        file: 'pkexec',
        args: ['pacman', '-S', '--noconfirm', '--color', 'never', 'linux-wallpaperengine-git'],
      },
    ])
  })

  it('runs yay as the user, answering its menus and elevating pacman with pkexec', () => {
    expect(installSteps(route(), 'install')).toEqual([
      {
        file: 'yay',
        args: [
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
          'linux-wallpaperengine-git',
        ],
      },
    ])
  })

  it('rebuilds on a reinstall, with paru skipping its review', () => {
    expect(installSteps(route({ tool: 'paru' }), 'reinstall')).toEqual([
      {
        file: 'paru',
        args: [
          '-S',
          '--noconfirm',
          '--sudo',
          'pkexec',
          '--skipreview',
          '--removemake',
          '--rebuild',
          'linux-wallpaperengine-git',
        ],
      },
    ])
  })

  it('adds the package to the Nix profile, and upgrades it in one step on a reinstall', () => {
    const nix = route({ method: 'nix', tool: 'nix', package: 'linux-wallpaperengine' })
    const profile = ['--extra-experimental-features', 'nix-command flakes', 'profile']
    expect(installSteps(nix, 'install')).toEqual([
      { file: 'nix', args: [...profile, 'install', 'nixpkgs#linux-wallpaperengine'] },
    ])
    expect(installSteps(nix, 'reinstall')).toEqual([
      { file: 'nix', args: [...profile, 'upgrade', 'linux-wallpaperengine'] },
    ])
  })

  it('installs and reinstalls with nix-env -iA in a profile nix-env made', () => {
    const nixEnv = route({ method: 'nix', tool: 'nix-env', package: 'linux-wallpaperengine' })
    for (const kind of ['install', 'reinstall'] as const) {
      expect(installSteps(nixEnv, kind)).toEqual([
        { file: 'nix-env', args: ['-f', '<nixpkgs>', '-iA', 'linux-wallpaperengine'] },
      ])
    }
  })

  it('installs with apt-get or dnf through pkexec, asking for a reinstall when broken', () => {
    const apt = route({ method: 'apt', tool: 'apt-get', package: 'swaybg' })
    const dnf = route({ method: 'dnf', tool: 'dnf', package: 'swaybg' })
    const aptArgs = ['env', 'DEBIAN_FRONTEND=noninteractive', 'apt-get', 'install', '-y']
    expect(installSteps(apt, 'install')).toEqual([{ file: 'pkexec', args: [...aptArgs, 'swaybg'] }])
    expect(installSteps(apt, 'reinstall')).toEqual([
      { file: 'pkexec', args: [...aptArgs, '--reinstall', 'swaybg'] },
    ])
    expect(installSteps(dnf, 'install')).toEqual([
      { file: 'pkexec', args: ['dnf', 'install', '-y', 'swaybg'] },
    ])
    expect(installSteps(dnf, 'reinstall')).toEqual([
      { file: 'pkexec', args: ['dnf', 'reinstall', '-y', 'swaybg'] },
    ])
  })

  it('never puts the package in a shell string: every argument is its own argv entry', () => {
    const odd = route({ package: 'pkg; rm -rf ~' })
    expect(installSteps(odd, 'install')[0].args.at(-1)).toBe('pkg; rm -rf ~')
  })
})

describe('outputLines', () => {
  it('splits on carriage returns and newlines, drops color codes and blank lines', () => {
    expect(
      outputLines('\u001B[1;32m==>\u001B[0m Making package\r\n\r[ 10%] a\r[ 20%] b\n\n'),
    ).toEqual(['==> Making package', '[ 10%] a', '[ 20%] b'])
  })
})

describe('readInstallLine', () => {
  const start: HostProgramInstall = {
    kind: 'install',
    route: route(),
    state: 'running',
    phase: 'starting',
    output: [],
    startedAt: 0,
  }
  const read = (lines: string[]) => lines.reduce(readInstallLine, start)

  it('follows an AUR build through its phases, with CMake percent as progress', () => {
    expect(read([':: Resolving dependencies...']).phase).toBe('resolving')
    expect(read([':: (1/1) Downloaded PKGBUILD', 'Cloning into ...']).phase).toBe('downloading')
    const building = read(['==> Making package: linux-wallpaperengine-git', '[ 42%] Building CXX'])
    expect(building).toMatchObject({ phase: 'building', progress: 0.42 })
    const installing = read([
      '[100%] Built target',
      'checking package integrity...',
      '(1/2) installing lz4',
    ])
    expect(installing).toMatchObject({ phase: 'installing', progress: 0.5 })
  })

  it('drops the progress of an earlier phase, and keeps it through lines that say nothing', () => {
    const building = read(['==> Starting build()...', '[ 30%] Building'])
    expect(readInstallLine(building, 'warning: unused variable')).toMatchObject({
      phase: 'building',
      progress: 0.3,
    })
    expect(readInstallLine(building, 'loading packages...').progress).toBeUndefined()
  })

  it('reads what Nix writes', () => {
    expect(read(['these 3 paths will be fetched (40 MiB download)']).phase).toBe('resolving')
    expect(
      read(["copying path '/nix/store/abc-linux-wallpaperengine' from 'https://cache'"]).phase,
    ).toBe('downloading')
  })

  it('reads what apt-get and dnf write', () => {
    expect(read(['Reading package lists...']).phase).toBe('resolving')
    expect(read(['Get:1 http://archive.ubuntu.com/ubuntu noble/universe amd64 swaybg']).phase).toBe(
      'downloading',
    )
    expect(read(['Unpacking swaybg (1.2.0-1) ...']).phase).toBe('installing')
    expect(read(['Setting up swaybg (1.2.0-1) ...']).phase).toBe('installing')
    expect(read(['Dependencies resolved.']).phase).toBe('resolving')
    expect(read(['Downloading Packages:']).phase).toBe('downloading')
    expect(read(['Running transaction']).phase).toBe('installing')
  })

  it('keeps only the last lines', () => {
    const lines = Array.from({ length: 30 }, (_, index) => `line ${index}`)
    const install = read(lines)
    expect(install.output).toHaveLength(12)
    expect(install.output.at(-1)).toBe('line 29')
  })
})

describe('installFailure', () => {
  const pacman = { file: 'pkexec', args: ['pacman', '-S', 'linux-wallpaperengine-git'] }
  const yay = { file: 'yay', args: ['-S', '--sudo', 'pkexec', 'linux-wallpaperengine-git'] }

  it('says the password prompt was dismissed or refused', () => {
    expect(installFailure({ step: pacman, exit: { code: 126, signal: null }, output: [] })).toBe(
      'The password prompt was dismissed.',
    )
    expect(
      installFailure({
        step: yay,
        exit: { code: 1, signal: null },
        output: ['Error executing command as another user: Not authorized'],
      }),
    ).toBe('Admin rights were not granted.')
  })

  it('says when no polkit agent can show the prompt', () => {
    expect(
      installFailure({
        step: pacman,
        exit: { code: 127, signal: null },
        output: ['Error executing command as another user: No authentication agent found.'],
      }),
    ).toBe('No polkit authentication agent is running, so the password prompt could not open.')
  })

  it('names the tool and its last error line otherwise', () => {
    expect(
      installFailure({
        step: yay,
        exit: { code: 1, signal: null },
        output: ['==> Starting build()...', 'make: *** [all] Error 2', 'cleaning up'],
      }),
    ).toBe('yay exited with code 1: make: *** [all] Error 2')
    expect(installFailure({ step: pacman, exit: { code: 1, signal: null }, output: [] })).toBe(
      'pacman exited with code 1.',
    )
  })

  it("names apt-get, not pkexec or env, and takes apt-get's E: line", () => {
    const apt = {
      file: 'pkexec',
      args: ['env', 'DEBIAN_FRONTEND=noninteractive', 'apt-get', 'install', '-y', 'swaybg'],
    }
    expect(
      installFailure({
        step: apt,
        exit: { code: 100, signal: null },
        output: ['Reading package lists...', 'E: Unable to locate package swaybg'],
      }),
    ).toBe('apt-get exited with code 100: E: Unable to locate package swaybg')
  })

  it('says when the tool could not be started', () => {
    expect(
      installFailure({
        step: yay,
        exit: { code: null, signal: null, error: 'spawn yay ENOENT' },
        output: [],
      }),
    ).toBe('Could not run yay: spawn yay ENOENT')
  })
})

describe('brokenReason', () => {
  const run = { code: 0, signal: null, timedOut: false, stdout: '', stderr: '' }

  it('passes a host program that started, whatever its exit code, or that ran too long', () => {
    expect(brokenReason(run)).toBeUndefined()
    expect(brokenReason({ ...run, code: 1, stderr: 'Unknown option --help' })).toBeUndefined()
    expect(brokenReason({ ...run, code: null, signal: 'SIGKILL', timedOut: true })).toBeUndefined()
  })

  it("passes a host program stopped from outside, as by the app's own pkill", () => {
    for (const signal of ['SIGTERM', 'SIGKILL', 'SIGHUP', 'SIGINT'] as const) {
      expect(brokenReason({ ...run, code: null, signal })).toBeUndefined()
    }
  })

  it('names a library the loader cannot find, as after a system update', () => {
    expect(
      brokenReason({
        ...run,
        code: 127,
        stderr:
          'linux-wallpaperengine: error while loading shared libraries: libavcodec.so.61: cannot open shared object file: No such file or directory\n',
      }),
    ).toBe(
      'error while loading shared libraries: libavcodec.so.61: cannot open shared object file: No such file or directory',
    )
  })

  it('counts a crash, exit code 127 and a file that cannot be run as broken', () => {
    expect(brokenReason({ ...run, code: null, signal: 'SIGSEGV' })).toBe('it crashed (SIGSEGV)')
    expect(brokenReason({ ...run, code: 127 })).toBe('it exits with code 127')
    expect(brokenReason({ ...run, code: null, errorCode: 'ENOEXEC' })).toBe(
      'it cannot be run (ENOEXEC)',
    )
  })
})

// ── Versions ────────────────────────────────────────────────────────────────

// linux-wallpaperengine's --help as our fork's release and upstream print it, and awww's `img --help` as clap
// prints it (fixtures/, shared with the fake programs in #test/helpers/fake-commands)
const fixture = (name: string) =>
  fs.readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')
const ENGINE_HELP = fixture('linux-wallpaperengine-help.txt')
const UPSTREAM_ENGINE_HELP = fixture('linux-wallpaperengine-help-upstream.txt')
const AWWW_IMG_HELP = fixture('awww-img-help.txt')

// The same, from a build before --playlist and --disable-particles
const OLD_ENGINE_HELP = ENGINE_HELP.split('\n')
  .filter((line) => !/--playlist |--disable-particles /.test(line))
  .join('\n')

const ran = (stdout: string, extra: Partial<HealthRun> = {}): HealthRun => ({
  code: 0,
  signal: null,
  timedOut: false,
  stdout,
  stderr: '',
  ...extra,
})

describe('helpListsFlag', () => {
  it('finds a long flag listed on its own or after its short form', () => {
    expect(helpListsFlag(ENGINE_HELP, '--noautomute')).toBe(true)
    expect(helpListsFlag(ENGINE_HELP, '--volume')).toBe(true)
    expect(helpListsFlag(ENGINE_HELP, '--set-property')).toBe(true)
    expect(helpListsFlag(AWWW_IMG_HELP, '--outputs')).toBe(true)
  })

  it('does not take a flag that only starts another', () => {
    expect(helpListsFlag('  --screen-root    The screen', '--screen')).toBe(false)
    expect(helpListsFlag('  --disable-mouse  Disables', '--disable')).toBe(false)
    expect(helpListsFlag(AWWW_IMG_HELP, '--no-cache')).toBe(false)
  })
})

describe('missingFlags', () => {
  it('lists every required flag the help leaves out, in order', () => {
    const { flags } = PACKAGED_ENGINE.requires!
    expect(missingFlags(ENGINE_HELP, flags)).toEqual([])
    expect(missingFlags(OLD_ENGINE_HELP, flags)).toEqual(['--playlist', '--disable-particles'])
  })
})

describe('unusableReason', () => {
  it('passes a version whose help lists every flag the renderer passes', () => {
    expect(unusableReason(PACKAGED_ENGINE, ran(ENGINE_HELP))).toBeUndefined()
  })

  it('names the missing flags and the release that has them', () => {
    expect(unusableReason(PACKAGED_ENGINE, ran(OLD_ENGINE_HELP))).toBe(
      'This version of linux-wallpaperengine cannot be used: `linux-wallpaperengine` has no --playlist, --disable-particles. linux-wallpaperengine 1.2.0 or later is needed.',
    )
    expect(
      unusableReason(
        AWWW_HOST_PROGRAM,
        ran('Usage: awww img [OPTIONS] <IMAGE>\n  -o, --outputs <O>'),
      ),
    ).toBe(
      'This version of awww cannot be used: `awww img` has no --namespace, --resize, --transition-type. awww 0.12.0 or later is needed.',
    )
  })

  it('reads help printed to stderr too', () => {
    expect(
      unusableReason(PACKAGED_ENGINE, ran('', { code: 1, stderr: ENGINE_HELP })),
    ).toBeUndefined()
  })

  it('says nothing when the help could not be read, or the host program requires nothing', () => {
    const empty = ran('')
    // Stopped from outside before it printed: the help says nothing, so no flag is missing
    for (const signal of ['SIGTERM', 'SIGKILL', 'SIGHUP', 'SIGINT'] as const) {
      expect(unusableReason(PACKAGED_ENGINE, { ...empty, code: null, signal })).toBeUndefined()
      expect(acceptedFlags(AWWW_HOST_PROGRAM, { ...empty, code: null, signal })).toBeUndefined()
    }
    expect(unusableReason(PACKAGED_ENGINE, { ...empty, timedOut: true })).toBeUndefined()
    expect(unusableReason(PACKAGED_ENGINE, { ...empty, errorCode: 'ENOEXEC' })).toBe(undefined)
    expect(
      unusableReason(PACKAGED_ENGINE, {
        ...empty,
        code: 127,
        stderr: 'error while loading shared libraries: libfoo.so',
      }),
    ).toBeUndefined()
    const { requires: _none, ...bare } = PACKAGED_ENGINE
    expect(unusableReason(bare, empty)).toBeUndefined()
  })
})

describe('the fork', () => {
  it('reads a build of upstream, or of another fork, as unusable', () => {
    expect(unusableReason(FORK_ENGINE, ran(ENGINE_HELP))).toBeUndefined()
    expect(unusableReason(FORK_ENGINE, ran(UPSTREAM_ENGINE_HELP))).toBe(
      'This version of linux-wallpaperengine cannot be used: `linux-wallpaperengine` has no --headless, --frame-stream. linux-wallpaperengine 1.2.0 or later from jagrat7/wallpaperengine is needed.',
    )
  })
})

// Where a build the app downloaded from our fork came from
const fromFork = (version: string) => ({
  source: { kind: 'release', package: 'jagrat7/wallpaperengine' } as const,
  version,
})

describe('parseProgramVersion', () => {
  it('reads a bare or v-prefixed version printed to stdout with exit code 0', () => {
    expect(parseProgramVersion(ran('1.2.0\n'))).toBe('1.2.0')
    expect(parseProgramVersion(ran('  v1.3.3 \n'))).toBe('1.3.3')
    expect(parseProgramVersion(ran('1.2.0-rc.1\n'))).toBe('1.2.0-rc.1')
    expect(parseProgramVersion(ran('1.2\n', { stderr: 'warning: harmless\n' }))).toBe('1.2')
  })

  it('ignores non-zero exits, interrupted runs, and anything other than a single version line', () => {
    expect(parseProgramVersion(ran('1.2.0\n', { code: 1 }))).toBeUndefined()
    expect(parseProgramVersion(ran('1.2.0\n', { timedOut: true }))).toBeUndefined()
    expect(parseProgramVersion(ran('1.2.0\n', { code: null, signal: 'SIGTERM' }))).toBeUndefined()
    expect(parseProgramVersion(ran(''))).toBeUndefined()
    expect(parseProgramVersion(ran('linux-wallpaperengine 1.2.0\n'))).toBeUndefined()
    expect(parseProgramVersion(ran('1.2.0\nextra\n'))).toBeUndefined()
    expect(parseProgramVersion(ran('nightly\n'))).toBeUndefined()
    expect(parseProgramVersion(ran(ENGINE_HELP))).toBeUndefined()
  })
})

describe('outdatedReason', () => {
  it('reads a download older than the release the app ships with as unusable', () => {
    expect(outdatedReason(FORK_ENGINE, fromFork('1.1.9'))).toBe(
      'This version of linux-wallpaperengine is too old for this version of the app: 1.1.9 is installed, 1.2.0 or later is needed.',
    )
    expect(outdatedReason(FORK_ENGINE, fromFork('1.2.0-rc.1'))).toEqual(
      expect.stringContaining('1.2.0-rc.1 is installed'),
    )
  })

  it('reads any fork build whose binary reported an older version as unusable, whatever its source', () => {
    const origins = [
      { source: { kind: 'path' } as const },
      { source: { kind: 'nix', package: 'linux-wallpaperengine' } as const, version: '1.1.9' },
      {
        source: { kind: 'aur', package: 'linux-wallpaperengine-fork-git' } as const,
        version: 'r1800.b5a38a6',
      },
      { source: { kind: 'pacman', package: 'linux-wallpaperengine' } as const, version: '1.1.9' },
    ]
    for (const origin of origins) {
      expect(outdatedReason(FORK_ENGINE, origin, '1.1.9')).toBe(
        'This version of linux-wallpaperengine is too old for this version of the app: 1.1.9 is installed, 1.2.0 or later is needed.',
      )
      expect(outdatedReason(FORK_ENGINE, origin, '1.2.0')).toBeUndefined()
      expect(outdatedReason(FORK_ENGINE, origin, '1.3.3')).toBeUndefined()
    }
  })

  it('passes that release and newer ones, and leaves distro versions and non-release host programs alone', () => {
    expect(outdatedReason(FORK_ENGINE, fromFork('1.2.0'))).toBeUndefined()
    expect(outdatedReason(FORK_ENGINE, fromFork('1.10.0'))).toBeUndefined()
    expect(outdatedReason(FORK_ENGINE, fromFork('nightly'))).toBeUndefined()
    expect(
      outdatedReason(FORK_ENGINE, {
        source: { kind: 'aur', package: 'linux-wallpaperengine-git' },
        version: '0.1',
      }),
    ).toBeUndefined()
    expect(outdatedReason(PACKAGED_ENGINE, { source: { kind: 'path' } }, '1.0.0')).toBeUndefined()
    expect(outdatedReason(AWWW_HOST_PROGRAM, { source: { kind: 'path' } }, '0.1.0')).toBeUndefined()
  })

  it('makes an outdated download or fork build on PATH unusable in its facts', () => {
    expect(programFacts(FORK_ENGINE, ran(ENGINE_HELP), fromFork('1.0.0'))).toEqual({
      ...fromFork('1.0.0'),
      unusable: expect.stringContaining('1.0.0 is installed, 1.2.0 or later is needed'),
      accepts: ['--headless', '--frame-stream', '--properties-file'],
    })
    expect(
      programFacts(FORK_ENGINE, ran(ENGINE_HELP), { source: { kind: 'path' } }, '1.1.9'),
    ).toEqual({
      source: { kind: 'path' },
      version: '1.1.9',
      unusable: expect.stringContaining('1.1.9 is installed, 1.2.0 or later is needed'),
      accepts: ['--headless', '--frame-stream', '--properties-file'],
    })
    expect(
      programFacts(
        FORK_ENGINE,
        ran(ENGINE_HELP),
        {
          source: { kind: 'aur', package: 'linux-wallpaperengine-fork-git' },
          version: 'r1800.abc',
        },
        '1.1.9',
      ),
    ).toEqual({
      source: { kind: 'aur', package: 'linux-wallpaperengine-fork-git' },
      version: '1.1.9',
      unusable: expect.stringContaining('1.1.9 is installed, 1.2.0 or later is needed'),
      accepts: ['--headless', '--frame-stream', '--properties-file'],
    })
  })
})

describe('acceptedFlags', () => {
  it('lists the optional flags the help has, so a renderer passes only those', () => {
    expect(acceptedFlags(AWWW_HOST_PROGRAM, ran(AWWW_IMG_HELP))).toEqual([])
    expect(
      acceptedFlags(
        AWWW_HOST_PROGRAM,
        ran(`${AWWW_IMG_HELP}      --no-cache  Do not write a cache entry\n`),
      ),
    ).toEqual(['--no-cache'])
    expect(acceptedFlags(AWWW_HOST_PROGRAM, ran('', { timedOut: true }))).toBeUndefined()
    expect(acceptedFlags(PACKAGED_ENGINE, ran(UPSTREAM_ENGINE_HELP))).toEqual([])
    expect(acceptedFlags(PACKAGED_ENGINE, ran(ENGINE_HELP))).toEqual([
      '--headless',
      '--frame-stream',
      '--properties-file',
    ])
    expect(
      acceptedFlags(PACKAGED_ENGINE, ran(ENGINE_HELP + '\nScene features (layer-keyframes).')),
    ).toContain('layer-keyframes')
    expect(
      acceptedFlags(IMAGE_HOST_PROGRAM, ran('  --output\n  --image\n  --mode\n')),
    ).toBeUndefined()
  })
})

describe('helpArgs', () => {
  it('runs --help unless the host program names its own help command', () => {
    expect(helpArgs(PACKAGED_ENGINE)).toEqual(['--help'])
    expect(helpArgs(AWWW_HOST_PROGRAM)).toEqual(['img', '--help'])
  })
})

describe('parsePacmanOwner', () => {
  it('reads the package and its version without the release number', () => {
    expect(parsePacmanOwner('/usr/bin/awww is owned by awww 0.12.1-2\n')).toEqual({
      package: 'awww',
      version: '0.12.1',
    })
    expect(
      parsePacmanOwner(
        '/usr/bin/linux-wallpaperengine is owned by linux-wallpaperengine-git r1520.a76a18a-1\n',
      ),
    ).toEqual({ package: 'linux-wallpaperengine-git', version: 'r1520.a76a18a' })
    expect(parsePacmanOwner('1:2.3-4')).toBeUndefined()
  })
})

describe('parseRpmOwner', () => {
  it('reads the package and version that own a file on Fedora', () => {
    expect(parseRpmOwner('swaybg 1.2.1\n')).toEqual({ package: 'swaybg', version: '1.2.1' })
    expect(parseRpmOwner('file /usr/bin/x is not owned by any package\n')).toBeUndefined()
  })
})

describe('parseNixStorePath', () => {
  it('splits the store name where the version starts', () => {
    expect(
      parseNixStorePath('/nix/store/0123456789abcdfghijklmnpqrsvwxyz-swaybg-1.2.1/bin/swaybg'),
    ).toEqual({ package: 'swaybg', version: '1.2.1' })
    expect(
      parseNixStorePath(
        '/nix/store/0123456789abcdfghijklmnpqrsvwxyz-linux-wallpaperengine-0-unstable-2026-10-28/bin/linux-wallpaperengine',
      ),
    ).toEqual({ package: 'linux-wallpaperengine', version: '0-unstable-2026-10-28' })
    expect(
      parseNixStorePath('/nix/store/0123456789abcdfghijklmnpqrsvwxyz-my-tool/bin/my-tool'),
    ).toEqual({ package: 'my-tool' })
    expect(parseNixStorePath('/usr/bin/swaybg')).toBeUndefined()
  })
})

describe('programFacts', () => {
  it('joins where it came from with what the help run said', () => {
    const origin = {
      source: { kind: 'aur', package: 'linux-wallpaperengine-git' } as const,
      version: 'r1400.abc',
    }
    expect(programFacts(PACKAGED_ENGINE, ran(OLD_ENGINE_HELP), origin)).toEqual({
      ...origin,
      unusable: expect.stringContaining('has no --playlist, --disable-particles'),
      accepts: ['--headless', '--frame-stream', '--properties-file'],
    })
    expect(
      programFacts(PACKAGED_ENGINE, ran('', { code: null, signal: 'SIGSEGV' }), {
        source: { kind: 'path' },
      }),
    ).toEqual({ source: { kind: 'path' }, broken: 'it crashed (SIGSEGV)' })
  })
})

const nixEnv = (env: NodeJS.ProcessEnv) => Effect.runPromise(isNixEnvProfile(env))

describe('isNixEnvProfile', () => {
  const root = fs.mkdtempSync(path.join(tmpdir(), 'lwe-nix-profile-'))
  afterAll(() => fs.rmSync(root, { recursive: true, force: true }))
  let count = 0
  // A home whose profile holds `files`, at ~/.nix-profile or at the XDG one
  const home = (files: string[], at: 'home' | 'xdg' = 'home') => {
    const dir = path.join(root, String((count += 1)))
    const profile =
      at === 'home' ? path.join(dir, '.nix-profile') : path.join(dir, '.local/state/nix/profile')
    fs.mkdirSync(profile, { recursive: true })
    for (const file of files) fs.writeFileSync(path.join(profile, file), '')
    return { HOME: dir }
  }

  it('is true only for a profile with a manifest.nix and no manifest.json', async () => {
    expect(await nixEnv(home(['manifest.nix']))).toBe(true)
    expect(await nixEnv(home(['manifest.nix'], 'xdg'))).toBe(true)
    expect(await nixEnv(home(['manifest.json']))).toBe(false)
    expect(await nixEnv(home(['manifest.json', 'manifest.nix']))).toBe(false)
    expect(await nixEnv(home([]))).toBe(false)
    expect(await nixEnv({ HOME: path.join(root, 'nobody') })).toBe(false)
    expect(await nixEnv({})).toBe(false)
  })
})

// ── Releases ────────────────────────────────────────────────────────────────

const USER_DATA = '/home/u/.config/linux-wallpaper-engine'
const ENGINE_BIN = `${USER_DATA}/backends/linux-wallpaperengine/current`

describe('the release route', () => {
  it('downloads the release on any x86_64 distribution, whatever is on PATH or installed', () => {
    const release: { route: InstallRoute } = {
      route: {
        method: 'release',
        tool: 'github',
        package: 'jagrat7/wallpaperengine',
        elevated: false,
      },
    }
    expect(pickInstallRoute(FORK_ENGINE, facts(OMARCHY, ['pacman', 'yay', 'pkexec']))).toEqual(
      release,
    )
    expect(pickInstallRoute(FORK_ENGINE, facts(UBUNTU, []))).toEqual(release)
    expect(pickInstallRoute(FORK_ENGINE, facts(FEDORA, ['dnf']))).toEqual(release)
    expect(
      pickInstallRoute(
        FORK_ENGINE,
        facts(OMARCHY, ['pacman'], false, {
          ...program({ kind: 'aur', package: 'linux-wallpaperengine-git' }),
          installedPackages: ['linux-wallpaperengine-git'],
        }),
      ),
    ).toEqual(release)
    expect(installSteps(release.route, 'install')).toEqual([])
  })

  it('has none on NixOS or another architecture', () => {
    expect(pickInstallRoute(FORK_ENGINE, facts('ID=nixos\n', ['nix']))).toEqual({
      unsupported:
        'The linux-wallpaperengine build the app downloads does not run on NixOS. Install the wallpaperx Nix package, which brings linux-wallpaperengine.',
    })
    expect(
      pickInstallRoute(FORK_ENGINE, facts(OMARCHY, ['pacman'], false, { arch: 'arm64' })),
    ).toEqual({ unsupported: 'linux-wallpaperengine is built for x86_64 only.' })
  })
})

describe('withReleaseFolders', () => {
  it('puts the downloaded build first, once, keeping the rest in order', () => {
    const hostPrograms = [FORK_ENGINE, IMAGE_HOST_PROGRAM, AWWW_HOST_PROGRAM]
    expect(withReleaseFolders('/usr/bin:/bin', USER_DATA, hostPrograms)).toBe(
      `${ENGINE_BIN}:/usr/bin:/bin`,
    )
    expect(withReleaseFolders(undefined, USER_DATA, hostPrograms)).toBe(ENGINE_BIN)
    expect(withReleaseFolders('', USER_DATA, [IMAGE_HOST_PROGRAM])).toBe('')
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom('/usr/bin', '/bin', '/opt/x', ENGINE_BIN, ''), { maxLength: 6 }),
        (entries) => {
          const once = withReleaseFolders(entries.join(':'), USER_DATA, hostPrograms)
          const parts = once.split(':')
          expect(parts[0]).toBe(ENGINE_BIN)
          expect(parts.filter((entry) => entry === ENGINE_BIN)).toHaveLength(1)
          expect(parts.slice(1)).toEqual(entries.filter((entry) => entry && entry !== ENGINE_BIN))
          expect(withReleaseFolders(once, USER_DATA, hostPrograms)).toBe(once)
        },
      ),
    )
  })
})

describe('releaseSource', () => {
  const folder = releaseFolder(USER_DATA, FORK_ENGINE)

  it('names a file under a downloaded build by its repository and tag', () => {
    expect(releaseSource(`${folder}/v1.2.0/linux-wallpaperengine`, USER_DATA, FORK_ENGINE)).toEqual(
      {
        source: { kind: 'release', package: 'jagrat7/wallpaperengine' },
        version: '1.2.0',
      },
    )
    expect(
      releaseSource(`${folder}/nightly/linux-wallpaperengine`, USER_DATA, FORK_ENGINE),
    ).toMatchObject({
      version: 'nightly',
    })
  })

  it('says nothing about any other file, or a hostProgram without a release', () => {
    for (const file of [
      '/usr/bin/linux-wallpaperengine',
      `${folder}/linux-wallpaperengine`,
      folder,
      `${USER_DATA}/backends/other/v1/linux-wallpaperengine`,
      `${folder}/../../x/v1/linux-wallpaperengine`,
    ]) {
      expect(releaseSource(file, USER_DATA, FORK_ENGINE)).toBeUndefined()
    }
    expect(
      releaseSource(`${folder}/v1/linux-wallpaperengine`, USER_DATA, PACKAGED_ENGINE),
    ).toBeUndefined()
  })
})

// A release asset as GitHub lists it
const asset = (name: string, size?: number) => ({
  name,
  browser_download_url: `https://github.com/r/releases/download/v1.2.0/${name}`,
  ...(size !== undefined && { size }),
})

describe('pickReleaseBuild', () => {
  const NAME = 'linux-wallpaperengine-1.2.0-linux-x86_64.tar.gz'

  it('finds the x86_64 archive and its checksum among the assets', () => {
    expect(
      pickReleaseBuild(FORK_ENGINE, {
        tag_name: 'v1.2.0',
        assets: [asset('notes.txt'), asset(`${NAME}.sha256`), asset(NAME, 1234), { name: 7 }],
      }),
    ).toEqual({
      tag: 'v1.2.0',
      name: NAME,
      url: `https://github.com/r/releases/download/v1.2.0/${NAME}`,
      checksumUrl: `https://github.com/r/releases/download/v1.2.0/${NAME}.sha256`,
      size: 1234,
    })
  })

  it('refuses an answer it cannot read, a tag that is not a plain name, and a release without both files', () => {
    const where = 'the latest jagrat7/wallpaperengine release'
    for (const answer of [null, 'x', {}, { tag_name: 'v1', assets: 'none' }, { assets: [] }]) {
      expect(pickReleaseBuild(FORK_ENGINE, answer)).toEqual({
        error: `GitHub's answer about ${where} could not be read.`,
      })
    }
    for (const tag of ['../x', 'a/b', '.hidden', '', 'v1 2']) {
      expect(pickReleaseBuild(FORK_ENGINE, { tag_name: tag, assets: [] })).toEqual({
        error: `${where} has a tag the app cannot use: ${tag}`,
      })
    }
    expect(
      pickReleaseBuild(FORK_ENGINE, {
        tag_name: 'v1.2.0',
        assets: [
          asset(`${NAME}.sha256`),
          asset('linux-wallpaperengine-1.2.0-linux-aarch64.tar.gz'),
        ],
      }),
    ).toEqual({
      error: `${where} (v1.2.0) has no build for x86_64 Linux.`,
    })
    expect(pickReleaseBuild(FORK_ENGINE, { tag_name: 'v1.2.0', assets: [asset(NAME)] })).toEqual({
      error: `${where} (v1.2.0) has no checksum for ${NAME}.`,
    })
  })

  it('refuses a release older than the one the app ships with', () => {
    const OLD_NAME = 'linux-wallpaperengine-1.1.0-linux-x86_64.tar.gz'
    expect(
      pickReleaseBuild(FORK_ENGINE, {
        tag_name: 'v1.1.0',
        assets: [asset(OLD_NAME), asset(`${OLD_NAME}.sha256`)],
      }),
    ).toEqual({
      error:
        'The latest jagrat7/wallpaperengine release is 1.1.0, older than the 1.2.0 this version of the app needs.',
    })
  })
})

describe('parseChecksum', () => {
  const SUM = 'A'.repeat(64)

  it('reads the line for the file, as sha256sum writes it in text or binary mode', () => {
    expect(parseChecksum(`${SUM}  x.tar.gz\n`, 'x.tar.gz')).toBe('a'.repeat(64))
    expect(parseChecksum(`${'b'.repeat(64)}  y\n${SUM} *x.tar.gz\n`, 'x.tar.gz')).toBe(
      'a'.repeat(64),
    )
  })

  it('finds nothing for another file or a malformed sum', () => {
    expect(parseChecksum(`${SUM}  y.tar.gz\n`, 'x.tar.gz')).toBeUndefined()
    expect(parseChecksum(`${'a'.repeat(63)}  x.tar.gz\n`, 'x.tar.gz')).toBeUndefined()
    expect(parseChecksum('', 'x.tar.gz')).toBeUndefined()
  })
})

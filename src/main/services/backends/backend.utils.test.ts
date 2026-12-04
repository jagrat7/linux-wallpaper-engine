import { describe, expect, it } from 'vite-plus/test'
import {
  WALLPAPER_ENGINE_BACKEND,
  type BackendInstall,
  type InstallRoute,
} from '@wallpaperx/contracts/provider'
import type { HostFacts } from './backend.types'
import {
  brokenReason,
  installFailure,
  installSteps,
  outputLines,
  parseOsRelease,
  pickInstallRoute,
  readInstallLine,
} from './backend.utils'

const OMARCHY = 'NAME="Omarchy"\nPRETTY_NAME="Omarchy"\nID=omarchy\nID_LIKE=arch\n'
const UBUNTU =
  'PRETTY_NAME="Ubuntu 24.04 LTS"\nNAME="Ubuntu"\nID=ubuntu\nID_LIKE=debian\nVERSION_ID="24.04"\n'

const facts = (os: string, commands: string[], pacmanHasPackage = false): HostFacts => ({
  os: parseOsRelease(os),
  commands: new Set(commands),
  pacmanHasPackage,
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
    expect(
      pickInstallRoute(WALLPAPER_ENGINE_BACKEND, facts(OMARCHY, ['pacman', 'yay', 'pkexec'])),
    ).toEqual({ route: route() })
    expect(
      pickInstallRoute(
        WALLPAPER_ENGINE_BACKEND,
        facts('ID=arch\n', ['pacman', 'yay', 'paru', 'pkexec']),
      ),
    ).toEqual({ route: route({ tool: 'paru' }) })
  })

  it('takes a prebuilt package from a pacman repository that has one, such as chaotic-aur', () => {
    expect(
      pickInstallRoute(
        WALLPAPER_ENGINE_BACKEND,
        facts('ID=cachyos\nID_LIKE=arch\n', ['pacman', 'yay', 'pkexec'], true),
      ),
    ).toEqual({ route: route({ method: 'pacman', tool: 'pacman' }) })
  })

  it('says to get an AUR helper when Arch has none', () => {
    expect(
      pickInstallRoute(WALLPAPER_ENGINE_BACKEND, facts(OMARCHY, ['pacman', 'pkexec'])),
    ).toEqual({
      unsupported:
        'No AUR helper found. Install paru or yay, or install linux-wallpaperengine-git from the AUR yourself.',
    })
  })

  it('never elevates without polkit', () => {
    const choice = pickInstallRoute(WALLPAPER_ENGINE_BACKEND, facts(OMARCHY, ['pacman', 'yay']))
    expect(choice).toEqual({ unsupported: expect.stringContaining('pkexec') })
  })

  it('uses the Nix profile on NixOS, without elevation', () => {
    expect(pickInstallRoute(WALLPAPER_ENGINE_BACKEND, facts('ID=nixos\n', ['nix']))).toEqual({
      route: {
        method: 'nix',
        tool: 'nix',
        package: 'linux-wallpaperengine',
        elevated: false,
      },
    })
  })

  it('falls back to Nix on a distribution with no package, and to the docs without it', () => {
    expect(pickInstallRoute(WALLPAPER_ENGINE_BACKEND, facts(UBUNTU, ['nix', 'pkexec']))).toEqual({
      route: expect.objectContaining({ method: 'nix' }),
    })
    expect(pickInstallRoute(WALLPAPER_ENGINE_BACKEND, facts(UBUNTU, ['pkexec']))).toEqual({
      unsupported:
        'linux-wallpaperengine has no package for Ubuntu 24.04 LTS. Build it from source, or install Nix and try again.',
    })
    expect(
      pickInstallRoute(WALLPAPER_ENGINE_BACKEND, facts('ID=fedora\nNAME=Fedora Linux\n', ['dnf'])),
    ).toEqual({ unsupported: expect.stringContaining('no package for Fedora Linux') })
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

  it('adds the package to the Nix profile, removing it first on a reinstall', () => {
    const nix = route({ method: 'nix', tool: 'nix', package: 'linux-wallpaperengine' })
    const profile = ['--extra-experimental-features', 'nix-command flakes', 'profile']
    expect(installSteps(nix, 'install')).toEqual([
      { file: 'nix', args: [...profile, 'install', 'nixpkgs#linux-wallpaperengine'] },
    ])
    expect(installSteps(nix, 'reinstall')).toEqual([
      { file: 'nix', args: [...profile, 'remove', 'linux-wallpaperengine'], optional: true },
      { file: 'nix', args: [...profile, 'install', 'nixpkgs#linux-wallpaperengine'] },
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
  const start: BackendInstall = {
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
  const run = { code: 0, signal: null, timedOut: false, stderr: '' }

  it('passes a backend that started, whatever its exit code, or that ran too long', () => {
    expect(brokenReason(run)).toBeUndefined()
    expect(brokenReason({ ...run, code: 1, stderr: 'Unknown option --help' })).toBeUndefined()
    expect(brokenReason({ ...run, code: null, signal: 'SIGKILL', timedOut: true })).toBeUndefined()
  })

  it("passes a backend stopped from outside, as by the app's own pkill", () => {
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

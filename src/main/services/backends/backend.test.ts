import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { WALLPAPER_ENGINE_BACKEND } from '@wallpaperx/contracts/provider'
import { BackendService } from './backend'

// Every test runs fakes from a PATH that holds only them, so no real package manager,
// pkexec or sudo can run. The fakes call other programs by absolute path.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lwe-backend-'))
const savedPath = process.env.PATH
let bin: string
let osRelease: string

const script = (name: string, body: string) => {
  fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 })
}
// What a fake wrote its argv to
const argvOf = (name: string) =>
  fs
    .readFileSync(path.join(bin, `${name}.argv`), 'utf8')
    .trim()
    .split('\n')
const HEALTHY_BACKEND = 'echo Usage: linux-wallpaperengine; exit 0'
const BROKEN_BACKEND =
  'echo "linux-wallpaperengine: error while loading shared libraries: libavcodec.so.61: cannot open shared object file: No such file or directory" >&2; exit 127'
// A fake AUR helper: records its argv, writes what a build does, then installs a working backend
const yay = (extra = '') =>
  script(
    'yay',
    `for a in "$@"; do printf '%s\\n' "$a"; done > "$0.argv"
${extra}
printf ':: Resolving dependencies...\\n==> Making package: linux-wallpaperengine-git\\n[ 50%%] Building CXX object\\n'
printf '#!/bin/sh\\n${HEALTHY_BACKEND}\\n' > "${bin}/linux-wallpaperengine"
/bin/chmod 755 "${bin}/linux-wallpaperengine"
printf '(1/1) installing linux-wallpaperengine-git\\n'`,
  )

let service: BackendService
const announce = vi.fn()
const steamBackend = async () =>
  (await service.query([WALLPAPER_ENGINE_BACKEND])).get('linux-wallpaperengine')!
const settled = () =>
  vi.waitFor(
    async () => {
      expect((await steamBackend()).install?.state).not.toBe('running')
    },
    { timeout: 5000, interval: 20 },
  )

beforeEach(() => {
  bin = fs.mkdtempSync(path.join(root, 'bin-'))
  osRelease = path.join(bin, 'os-release')
  fs.writeFileSync(osRelease, 'NAME="Omarchy"\nID=omarchy\nID_LIKE=arch\n')
  // pacman knows no repository with the package, so Arch builds from the AUR
  script('pacman', 'exit 1')
  script('pkexec', 'exit 126')
  process.env.PATH = bin
  announce.mockClear()
  service = new BackendService({ osReleaseFile: osRelease, announce })
})

afterEach(() => {
  process.env.PATH = savedPath
})
afterAll(() => fs.rmSync(root, { recursive: true, force: true }))

describe('query', () => {
  it('finds a missing backend and the AUR helper that would install it', async () => {
    yay()
    expect(await steamBackend()).toEqual({
      installed: false,
      route: { method: 'aur', tool: 'yay', package: 'linux-wallpaperengine-git', elevated: true },
    })
  })

  it('says why it cannot install, so the UI links the docs', async () => {
    fs.writeFileSync(osRelease, 'PRETTY_NAME="Debian GNU/Linux 13"\nID=debian\n')
    expect(await steamBackend()).toEqual({
      installed: false,
      unsupported: expect.stringContaining('no package for Debian GNU/Linux 13'),
    })
  })

  it('passes a working backend with no route, and tells a broken one apart', async () => {
    yay()
    script('linux-wallpaperengine', HEALTHY_BACKEND)
    expect(await steamBackend()).toEqual({ installed: true })

    const broken = new BackendService({ osReleaseFile: osRelease, announce })
    script('linux-wallpaperengine', BROKEN_BACKEND)
    expect((await broken.query([WALLPAPER_ENGINE_BACKEND])).get('linux-wallpaperengine')).toEqual({
      installed: true,
      broken: expect.stringContaining('libavcodec.so.61'),
      route: expect.objectContaining({ method: 'aur' }),
    })
  })
})

describe('mutate', () => {
  it('installs through the AUR helper, elevating with pkexec, and reports each phase', async () => {
    yay()

    expect(await service.mutate({ kind: 'install', backend: WALLPAPER_ENGINE_BACKEND })).toEqual({
      success: true,
    })
    expect((await steamBackend()).install).toMatchObject({ state: 'running', kind: 'install' })
    await settled()

    expect(await steamBackend()).toEqual({ installed: true })
    expect(argvOf('yay')).toEqual([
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
    ])
    expect(announce).toHaveBeenCalled()
  })

  it('keeps a failed install with why, and lets it be tried again', async () => {
    script('yay', `echo "==> ERROR: A failure occurred in build()." >&2; exit 1`)

    await service.mutate({ kind: 'install', backend: WALLPAPER_ENGINE_BACKEND })
    await settled()

    const state = await steamBackend()
    expect(state.installed).toBe(false)
    expect(state.install).toMatchObject({
      state: 'failed',
      error: 'yay exited with code 1: ==> ERROR: A failure occurred in build().',
    })

    yay()
    expect(await service.mutate({ kind: 'install', backend: WALLPAPER_ENGINE_BACKEND })).toEqual({
      success: true,
    })
    await settled()
    expect(await steamBackend()).toEqual({ installed: true })
  })

  it('says the password prompt was dismissed when pkexec is refused', async () => {
    script('pacman', 'exit 0')

    await service.mutate({ kind: 'install', backend: WALLPAPER_ENGINE_BACKEND })
    await settled()

    expect((await steamBackend()).install).toMatchObject({
      state: 'failed',
      route: expect.objectContaining({ method: 'pacman' }),
      error: 'The password prompt was dismissed.',
    })
  })

  it('cancels a running install by stopping its process group', async () => {
    script('yay', 'echo "==> Making package: linux-wallpaperengine-git"\nexec /usr/bin/sleep 30')

    await service.mutate({ kind: 'install', backend: WALLPAPER_ENGINE_BACKEND })
    await vi.waitFor(async () => expect((await steamBackend()).install?.phase).toBe('building'))

    expect(await service.mutate({ kind: 'cancel', backend: WALLPAPER_ENGINE_BACKEND })).toEqual({
      success: true,
    })
    await settled()

    expect(await steamBackend()).toMatchObject({
      installed: false,
      install: { state: 'cancelled' },
    })
  })

  it('reinstalls a broken backend with a rebuild', async () => {
    script('linux-wallpaperengine', BROKEN_BACKEND)
    yay()
    expect((await steamBackend()).broken).toBeDefined()

    await service.mutate({ kind: 'reinstall', backend: WALLPAPER_ENGINE_BACKEND })
    await settled()

    expect(await steamBackend()).toEqual({ installed: true })
    expect(argvOf('yay')).toContain('--rebuild')
  })

  it('fails an install whose backend still does not start', async () => {
    script('linux-wallpaperengine', BROKEN_BACKEND)
    script('yay', 'exit 0')

    await service.mutate({ kind: 'reinstall', backend: WALLPAPER_ENGINE_BACKEND })
    await settled()

    expect((await steamBackend()).install).toMatchObject({
      state: 'failed',
      error: expect.stringContaining('was installed, but it does not start'),
    })
  })

  it('runs one install at a time, and refuses what needs nothing or cannot be done', async () => {
    script('yay', 'exec /usr/bin/sleep 30')
    await service.mutate({ kind: 'install', backend: WALLPAPER_ENGINE_BACKEND })

    expect(await service.mutate({ kind: 'install', backend: WALLPAPER_ENGINE_BACKEND })).toEqual({
      success: false,
      error: 'linux-wallpaperengine is being installed already.',
    })
    await service.mutate({ kind: 'cancel', backend: WALLPAPER_ENGINE_BACKEND })
    await settled()

    expect(await service.mutate({ kind: 'cancel', backend: WALLPAPER_ENGINE_BACKEND })).toEqual({
      success: false,
      error: 'linux-wallpaperengine is not being installed.',
    })

    script('linux-wallpaperengine', HEALTHY_BACKEND)
    expect(await service.mutate({ kind: 'install', backend: WALLPAPER_ENGINE_BACKEND })).toEqual({
      success: false,
      error: 'linux-wallpaperengine is already installed.',
    })

    fs.rmSync(path.join(bin, 'linux-wallpaperengine'))
    fs.rmSync(path.join(bin, 'yay'))
    expect(await service.mutate({ kind: 'install', backend: WALLPAPER_ENGINE_BACKEND })).toEqual({
      success: false,
      error: expect.stringContaining('No AUR helper found'),
    })
  })
})

import * as fs from 'node:fs'
import * as path from 'node:path'
import fc from 'fast-check'
import { afterAll, describe, expect, it } from 'vite-plus/test'
import {
  IMAGE_BACKEND,
  PROVIDER_IDS,
  RENDERER_BACKENDS,
  WALLPAPER_ENGINE_BACKEND,
  type ImageRendererId,
} from '@wallpaperx/contracts/provider'
import { providerSetup } from '@wallpaperx/contracts/utils/provider-state'
import { bootApp, onInvalidate } from '#test/helpers/app'
import { params, timeout } from '#test/helpers/arbitraries'
import { BACKEND_HELP, printText, waitFor, writeFakeAwww } from '#test/helpers/fake-commands'
import { SAMPLE_WALLPAPERS } from '#test/helpers/steam-library'
import { createTestEnv } from '#test/helpers/test-env'
import { ProviderService } from '../../services/providers/provider'
import { RendererService } from '../../services/renderers/renderer'

// provider.mutate and the catalog wallpaper.getWallpapers gives, on the real app, on a machine
// whose PATH holds only fakes: pacman, paru, yay, nix and pkexec are guarded stubs, so nothing
// is installed and no password is asked. No linux-wallpaperengine is on PATH until a fake
// installer writes one.

const env = createTestEnv({ noBackend: true, wallpapers: SAMPLE_WALLPAPERS })
afterAll(() => env.dispose())

const BACKEND = path.join(env.bin.binDir, 'linux-wallpaperengine')
// chmod is not on the sealed PATH, so a fake installer calls it by its full path
const CHMOD = ['/usr/bin/chmod', '/bin/chmod'].find((file) => fs.existsSync(file)) ?? 'chmod'
const quote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`
// Prints the real help, which lists every flag the app passes, so the install's version check passes
const HEALTHY = `${printText(BACKEND_HELP.engine)}\nexit 0`
// Bash that installs a backend that starts and that the app can drive, as a package manager would
const INSTALLS = [
  `printf '%s\\n' '#!/usr/bin/env bash' ${quote(HEALTHY)} > ${quote(BACKEND)}`,
  `${CHMOD} 755 ${quote(BACKEND)}`,
].join('\n')

describe('provider.mutate and the catalog', () => {
  it(
    'installs Steam’s backend, announcing the library, and getWallpapers shows each step',
    async () => {
      // Every route this host could pick succeeds, so the test holds on any distribution
      const answer = [
        {
          stdout: '==> Making package: x\n[ 50%] Building\n',
          script: `sleep 0.3\n${INSTALLS}`,
        },
      ]
      env.stub('pacman', [{ exitCode: 1 }])
      for (const tool of ['paru', 'yay', 'nix', 'pkexec']) env.stub(tool, answer)
      const app = await bootApp(env)
      const { inProcessCaller } = await import('../client')
      const { ProviderRpcs } = await import('../../../shared/rpc/provider')
      const { WallpaperRpcs } = await import('../../../shared/rpc/wallpaper')
      const { ProviderHandlers } = await import('./provider')
      const { WallpaperHandlers } = await import('./wallpaper')
      const provider = inProcessCaller(ProviderRpcs, ProviderHandlers, app.runtime)
      const wallpaper = inProcessCaller(WallpaperRpcs, WallpaperHandlers, app.runtime)
      const announced: string[] = []
      onInvalidate(app.runtime, (key) => announced.push(key))
      const steam = async () => {
        const { providers } = await waitFor(
          () => wallpaper('wallpaper.getWallpapers'),
          (read) => read.providers.length > 0,
        )
        return providers[0]
      }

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
        // Every provider is listed, and this version has each of them
        const { providers } = await wallpaper('wallpaper.getWallpapers')
        expect(providers.map((entry) => entry.id)).toEqual([
          'steam',
          'wallhaven',
          'dharmx',
          'bjarneo',
          'local',
          'theme',
        ])
        expect(providers.filter((entry) => entry.built === undefined)).toEqual([])
      } finally {
        await app.quit()
      }
    },
    timeout(20_000),
  )

  it(
    'hands a folder action to the provider: Steam, Wallhaven, dharmx and bjarneo refuse it, and an empty path never reaches one',
    async () => {
      const app = await bootApp(env)
      const { inProcessCaller } = await import('../client')
      const { ProviderRpcs } = await import('../../../shared/rpc/provider')
      const { SettingsRpcs } = await import('../../../shared/rpc/settings')
      const { ProviderHandlers } = await import('./provider')
      const { SettingsHandlers } = await import('./settings')
      const provider = inProcessCaller(ProviderRpcs, ProviderHandlers, app.runtime)
      const settings = inProcessCaller(SettingsRpcs, SettingsHandlers, app.runtime)
      const folderAction = fc.record({
        kind: fc.constantFrom('add-folder' as const, 'remove-folder' as const),
        path: fc.constantFrom(env.home, '~/Pictures', 'Pictures'),
      })

      try {
        await fc.assert(
          fc.asyncProperty(folderAction, async (action) => {
            expect(await provider('provider.mutate', { provider: 'steam', action })).toEqual({
              success: false,
              error: 'Steam finds its own library folders; none can be added or removed',
            })
            expect(await provider('provider.mutate', { provider: 'wallhaven', action })).toEqual({
              success: false,
              error:
                'Wallhaven downloads into a folder the app manages; none can be added or removed',
            })
            for (const id of ['dharmx', 'bjarneo'] as const) {
              expect(await provider('provider.mutate', { provider: id, action })).toEqual({
                success: false,
                error: `${id} downloads into a folder the app manages; none can be added or removed`,
              })
            }
            await expect(
              provider('provider.mutate', { provider: 'local', action: { ...action, path: '' } }),
            ).rejects.toThrow()
          }),
          params(10),
        )
        expect((await settings('settings.get')).localFolders).toEqual([])
      } finally {
        await app.quit()
      }
    },
    timeout(20_000),
  )
})

// swaybg, the image providers' backend (ADR 0010): one that prints its real help, and
// one whose loader fails, as after a system update
const SWAYBG = path.join(env.bin.binDir, 'swaybg')
const SWAYBG_HEALTHY = `${printText(BACKEND_HELP.swaybg)}\nexit 0`
const SWAYBG_BROKEN =
  'echo "swaybg: error while loading shared libraries: libcairo.so.2: cannot open shared object file" >&2; exit 127'
const writeSwaybg = (body: string | null) => {
  fs.rmSync(SWAYBG, { force: true })
  if (body !== null) fs.writeFileSync(SWAYBG, `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 })
}

describe('the catalog while the first backend checks of a launch run', () => {
  it(
    'gives the saved library alone, then announces it once and gives where the backends stand',
    async () => {
      const first = await bootApp(env)
      const saved = await first.run(first.service(ProviderService).readLibrary({ settled: true }))
      await first.quit()

      const checksEnd = path.join(env.root, 'checks-end')
      env.stub('ps', [{ script: `until [ -e '${checksEnd}' ]; do sleep 0.02; done` }])
      const app = await bootApp(env)
      const providers = app.service(ProviderService)
      try {
        await app.run(providers.readLibrary({ settled: true }))
        const announced: string[] = []
        onInvalidate(app.runtime, (key) => announced.push(key))

        const early = await app.run(providers.readCatalog())
        expect(early.wallpapers).toEqual(saved)
        expect(saved).toHaveLength(SAMPLE_WALLPAPERS.length)
        expect({ providers: early.providers, renderers: early.renderers }).toEqual({
          providers: [],
          renderers: [],
        })
        expect(announced).toEqual([])

        const next = app.run(providers.readCatalog())
        fs.writeFileSync(checksEnd, '')
        const checked = await next
        expect(checked.providers).toHaveLength(PROVIDER_IDS.length)
        expect(checked.renderers).toEqual(await app.run(app.service(RendererService).detect()))
        await waitFor(
          () => announced.length,
          (count) => count > 0,
        )
        await app.run(providers.readCatalog())
        expect(announced).toEqual(['wallpaper.getWallpapers'])
      } finally {
        await app.quit()
        env.stub('ps', [])
      }
    },
    timeout(20_000),
  )
})

describe('the catalog for the image providers', () => {
  it(
    'gives Wallhaven, dharmx, bjarneo and local swaybg as their backend, as installed as it is, and Steam linux-wallpaperengine only',
    async () => {
      const app = await bootApp(env)
      const { inProcessCaller } = await import('../client')
      const { WallpaperRpcs } = await import('../../../shared/rpc/wallpaper')
      const { WallpaperHandlers } = await import('./wallpaper')
      const wallpaper = inProcessCaller(WallpaperRpcs, WallpaperHandlers, app.runtime)
      try {
        await fc.assert(
          fc.asyncProperty(fc.constantFrom('missing', 'healthy', 'broken'), async (swaybg) => {
            for (const tool of ['dnf', 'pkexec', 'dpkg-query']) env.stub(tool, [])
            env.stub('rpm', [{ stdout: 'swaybg 1.2.1\n' }])
            writeSwaybg(
              swaybg === 'missing' ? null : swaybg === 'healthy' ? SWAYBG_HEALTHY : SWAYBG_BROKEN,
            )

            // The backend service trusts a lookup for a few seconds, so wait for this one
            const providers = await waitFor(
              async () => (await wallpaper('wallpaper.getWallpapers')).providers,
              (read) =>
                read.length > 0 &&
                read.every(({ backends }) =>
                  backends.every(
                    ({ backend, installed }) =>
                      backend?.command !== 'swaybg' || installed === (swaybg !== 'missing'),
                  ),
                ),
              { timeoutMs: timeout(10_000), intervalMs: 200 },
            )

            expect(providers.map(({ id }) => id)).toEqual([
              'steam',
              'wallhaven',
              'dharmx',
              'bjarneo',
              'local',
              'theme',
            ])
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

// awww, the other image renderer (ADR 0013): the fake client and daemon, or neither
const AWWW_FILES = ['awww', 'awww-daemon'].map((name) => path.join(env.bin.binDir, name))
const setAwww = (installed: boolean) => {
  for (const file of AWWW_FILES) fs.rmSync(file, { force: true })
  if (installed) writeFakeAwww(env.bin)
}

describe('the image renderer the user picks', () => {
  it(
    'gives the image providers the backend of the renderer that draws: the one picked if it works, else one that does',
    async () => {
      // Still images are drawn on a Wayland session with a layer shell
      const saved = {
        wayland: process.env.WAYLAND_DISPLAY,
        desktop: process.env.XDG_CURRENT_DESKTOP,
      }
      process.env.WAYLAND_DISPLAY = 'wayland-lwe-test'
      process.env.XDG_CURRENT_DESKTOP = 'Hyprland'
      const app = await bootApp(env)
      const { inProcessCaller } = await import('../client')
      const { ProviderRpcs } = await import('../../../shared/rpc/provider')
      const { SettingsRpcs } = await import('../../../shared/rpc/settings')
      const { WallpaperRpcs } = await import('../../../shared/rpc/wallpaper')
      const { ProviderHandlers } = await import('./provider')
      const { SettingsHandlers } = await import('./settings')
      const { WallpaperHandlers } = await import('./wallpaper')
      const provider = inProcessCaller(ProviderRpcs, ProviderHandlers, app.runtime)
      const settings = inProcessCaller(SettingsRpcs, SettingsHandlers, app.runtime)
      const wallpaper = inProcessCaller(WallpaperRpcs, WallpaperHandlers, app.runtime)
      try {
        await fc.assert(
          fc.asyncProperty(
            fc.boolean(),
            fc.boolean(),
            fc.constantFrom<ImageRendererId | null>(null, 'swaybg', 'awww'),
            async (swaybg, awww, choice) => {
              for (const tool of ['dnf', 'pkexec', 'dpkg-query', 'rpm']) env.stub(tool, [])
              writeSwaybg(swaybg ? SWAYBG_HEALTHY : null)
              setAwww(awww)
              await settings('settings.update', { imageRenderer: choice })

              const works: Record<string, boolean> = { swaybg, awww }
              const active: ImageRendererId =
                choice && works[choice]
                  ? choice
                  : swaybg
                    ? 'swaybg'
                    : awww
                      ? 'awww'
                      : (choice ?? 'swaybg')
              // The backend service trusts a lookup for a few seconds, so wait for this one
              const catalog = await waitFor(
                () => wallpaper('wallpaper.getWallpapers'),
                (read) =>
                  read.renderers
                    .find(({ kind }) => kind === 'image')
                    ?.options.every(({ id, installed }) => installed === works[id]) === true,
                { timeoutMs: timeout(10_000), intervalMs: 200 },
              )

              expect(catalog.renderers.find(({ kind }) => kind === 'image')).toMatchObject({
                chosen: choice,
                active,
              })
              for (const { id, backends } of catalog.providers.slice(1)) {
                expect({ id, backends: backends.map(({ backend }) => backend) }).toEqual({
                  id,
                  backends: [RENDERER_BACKENDS[active]],
                })
              }
              expect(catalog.providers[0].backends.map(({ backend }) => backend)).toEqual([
                WALLPAPER_ENGINE_BACKEND,
              ])
            },
          ),
          params(8),
        )

        // A backend action names the renderer it is for, and only one the provider uses
        expect(
          await provider('provider.mutate', {
            provider: 'steam',
            action: { kind: 'install', renderer: 'awww' },
          }),
        ).toEqual({ success: false, error: 'Steam Wallpaper Engine does not use awww.' })
        expect(
          await provider('provider.mutate', {
            provider: 'local',
            action: { kind: 'cancel', renderer: 'awww' },
          }),
        ).toMatchObject({ success: false })
      } finally {
        await app.quit()
        setAwww(false)
        for (const [key, value] of [
          ['WAYLAND_DISPLAY', saved.wayland],
          ['XDG_CURRENT_DESKTOP', saved.desktop],
        ] as const) {
          if (value === undefined) delete process.env[key]
          else process.env[key] = value
        }
      }
    },
    timeout(120_000),
  )
})

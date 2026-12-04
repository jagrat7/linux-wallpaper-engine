import * as fs from 'node:fs'
import * as path from 'node:path'
import { afterAll, describe, expect, it } from 'vite-plus/test'
import { WALLPAPER_ENGINE_BACKEND } from '@wallpaperx/contracts/provider'
import { providerSetup } from '@wallpaperx/contracts/utils/provider-state'
import { bootApp } from '#test/helpers/app'
import { timeout } from '#test/helpers/arbitraries'
import { waitFor } from '#test/helpers/fake-commands'
import { SAMPLE_WALLPAPERS } from '#test/helpers/steam-library'
import { createTestEnv } from '#test/helpers/test-env'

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
const HEALTHY = 'echo "Usage: linux-wallpaperengine [options] <background>"; exit 0'
// Bash that installs a backend that starts, as a package manager would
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
      const { invalidationService } = await import('../../services/invalidation')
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

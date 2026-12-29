import { afterAll, expect, it } from 'vite-plus/test'
import { bootApp } from '#test/helpers/app'
import { inProcessCaller } from '#test/helpers/rpc'
import { SAMPLE_WALLPAPERS } from '#test/helpers/steam-library'
import { createTestEnv } from '#test/helpers/test-env'
import { WallpaperRpcs } from '../../../shared/rpc/wallpaper'
import { WallpaperHandlers } from './wallpaper'

const env = createTestEnv({ wallpapers: SAMPLE_WALLPAPERS })
afterAll(() => env.dispose())

it('gives every provider with the library, ready or with why it is not, on the first read', async () => {
  const app = await bootApp(env)
  try {
    const { wallpapers, providers } = await inProcessCaller(
      WallpaperRpcs,
      WallpaperHandlers,
      app.runtime,
    )('wallpaper.getWallpapers')

    expect(wallpapers).toHaveLength(SAMPLE_WALLPAPERS.length)
    expect(providers.map(({ id }) => id)).toEqual([
      'steam',
      'wallhaven',
      'dharmx',
      'bjarneo',
      'local',
      'theme',
    ])
    expect(providers[0].built).toEqual({
      status: { state: 'ready' },
      wallpaperCount: SAMPLE_WALLPAPERS.length,
    })
    expect(providers.find(({ id }) => id === 'local')?.built?.status).toMatchObject({
      state: 'unavailable',
      message: expect.stringContaining('No folders'),
    })
  } finally {
    await app.quit()
  }
})

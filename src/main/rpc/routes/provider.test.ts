import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { WALLPAPER_ENGINE_BACKEND } from '@wallpaperx/contracts/provider'

const { mockBackends } = vi.hoisted(() => ({
  mockBackends: { query: vi.fn(), mutate: vi.fn() },
}))

vi.mock('../../services/backends/backend', () => ({ backendService: mockBackends }))
vi.mock('../../services/providers/provider', async () => ({
  ...(await vi.importActual<object>('../../services/providers/provider.utils')),
  PROVIDERS: [{ descriptor: { id: 'steam' } }],
}))

import { ProviderRpcs } from '../../../shared/rpc/provider'
import { inProcessCaller } from '../client'
import { ProviderHandlers } from './provider'

const call = inProcessCaller(ProviderRpcs, ProviderHandlers)
const backendIs = (state: object) =>
  mockBackends.query.mockResolvedValue(new Map([['linux-wallpaperengine', state]]))

beforeEach(() => {
  vi.resetAllMocks()
  mockBackends.mutate.mockResolvedValue({ success: true })
})

describe('provider.mutate', () => {
  it("installs the provider's missing backend", async () => {
    backendIs({ installed: false })

    expect(
      await call('provider.mutate', { provider: 'steam', action: { kind: 'install' } }),
    ).toEqual({ success: true })
    expect(mockBackends.query).toHaveBeenCalledWith([WALLPAPER_ENGINE_BACKEND])
    expect(mockBackends.mutate).toHaveBeenCalledWith({
      kind: 'install',
      backend: WALLPAPER_ENGINE_BACKEND,
    })
  })

  it('reinstalls a broken backend, or a working one when asked', async () => {
    backendIs({ installed: true, broken: 'it crashed (SIGSEGV)' })
    await call('provider.mutate', { provider: 'steam', action: { kind: 'reinstall' } })
    backendIs({ installed: true })
    await call('provider.mutate', { provider: 'steam', action: { kind: 'reinstall' } })

    expect(mockBackends.mutate).toHaveBeenCalledTimes(2)
    expect(mockBackends.mutate).toHaveBeenLastCalledWith({
      kind: 'reinstall',
      backend: WALLPAPER_ENGINE_BACKEND,
    })
  })

  it('cancels the install that is running, and nothing else', async () => {
    backendIs({ installed: false, install: { state: 'running' } })
    await call('provider.mutate', { provider: 'steam', action: { kind: 'cancel' } })
    expect(mockBackends.mutate).toHaveBeenCalledWith({
      kind: 'cancel',
      backend: WALLPAPER_ENGINE_BACKEND,
    })

    backendIs({ installed: false, install: { state: 'failed' } })
    expect(
      await call('provider.mutate', { provider: 'steam', action: { kind: 'cancel' } }),
    ).toEqual({ success: false, error: 'Nothing is being installed for Steam Wallpaper Engine.' })
  })

  it('refuses to install what is there, and providers this version does not have', async () => {
    backendIs({ installed: true })
    expect(
      await call('provider.mutate', { provider: 'steam', action: { kind: 'install' } }),
    ).toEqual({ success: false, error: 'Everything Steam Wallpaper Engine needs is installed.' })
    expect(
      await call('provider.mutate', { provider: 'wallhaven', action: { kind: 'install' } }),
    ).toEqual({ success: false, error: 'Wallhaven is not in this version yet.' })
    expect(mockBackends.mutate).not.toHaveBeenCalled()
  })
})

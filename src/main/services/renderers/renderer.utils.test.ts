import { ChildProcess } from 'node:child_process'
import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { signalBackend } from './renderer.utils'

const { mockHostExecFileAsync } = vi.hoisted(() => ({
  mockHostExecFileAsync: vi.fn(),
}))

// The debug log reads the debug-mode setting from the store, which needs Electron
vi.mock('../settings', () => ({ settingsService: { getSetting: vi.fn() } }))

vi.mock('../../utils/host', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../utils/host')>()),
  hostExecFileAsync: mockHostExecFileAsync,
}))

const withKill = (kill: ReturnType<typeof vi.fn>) => Object.assign(new ChildProcess(), { kill })

describe('signalBackend', () => {
  beforeEach(() => {
    mockHostExecFileAsync.mockReset()
  })

  it('signals the tracked process handle and skips the host fallback', async () => {
    const kill = vi.fn().mockReturnValue(true)

    const delivered = await signalBackend(
      'SIGSTOP',
      withKill(kill),
      'linux-wallpaperengine.*--screen-root.*eDP-1',
    )

    expect(delivered).toBe(true)
    expect(kill).toHaveBeenCalledWith('SIGSTOP')
    expect(mockHostExecFileAsync).not.toHaveBeenCalled()
  })

  it('reports failure when kill returns false without throwing', async () => {
    const kill = vi.fn().mockReturnValue(false)

    const delivered = await signalBackend(
      'SIGCONT',
      withKill(kill),
      'linux-wallpaperengine.*--screen-root.*eDP-1',
    )

    expect(delivered).toBe(false)
    expect(mockHostExecFileAsync).not.toHaveBeenCalled()
  })

  it('reports failure when kill throws', async () => {
    const kill = vi.fn().mockImplementation(() => {
      throw new Error('ESRCH')
    })

    const delivered = await signalBackend(
      'SIGSTOP',
      withKill(kill),
      'linux-wallpaperengine.*--screen-root.*eDP-1',
    )

    expect(delivered).toBe(false)
  })

  it('refuses to signal by bare executable name when no scoped pattern exists', async () => {
    const delivered = await signalBackend('SIGSTOP', undefined, null)

    expect(delivered).toBe(false)
    expect(mockHostExecFileAsync).not.toHaveBeenCalled()
  })

  it('sends SIGCONT via pkill when resuming without a handle', async () => {
    mockHostExecFileAsync.mockResolvedValue({ stdout: '', stderr: '' })

    const delivered = await signalBackend(
      'SIGCONT',
      undefined,
      'linux-wallpaperengine.*--screen-root.*eDP-1',
    )

    expect(delivered).toBe(true)
    expect(mockHostExecFileAsync).toHaveBeenCalledWith('pkill', [
      '-CONT',
      '-f',
      'linux-wallpaperengine.*--screen-root.*eDP-1',
    ])
  })

  it('reports failure when the host fallback rejects', async () => {
    mockHostExecFileAsync.mockRejectedValue(new Error('no process matched'))

    const delivered = await signalBackend(
      'SIGSTOP',
      undefined,
      'linux-wallpaperengine.*--screen-root.*eDP-1',
    )

    expect(delivered).toBe(false)
  })
})

import { ChildProcess } from 'node:child_process'
import { describe, expect, it, vi } from 'vite-plus/test'
import { signalBackend } from './renderer.utils'

// The debug log reads the debug-mode setting from the store, which needs Electron
vi.mock('../settings', () => ({ settingsService: { getSetting: vi.fn() } }))

const withKill = (kill: ReturnType<typeof vi.fn>) => Object.assign(new ChildProcess(), { kill })

describe('signalBackend', () => {
  it('signals the process handle', () => {
    const kill = vi.fn().mockReturnValue(true)

    expect(signalBackend('SIGSTOP', withKill(kill))).toBe(true)
    expect(kill).toHaveBeenCalledWith('SIGSTOP')
  })

  it('reports failure when kill returns false without throwing', () => {
    expect(signalBackend('SIGCONT', withKill(vi.fn().mockReturnValue(false)))).toBe(false)
  })

  it('reports failure when kill throws', () => {
    const kill = vi.fn().mockImplementation(() => {
      throw new Error('ESRCH')
    })

    expect(signalBackend('SIGSTOP', withKill(kill))).toBe(false)
  })
})

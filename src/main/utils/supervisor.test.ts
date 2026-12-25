import { describe, expect, it } from 'vite-plus/test'
import { showOutcome } from './supervisor'

describe('showOutcome', () => {
  it('says which screens show it', () => {
    expect(showOutcome({ shown: ['DP-1'], failed: [], pauseFailed: [] })).toEqual({
      success: true,
      screens: ['DP-1'],
    })
  })

  it('flags a missing backend, so the UI can offer to install it', () => {
    expect(
      showOutcome({
        shown: [],
        failed: [
          { screens: ['DP-1'], reason: 'missing-backend', message: 'awww is not installed' },
        ],
        pauseFailed: [],
      }),
    ).toEqual({ success: false, error: 'awww is not installed', missingBackend: true })
  })

  it('says only the error when a start fails for another reason', () => {
    expect(
      showOutcome({
        shown: [],
        failed: [{ screens: ['DP-1'], reason: 'exited-early', message: 'swaybg exited' }],
        pauseFailed: [],
      }),
    ).toEqual({ success: false, error: 'swaybg exited' })
  })
})

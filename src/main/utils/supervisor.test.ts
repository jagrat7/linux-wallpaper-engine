import { describe, expect, it } from 'vite-plus/test'
import { showOutcome } from './supervisor'

describe('showOutcome', () => {
  it('says which screens show it', () => {
    expect(showOutcome({ shown: ['DP-1'], failed: [], pauseFailed: [] })).toEqual({
      success: true,
      screens: ['DP-1'],
    })
  })

  it('says why nothing shows it', () => {
    expect(
      showOutcome({
        shown: [],
        failed: [
          { screens: ['DP-1'], reason: 'engine-unavailable', message: 'Lovely could not start' },
        ],
        pauseFailed: [],
      }),
    ).toEqual({ success: false, error: 'Lovely could not start' })
  })
})

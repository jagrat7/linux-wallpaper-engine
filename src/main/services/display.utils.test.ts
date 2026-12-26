import { Effect } from 'effect'
import { describe, expect, it } from 'vite-plus/test'
import { parseHyprland } from './display.utils'

const monitors = (...list: unknown[]) => Effect.runSync(parseHyprland(JSON.stringify(list)))

describe('parseHyprland', () => {
  it('sizes a scaled monitor in the units of its position', () => {
    const [left, right] = monitors(
      { name: 'DP-1', width: 3840, height: 2160, x: 0, y: 0, scale: 1.5 },
      { name: 'DP-2', width: 2560, height: 1440, x: 2560, y: 0, scale: 1 },
    )
    expect(left).toMatchObject({ width: 2560, height: 1440, resolution: '3840x2160' })
    expect(left.x + left.width).toBe(right.x)
  })

  it.each([
    [0, 2560, 1440],
    [1, 1440, 2560],
    [2, 2560, 1440],
    [3, 1440, 2560],
    [5, 1440, 2560],
  ])('turns a monitor with transform %i', (transform, width, height) => {
    expect(monitors({ name: 'DP-1', width: 2560, height: 1440, transform })).toMatchObject([
      { width, height, resolution: '2560x1440' },
    ])
  })

  it('keeps the first monitor primary, whichever has focus', () => {
    const list = monitors(
      { name: 'DP-1', width: 1920, height: 1080, focused: false },
      { name: 'DP-2', width: 1920, height: 1080, focused: true },
    )
    expect(list.map(({ primary }) => primary)).toEqual([true, false])
  })

  it('skips an entry it cannot read', () => {
    const list = monitors({ name: 'DP-1' }, 7, {
      name: 'DP-2',
      width: 1920,
      height: 1080,
    })
    expect(list.map(({ name, primary }) => [name, primary])).toEqual([['DP-2', true]])
  })
})

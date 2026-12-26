import fc from 'fast-check'
import { describe, expect, it } from 'vite-plus/test'
import { WINDOW_SCREEN, type ScreenItem } from '@wallpaperx/contracts/wallpaper'
import { params } from '#test/helpers/arbitraries'
import { distinctPlacements, onScreens, restartPlacements } from './supervisor.utils'
import type { ScreenState } from '@wallpaperx/contracts/supervisor'

const SCREENS = ['eDP-1', 'HDMI-1', 'DP-1', 'DP-2']

const anyItem = fc.record(
  {
    kind: fc.constant('wallpaper-engine' as const),
    wallpaperId: fc.constantFrom('steam:1' as const, 'steam:2' as const, 'steam:3' as const),
    playlistId: fc.constantFrom('evening', 'morning'),
  },
  { requiredKeys: ['kind', 'wallpaperId'] },
)

/** What the supervisor knows of each screen, the window-mode screen among them. */
const current = fc
  .uniqueArray(
    fc.record({
      screen: fc.constantFrom(...SCREENS, WINDOW_SCREEN),
      item: anyItem,
      paused: fc.boolean(),
    }),
    { selector: (entry) => entry.screen, maxLength: 5 },
  )
  .map(
    (entries) =>
      new Map<string, ScreenState>(
        entries.map(({ screen, item, paused }) => [screen, { item, paused, live: true }]),
      ),
  )

describe('distinctPlacements', () => {
  it('gives each screen to the last placement naming it and drops empty ones', () => {
    const one: ScreenItem = { kind: 'wallpaper-engine', wallpaperId: 'steam:1' }
    const other: ScreenItem = { kind: 'wallpaper-engine', wallpaperId: 'steam:2' }

    expect(
      distinctPlacements([
        { screens: ['eDP-1', 'HDMI-1', 'eDP-1'], item: one },
        { screens: ['HDMI-1'], item: other },
        { screens: [], item: one },
      ]),
    ).toEqual([
      { screens: ['eDP-1'], item: one },
      { screens: ['HDMI-1'], item: other },
    ])
  })

  it('names every screen once, in the last placement that asks for it', () => {
    fc.assert(
      fc.property(
        fc.array(fc.record({ screens: fc.array(fc.constantFrom(...SCREENS)), item: anyItem })),
        (placements) => {
          const result = distinctPlacements(placements)
          const named = result.flatMap((placement) => placement.screens)
          expect(new Set(named).size).toBe(named.length)
          expect(new Set(named)).toEqual(new Set(placements.flatMap((p) => p.screens)))
          for (const placement of result) {
            expect(placement.screens.length).toBeGreaterThan(0)
            for (const screen of placement.screens) {
              const last = placements.findLast((asked) => asked.screens.includes(screen))
              expect(placement.item).toBe(last?.item)
            }
          }
        },
      ),
      params(200),
    )
  })
})

describe('onScreens', () => {
  it('puts every placement in the one window in window mode, else on its screens or every connected one', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            screens: fc.option(fc.subarray(SCREENS), { nil: undefined }),
            item: anyItem,
          }),
        ),
        fc.subarray(SCREENS),
        fc.boolean(),
        (placements, connected, windowMode) => {
          const placed = onScreens(placements, { windowMode, connected })
          expect(placed.map((placement) => placement.item)).toEqual(
            placements.map((placement) => placement.item),
          )
          placed.forEach(({ screens }, index) =>
            expect(screens).toEqual(
              windowMode ? [WINDOW_SCREEN] : (placements[index].screens ?? connected),
            ),
          )
        },
      ),
      params(200),
    )
  })
})

describe('restartPlacements', () => {
  it('starts screens together only when they show the same wallpaper with the same pause, and a playlist screen alone', () => {
    fc.assert(
      fc.property(current, (screens) => {
        const placed = restartPlacements(screens, false)

        // Every real screen once, the window never
        const named = placed.flatMap((placement) => placement.screens)
        expect(named.toSorted()).toEqual(
          [...screens.keys()].filter((s) => s !== WINDOW_SCREEN).toSorted(),
        )

        const groups = placed.map((placement) => {
          const states = placement.screens.map((screen) => screens.get(screen))
          for (const state of states) {
            expect(state?.item.wallpaperId).toBe(placement.item.wallpaperId)
            expect(state?.item.playlistId).toBe(placement.item.playlistId)
            expect(state?.paused).toBe(states[0]?.paused)
          }
          // Left out, so each screen keeps its own pause mark
          expect(placement.paused).toBeUndefined()
          if (placement.item.playlistId) {
            expect(placement.screens).toHaveLength(1)
            return placement.screens[0]
          }
          return `${placement.item.wallpaperId}/${states[0]?.paused}`
        })
        expect(new Set(groups).size).toBe(groups.length)
      }),
      params(300),
    )
  })

  it('puts what the window showed, or else the first screen, into the window in window mode', () => {
    fc.assert(
      fc.property(current, (screens) => {
        const shown = screens.get(WINDOW_SCREEN) ?? [...screens.values()][0]
        expect(restartPlacements(screens, true)).toEqual(
          shown ? [{ screens: [WINDOW_SCREEN], item: shown.item, paused: shown.paused }] : [],
        )
      }),
      params(200),
    )
  })
})

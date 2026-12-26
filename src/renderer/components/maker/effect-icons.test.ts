import { describe, expect, it } from 'vite-plus/test'
import { MAKER_EFFECTS } from '@wallpaperx/contracts/maker'
import { MAKER_EFFECT_GROUPS } from '@/lib/maker'
import { EFFECT_ICON_IDS } from './effect-icons'

describe('effect icons', () => {
  it('draws every effect the editor offers', () => {
    const offered = MAKER_EFFECT_GROUPS.flatMap(({ effects }) => effects.map(({ id }) => id))
    expect(offered.filter((id) => !EFFECT_ICON_IDS.includes(id))).toEqual([])
  })

  it('draws no effect the catalog does not have', () => {
    const known = new Set(MAKER_EFFECTS.map(({ id }) => id))
    expect(EFFECT_ICON_IDS.filter((id) => !known.has(id))).toEqual([])
  })
})

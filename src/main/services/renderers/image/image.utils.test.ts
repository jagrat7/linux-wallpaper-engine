import { describe, expect, it } from 'vite-plus/test'
import { IMAGE_BACKEND } from '@wallpaperx/contracts/provider'
import { swaybgArgs, swaybgMode } from './image.utils'

describe('swaybg arguments', () => {
  it('passes only the flags IMAGE_BACKEND requires, so a swaybg the check lets through takes them all', () => {
    const flags = swaybgArgs('DP-1', '/a.png', 'fill').filter((arg) => arg.startsWith('--'))
    expect(flags.toSorted()).toEqual([...(IMAGE_BACKEND.requires?.flags ?? [])].toSorted())
  })

  it("fills by default, since swaybg's own default stretches", () => {
    expect(swaybgMode('default')).toBe('fill')
    expect(swaybgMode(undefined)).toBe('fill')
    expect(swaybgMode('fit')).toBe('fit')
    expect(swaybgMode('stretch')).toBe('stretch')
  })
})

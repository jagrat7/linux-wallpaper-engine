import { describe, expect, it } from 'vite-plus/test'
import {
  AWWW_BACKEND,
  IMAGE_BACKEND,
  type KindRenderers,
  type RendererOption,
} from '@wallpaperx/contracts/provider'
import { SWWW_NOTE, imageRendererNotes, optionLabel } from './image-renderer.utils'

const swaybg: RendererOption = {
  id: 'swaybg',
  backend: IMAGE_BACKEND,
  installed: true,
  works: true,
}
const awww: RendererOption = { id: 'awww', backend: AWWW_BACKEND, installed: true, works: true }
const image = (options: RendererOption[], more: Partial<KindRenderers> = {}): KindRenderers => ({
  kind: 'image',
  options,
  chosen: null,
  active: 'swaybg',
  ...more,
})

describe('optionLabel', () => {
  it('names a renderer, and says why one cannot draw', () => {
    expect(optionLabel(awww)).toBe('awww')
    expect(optionLabel({ ...awww, works: false, installed: false })).toBe('awww (not installed)')
    expect(optionLabel({ ...awww, works: false, broken: 'awww-daemon is not on PATH' })).toBe(
      'awww (does not start)',
    )
    expect(
      optionLabel({ ...awww, works: false, unusable: 'This version of awww cannot be used' }),
    ).toBe('awww (version not supported)')
    expect(optionLabel({ ...awww, works: false, blocked: 'GNOME has no layer shell' })).toBe(
      'awww (cannot run here)',
    )
  })
})

describe('imageRendererNotes', () => {
  it('says what draws, why it fell back, and the warning of the one drawing', () => {
    const warning = 'hyprpaper is also drawing the desktop background.'
    const notes = imageRendererNotes(
      image(
        [
          { ...swaybg, warning },
          { ...awww, works: false, unusable: 'old' },
        ],
        {
          chosen: 'awww',
          fallback: 'awww is a version the app cannot use, so swaybg draws still images.',
        },
      ),
    )
    expect(notes).toEqual([
      'Drawing with swaybg.',
      'awww is a version the app cannot use, so swaybg draws still images.',
      warning,
    ])
  })

  it('says swww is not supported while awww is not installed', () => {
    expect(
      imageRendererNotes(image([swaybg, { ...awww, installed: false, works: false }])),
    ).toEqual(['Drawing with swaybg.', SWWW_NOTE])
    expect(imageRendererNotes(image([swaybg, awww]))).toEqual(['Drawing with swaybg.'])
    expect(imageRendererNotes(undefined)).toEqual([])
  })
})

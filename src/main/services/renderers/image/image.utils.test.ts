import fc from 'fast-check'
import { describe, expect, it } from 'vite-plus/test'
import { IMAGE_HOST_PROGRAM } from '@wallpaperx/contracts/provider'
import { params } from '#test/helpers/arbitraries'
import { imageScreenPattern, swaybgArgs, swaybgMode } from './image.utils'

describe('swaybgArgs', () => {
  it('passes only the flags IMAGE_HOST_PROGRAM requires, so a swaybg the check lets through takes them all', () => {
    const flags = swaybgArgs('DP-1', '/a.png', 'fill').filter((arg) => arg.startsWith('--'))
    expect(flags).toEqual(IMAGE_HOST_PROGRAM.requires?.flags)
  })

  it('gives the screen, the file and the mode each as their own argument', () => {
    expect(swaybgArgs('DP-1', '/home/u/a b; rm -rf ~.png', 'fit')).toEqual([
      '--output',
      'DP-1',
      '--image',
      '/home/u/a b; rm -rf ~.png',
      '--mode',
      'fit',
    ])
  })
})

describe('swaybgMode', () => {
  it("fills by default, since swaybg's own default stretches", () => {
    expect(swaybgMode('default')).toBe('fill')
    expect(swaybgMode(undefined)).toBe('fill')
    expect(swaybgMode('fill')).toBe('fill')
    expect(swaybgMode('fit')).toBe('fit')
    expect(swaybgMode('stretch')).toBe('stretch')
  })
})

// Screen names and paths as they come, with spaces, unicode and regular expression characters
const name = fc
  .string({ unit: 'grapheme', minLength: 1, maxLength: 12 })
  .filter((s) => !/\s/.test(s))
const file = fc
  .array(fc.string({ unit: 'grapheme', minLength: 1, maxLength: 8 }), {
    minLength: 1,
    maxLength: 3,
  })
  .map((parts) => `/${parts.map((part) => part.replaceAll('/', '_')).join('/')}`)
const commandLine = (screen: string, image: string, mode = 'fill') =>
  `swaybg ${swaybgArgs(screen, image, mode).join(' ')}`

describe('imageScreenPattern', () => {
  it('matches the swaybg it started on that screen with that image, in any mode', () => {
    fc.assert(
      fc.property(name, file, fc.constantFrom('fill', 'fit', 'stretch'), (screen, image, mode) => {
        expect(
          new RegExp(imageScreenPattern(screen, image)).test(commandLine(screen, image, mode)),
        ).toBe(true)
      }),
      params(200),
    )
  })

  it('never matches another screen or another image, however their names relate', () => {
    fc.assert(
      fc.property(name, name, file, file, (screen, otherScreen, image, otherImage) => {
        const pattern = new RegExp(imageScreenPattern(screen, image))
        if (otherScreen !== screen)
          expect(pattern.test(commandLine(otherScreen, image))).toBe(false)
        if (otherImage !== image) expect(pattern.test(commandLine(screen, otherImage))).toBe(false)
        // The compositor's own swaybg, with no --output, is never matched
        expect(pattern.test(`swaybg --image ${image} --mode fill`)).toBe(false)
      }),
      params(200),
    )
  })

  it('escapes what a regular expression would read, as in DP.1 and a b+(1).jpg', () => {
    const pattern = new RegExp(imageScreenPattern('DP.1', '/p/a b+(1).jpg'))
    expect(pattern.test(commandLine('DPx1', '/p/a b+(1).jpg'))).toBe(false)
    expect(pattern.test(commandLine('DP.1', '/p/a bb1.jpg'))).toBe(false)
  })
})

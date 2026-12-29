import fc from 'fast-check'
import { describe, expect, it } from 'vite-plus/test'
import { params } from '#test/helpers/arbitraries'
import { evaluateCondition, isCondition, type ConditionValue } from './property-condition'

const values = new Map<string, ConditionValue>([
  ['clock', true],
  ['off', false],
  ['style', 'digital'],
  ['choice', '2'],
  ['size', 1.5],
])

describe('evaluateCondition', () => {
  // The forms installed Workshop wallpapers use, and those in Wallpaper Engine's guide
  it.each([
    ['clock.value', true],
    ['clock.value == true', true],
    ['clock.value==true', true],
    ['clock.value === true', true],
    ['off.value == true', false],
    ['clock.value == 1', true],
    ['off.value != 1', true],
    ['choice.value == 2', true],
    ['choice.value === 2', false],
    ['choice.value == 2 && clock.value == 1', true],
    ["style.value !== 'cartoon' && style.value !== 'ram'", true],
    ['clock.value == true && style.value == "digital"', true],
    ['off.value || style.value == "analog"', false],
    ['size.value > 1 && size.value <= 1.5', true],
    ['!(clock.value && off.value)', true],
    ['!clock.value', false],
    ['size.value * 2 - 1 == 2', true],
    ['clock.value ? choice.value == 2 : false', true],
    ['missing.value == true', false],
    ['missing.value != true', true],
  ])('%s is %s', (condition, holds) => {
    expect(evaluateCondition(condition, values)).toBe(holds)
  })

  it.each([
    '',
    'clock',
    'clock.other == 1',
    'clock.value =',
    'clock.value = true',
    'clock.value == ',
    'clock.value; off.value',
    'clock.constructor.constructor("return 1")()',
    'window.value()',
    '(clock.value',
    'clock.value clock.value',
    '('.repeat(100) + '1' + ')'.repeat(100),
  ])('cannot read %s', (condition) => {
    expect(isCondition(condition)).toBe(false)
    expect(evaluateCondition(condition, values)).toBeNull()
  })

  it('never throws, whatever a wallpaper holds', () => {
    const piece = fc.constantFrom(
      'clock',
      '.value',
      '==',
      '&&',
      '(',
      ')',
      '!',
      '-',
      '1',
      '"a"',
      ' ',
    )
    fc.assert(
      fc.property(
        fc.oneof(
          fc.string(),
          fc.array(piece).map((all) => all.join('')),
        ),
        (condition) => {
          expect([true, false, null]).toContain(evaluateCondition(condition, values))
        },
      ),
      params(300),
    )
  })
})

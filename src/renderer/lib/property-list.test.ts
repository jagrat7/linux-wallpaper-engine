import type { WallpaperProperty } from '@wallpaperx/contracts/wallpaper'
import { describe, expect, it } from 'vite-plus/test'
import { propertySections, readShortcut } from './property-list'

const entry = (
  name: string,
  type: WallpaperProperty['type'],
  rest: Partial<WallpaperProperty> = {},
): WallpaperProperty => ({ name, type, text: name, value: '', ...rest })

const shown = (...args: Parameters<typeof propertySections>) =>
  propertySections(...args).map(({ heading, properties }) => [
    heading?.name,
    properties.map(({ name }) => name),
  ])

describe('propertySections', () => {
  it('puts what follows a group in it, up to its end or the next group', () => {
    expect(
      shown([
        entry('a', 'bool'),
        entry('one', 'group'),
        entry('b', 'bool'),
        entry('two', 'group'),
        entry('c', 'bool'),
        entry('end', 'groupend'),
        entry('d', 'bool'),
      ]),
    ).toEqual([
      [undefined, ['a']],
      ['one', ['b']],
      ['two', ['c']],
      [undefined, ['d']],
    ])
  })

  it('shows a setting only while its condition holds, for the value the user set', () => {
    const properties = [
      entry('clock', 'bool', { value: '0' }),
      entry('format', 'bool', { condition: 'clock.value == true' }),
      entry('odd', 'bool', { condition: 'clock.value ===' }),
    ]
    expect(shown(properties)).toEqual([[undefined, ['clock', 'odd']]])
    expect(shown(properties, { clock: '1' })).toEqual([[undefined, ['clock', 'format', 'odd']]])
  })

  it('hides a whole group with its heading', () => {
    const properties = [
      entry('clock', 'bool', { value: '0' }),
      entry('more', 'group', { condition: 'clock.value' }),
      entry('format', 'bool'),
      entry('end', 'groupend'),
      entry('last', 'bool'),
    ]
    expect(shown(properties)).toEqual([[undefined, ['clock', 'last']]])
  })
})

describe('readShortcut', () => {
  it('reads what was assigned and nothing else', () => {
    const shortcut = { type: 'web', path: 'https://example.com' } as const
    expect(readShortcut(JSON.stringify(shortcut))).toEqual(shortcut)
    for (const value of ['', 'web:https://example.com', '{}', '{"type":"web","path":""}'])
      expect(readShortcut(value)).toBeUndefined()
  })
})

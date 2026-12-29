import { describe, expect, it } from 'vite-plus/test'
import {
  plainPropertyText,
  propertyTextPieces,
  propertyWords,
  safePropertyUrl,
} from './property-text'

describe('propertyTextPieces', () => {
  it('reads the Markdown Wallpaper Engine does', () => {
    expect(propertyTextPieces('a **b** *c* ~~d~~ [e](https://example.com)')).toEqual([
      { text: 'a ' },
      { text: 'b', bold: true },
      { text: ' ' },
      { text: 'c', italic: true },
      { text: ' ' },
      { text: 'd', struck: true },
      { text: ' ' },
      { text: 'e', url: 'https://example.com/' },
    ])
  })

  it('applies one style inside another', () => {
    expect(propertyTextPieces('**~~a~~ [b](www.example.com)**')).toEqual([
      { text: 'a', bold: true, struck: true },
      { text: ' ', bold: true },
      { text: 'b', bold: true, url: 'https://www.example.com/' },
    ])
  })

  it('leaves escaped characters and links that lead nowhere safe as text', () => {
    expect(propertyWords('\\*a\\* 5 * 3')).toBe('*a* 5 * 3')
    expect(propertyTextPieces('[a](javascript:alert)')).toEqual([{ text: '[a](javascript:alert)' }])
  })

  it('keeps HTML as text', () => {
    expect(propertyTextPieces('<img src=x onerror=alert(1)>')).toEqual([
      { text: '<img src=x onerror=alert(1)>' },
    ])
  })
})

describe('plainPropertyText', () => {
  it('drops the tags older wallpapers have, and keeps their lines', () => {
    expect(plainPropertyText('<center><b>Hello</b><br/>you&nbsp;&amp; me</center>')).toBe(
      'Hello\nyou\u00a0& me',
    )
    expect(plainPropertyText('1 < 2 > 0')).toBe('1 < 2 > 0')
  })
})

describe('safePropertyUrl', () => {
  it.each([
    ['https://example.com/a?b#c', 'https://example.com/a?b#c'],
    ['www.example.com', 'https://www.example.com/'],
    ['mailto:me@example.com', 'mailto:me@example.com'],
    ['steam://url/CommunityFilePage/123', 'steam://url/CommunityFilePage/123'],
  ])('opens %s', (source, url) => expect(safePropertyUrl(source)).toBe(url))

  it.each([
    'javascript:alert(1)',
    'file:///etc/passwd',
    'https://user:secret@example.com',
    'mailto:me@example.com?bcc=you@example.com',
    'mailto:a@example.com,b@example.com',
    'steam://run/431960',
    'steam://url/StoreAppPage/1',
    'data:text/html,hi',
    'not a link',
  ])('does not open %s', (source) => expect(safePropertyUrl(source)).toBeUndefined())
})

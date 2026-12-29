import { expect, it } from 'vite-plus/test'
import { readEffect } from '../../../main/utils/effect-source'
import { SHADER_SNIPPETS, snippetNumber } from './shader-snippets'

it('puts in settings that Create offers, each with a name of its own', () => {
  let source = 'uniform sampler2D g_Texture0; // {"hidden":true}\n'
  const inserted = SHADER_SNIPPETS.filter(({ title }) => title !== 'Include')
  for (const { items, textures } of [...inserted, ...inserted]) {
    for (const { text } of items) source += text(snippetNumber(source, textures))
  }
  const files: Record<string, string> = {
    'effects/mine/effect.json': '{"passes":[{"material":"materials/effects/mine.json"}]}',
    'materials/effects/mine.json': '{"passes":[{"shader":"effects/mine"}]}',
    'shaders/effects/mine.frag': source,
  }
  const { properties } = readEffect('mine', (path) => files[path] ?? null)
  expect(properties).toHaveLength(2 * inserted.flatMap(({ items }) => items).length)
  expect(new Set(properties.map(({ control }) => control))).toEqual(
    new Set(['slider', 'color', 'vector', 'bool', 'combo', 'texture']),
  )
})

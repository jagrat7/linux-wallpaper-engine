import { describe, expect, it } from 'vite-plus/test'
import { alignFbxKeys } from './fbx-keys'

// The smallest FBX files with what is tested; a real one from Blender is in maker.test.ts

const SECOND = 46186158000n
const u32 = (...values: number[]) => Buffer.from(Uint32Array.from(values).buffer)
const i64 = (value: bigint) =>
  Buffer.concat([Buffer.from('L'), Buffer.from(BigInt64Array.of(value).buffer)])
const text = (value: string) =>
  Buffer.concat([Buffer.from('S'), u32(value.length), Buffer.from(value)])
const list = (type: string, data: Buffer, count: number) =>
  Buffer.concat([Buffer.from(type), u32(count, 0, data.length), data])

type Tree = [name: string, properties: Buffer[], children?: Tree[]]
const node = ([name, properties, children = []]: Tree, start: number): Buffer => {
  const own = Buffer.concat(properties)
  let end = start + 13 + name.length + own.length
  const parts = children.map((child) => {
    const data = node(child, end)
    end += data.length
    return data
  })
  if (children.length > 0) {
    parts.push(Buffer.alloc(13))
    end += 13
  }
  const head = Buffer.concat([u32(end, properties.length, own.length), Buffer.of(name.length)])
  return Buffer.concat([head, Buffer.from(name), own, ...parts])
}
const fbx = (trees: Tree[]) => {
  let file = Buffer.concat([Buffer.from('Kaydara FBX Binary  \0\x1a\0'), u32(7400)])
  for (const tree of trees) file = Buffer.concat([file, node(tree, file.length)])
  return Buffer.concat([file, Buffer.alloc(13), Buffer.from('footer')])
}
const curve = (id: bigint, keys: [second: number, value: number][]): Tree => [
  'AnimationCurve',
  [i64(id)],
  [
    [
      'KeyTime',
      [
        list(
          'l',
          Buffer.from(BigInt64Array.from(keys, ([at]) => BigInt(at) * SECOND).buffer),
          keys.length,
        ),
      ],
    ],
    [
      'KeyValueFloat',
      [list('f', Buffer.from(Float32Array.from(keys, ([, value]) => value).buffer), keys.length)],
    ],
  ],
]
const turning = (...curves: Tree[]) =>
  fbx([
    ['Objects', [], curves],
    [
      'Connections',
      [],
      curves.map((_, index): Tree => [
        'C',
        [text('OP'), i64(BigInt(index + 1)), i64(9n), text('d|X')],
      ]),
    ],
  ])

describe('alignFbxKeys', () => {
  it('gives the axes of a turn the same keys, also when they have as many at other times', () => {
    const file = turning(
      curve(1n, [
        [0, 0],
        [1, 10],
        [3, 30],
      ]),
      curve(2n, [
        [0, 0],
        [2, 40],
        [3, 0],
      ]),
    )
    expect(alignFbxKeys(file)).toEqual(
      turning(
        curve(1n, [
          [0, 0],
          [1, 10],
          [2, 20],
          [3, 30],
        ]),
        curve(2n, [
          [0, 0],
          [1, 20],
          [2, 40],
          [3, 0],
        ]),
      ),
    )
  })

  it('leaves a file as it is when they already match, or it is not a binary one', () => {
    const same = turning(
      curve(1n, [
        [0, 1],
        [1, 2],
      ]),
      curve(2n, [
        [0, 3],
        [1, 4],
      ]),
    )
    expect(alignFbxKeys(same)).toBe(same)
    const written = Buffer.from('; FBX 7.4.0 project file')
    expect(alignFbxKeys(written)).toBe(written)
  })

  it('stops at a part that says it ends before it starts', () => {
    const file = turning(curve(1n, [[0, 0]]))
    file.writeUInt32LE(27, 27)
    expect(() => alignFbxKeys(file)).toThrow(/cut short/)
  })
})

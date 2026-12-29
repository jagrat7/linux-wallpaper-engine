import { writePsdBuffer, type Layer, type Psd } from 'ag-psd'
import { describe, expect, it } from 'vite-plus/test'
import { photoshopSize, readPhotoshop } from './psd'

/** A layer of one colour. */
const painted = (
  name: string,
  [left, top, width, height]: readonly [number, number, number, number],
  color: readonly number[] = [200, 100, 50, 255],
  rest: Partial<Layer> = {},
): Layer => ({
  name,
  left,
  top,
  imageData: {
    width,
    height,
    data: Uint8ClampedArray.from({ length: width * height * 4 }, (_, at) => color[at % 4]),
  },
  ...rest,
})
const group = (name: string, ...children: Layer[]): Layer => ({ name, opened: true, children })
const open = (children: Layer[], rest: Partial<Psd> = {}) =>
  readPhotoshop(writePsdBuffer({ width: 100, height: 80, children, ...rest }))

describe('readPhotoshop', () => {
  it('reads layers with their place, look and group', () => {
    const { width, height, layers, rig } = open([
      painted('Sky', [0, 0, 100, 80]),
      {
        ...group(
          'Hero',
          painted('Face', [10, 20, 30, 10], [1, 2, 3, 255], { blendMode: 'multiply' }),
        ),
        opacity: 0.5,
      },
      painted('Off', [5, 5, 2, 2], [1, 1, 1, 255], { hidden: true }),
      painted('Empty', [5, 5, 2, 2], [0, 0, 0, 0]),
    ])
    expect([width, height, rig]).toEqual([100, 80, null])
    expect(layers).toMatchObject([
      { key: 'Sky', blend: 'Normal', visible: true, opacity: 1 },
      { key: 'Hero/Face', group: 'Hero', blend: 'Multiply', x: 10, y: 20, width: 30, height: 10 },
      { key: 'Off', visible: false },
    ])
    expect(layers[1].opacity).toBeCloseTo(0.5, 2)
    expect(layers[1].rgba.slice(0, 4)).toEqual(Uint8Array.of(1, 2, 3, 255))
  })

  it('has the merged picture only when the file does', () => {
    const { imageData } = painted('', [0, 0, 100, 80])
    imageData?.data.fill(7, 0, 4)
    expect(open([painted('Sky', [0, 0, 9, 9])], { imageData }).flat).toMatchObject({ width: 100 })
    expect(open([painted('Sky', [0, 0, 9, 9])]).flat).toBeNull()
  })

  it('cuts a layer to its mask and to the layer it is clipped to', () => {
    const { layers } = open([
      painted('Base', [10, 10, 20, 20]),
      painted('Shade', [0, 0, 20, 20], [0, 0, 0, 255], { clipping: true }),
      painted('Masked', [40, 10, 20, 20], [0, 0, 0, 255], {
        mask: {
          left: 40,
          top: 10,
          defaultColor: 0,
          imageData: painted('', [0, 0, 5, 20], [255, 255, 255, 255]).imageData,
        },
      }),
    ])
    expect(layers[1]).toMatchObject({ x: 10, y: 10, width: 10, height: 10 })
    expect(layers[2]).toMatchObject({ x: 40, y: 10, width: 5, height: 20 })
  })

  it('hides a clipped layer with the one it is clipped to', () => {
    const { layers } = open([
      painted('Base', [10, 10, 20, 20], [9, 9, 9, 255], { hidden: true }),
      painted('Shade', [10, 10, 20, 20], [0, 0, 0, 255], { clipping: true }),
    ])
    expect(layers.map(({ visible }) => visible)).toEqual([false, false])
  })

  it('tells a file’s size before reading it', () => {
    const file = writePsdBuffer({ width: 100, height: 80, children: [] })
    expect(photoshopSize(file)).toEqual({ width: 100, height: 80 })
    expect(() => photoshopSize(Buffer.from('not one'))).toThrow(/not a Photoshop file/)
  })

  it('reads a character from its Rig group', () => {
    const { rig } = open([
      painted('Notes', [0, 0, 5, 5]),
      group(
        'Rig',
        group(
          'Body',
          painted('Shape', [40, 30, 20, 40]),
          painted('joint', [49, 68, 2, 2]),
          group(
            'Arm',
            painted('Joint shoulder', [58, 34, 4, 4]),
            group('Artwork', painted('Skin', [58, 32, 30, 8])),
          ),
          group(
            'Head',
            painted('joint', [48, 28, 4, 4]),
            group(
              'Appearances',
              group('Happy', painted('Smile', [40, 5, 20, 24])),
              painted('Sad', [42, 6, 18, 22], [9, 9, 9, 255], { hidden: true }),
            ),
          ),
        ),
      ),
    ])
    if (!rig) throw new Error('no rig')
    expect(rig.blocking).toEqual([])
    expect(rig.warnings).toEqual(['Layers outside the Rig group are left out'])
    expect(rig.parts.map(({ key, parent, joint }) => ({ key, parent, joint }))).toEqual([
      { key: 'Body', parent: undefined, joint: [50, 69] },
      { key: 'Body/Arm', parent: 'Body', joint: [60, 36] },
      { key: 'Body/Head', parent: 'Body', joint: [50, 30] },
    ])
    expect(rig.parts[0].drawing).toMatchObject({ x: 40, y: 30, width: 20, height: 40 })
    expect(rig.parts[2].swaps?.[0].drawings.map(({ name }) => name)).toEqual(['Happy', 'Sad'])
    expect(rig.parts[0].order).toBeLessThan(rig.parts[1].order)
  })

  it('says what a character needs before it can be read', () => {
    const { rig } = open([
      group(
        'Rig',
        painted('Loose', [0, 0, 5, 5]),
        group(
          'Body',
          painted('Shape', [0, 0, 9, 9]),
          painted('joint', [1, 1, 2, 2]),
          painted('joint 2', [4, 4, 2, 2]),
        ),
        group('Tail', group('Tip', painted('Fur', [20, 20, 5, 5]))),
      ),
    ])
    expect(rig?.blocking).toEqual([
      '“Loose”: is in Rig but in no joint’s group',
      '“Body”: has more than one layer that starts with “joint”',
      '“Tail”: needs a painted layer that starts with “joint”',
    ])
  })
})

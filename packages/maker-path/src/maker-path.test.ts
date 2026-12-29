import { describe, expect, it } from 'vite-plus/test'
import type { MakerLayer, MakerPath, MakerPathPoint } from '@wallpaperx/contracts/maker'
import { DEFAULT_TIMING } from '@wallpaperx/contracts/maker-animation'
import { followPose, pathAt, pathHandles, samplePath } from './maker-path'

const curve = (points: Partial<MakerPathPoint>[], path: Partial<MakerPath> = {}): MakerPath => ({
  id: 1,
  kind: 'path',
  name: 'Path',
  visible: true,
  origin: [0, 0],
  closed: false,
  quality: 1,
  points: points.map((point, i) => ({ id: i + 1, mode: 'Auto', position: [0, 0], ...point })),
  ...path,
})

const curves: Record<string, MakerPath> = {
  'auto, open': curve([
    { position: [0, 0] },
    { position: [200, 40] },
    { position: [260, 300] },
    { position: [500, 280] },
  ]),
  'auto, closed': curve(
    [
      { position: [-100, 0] },
      { position: [0, 150] },
      { position: [120, 20] },
      { position: [10, -90] },
    ],
    { closed: true, quality: 0 },
  ),
  'every mode': curve(
    [
      { position: [0, 0], mode: 'Mirror', outgoing: [60, 90] },
      { position: [200, 0], mode: 'Corner' },
      { position: [300, 120], mode: 'Independent', incoming: [-10, -80], outgoing: [90, 5] },
      { position: [420, 30] },
    ],
    { quality: 2 },
  ),
}

const ball = (fields: object): MakerLayer => ({
  id: 2,
  kind: 'solid',
  name: 'Ball',
  visible: true,
  origin: [900, 900],
  size: [10, 10],
  color: '#ffffff',
  alpha: 1,
  ...fields,
})

describe('paths', () => {
  // [x, y, heading] at 0, 0.13, 0.5, 0.77 and 1, printed from the renderer's PathCurve.cpp
  it.each<[string, number, number[][]]>([
    [
      'auto, open',
      753.209,
      [
        [0.0, 0.0, -16.61],
        [96.89, -6.22, 9.15],
        [224.52, 195.21, 94.37],
        [340.22, 330.36, 8.02],
        [500.0, 280.0, -43.11],
      ],
    ],
    [
      'auto, closed',
      729.574,
      [
        [-100.0, 0.0, 104.63],
        [-88.51, 91.88, 61.38],
        [116.03, 60.93, -75.9],
        [24.78, -88.33, -171.4],
        [-100.0, 0.0, 104.63],
      ],
    ],
    [
      'every mode',
      554.715,
      [
        [0.0, 0.0, 56.31],
        [58.62, 38.29, 9.94],
        [246.73, 30.43, 40.28],
        [342.98, 118.46, -8.79],
        [420.0, 30.0, -79.3],
      ],
    ],
  ])('are where the renderer has them: %s', (name, _length, poses) => {
    for (const [i, progress] of [0, 0.13, 0.5, 0.77, 1].entries()) {
      const { origin, heading } = samplePath(curves[name], progress)
      const [x, y, turn] = poses[i]
      expect(Math.hypot(origin[0] - x, origin[1] - y)).toBeLessThan(0.05)
      expect(Math.abs(Math.sin(((heading - turn) * Math.PI) / 180))).toBeLessThan(0.001)
    }
  })

  it('makes a circle of four automatic points', () => {
    const circle = curve(
      [
        [-100, 0],
        [0, 100],
        [100, 0],
        [0, -100],
      ].map(([x, y]) => ({ position: [x, y] })),
      { closed: true },
    )
    for (let progress = 0; progress < 1; progress += 0.07)
      expect(Math.hypot(...samplePath(circle, progress).origin)).toBeCloseTo(100, 0)
  })

  it('carries a follower like a group, with its turn, size and offset', () => {
    const path = curve(
      [
        { position: [0, 0], mode: 'Corner' },
        { position: [100, 0], mode: 'Corner' },
      ],
      {
        origin: [500, 500],
        rotation: 90,
        scale: [2, 2],
      },
    )
    const pose = followPose(
      path,
      ball({ rotation: 10, follow: { source: 1, progress: 0.5, align: true, offset: [0, -20] } }),
      0,
    )
    expect(pose).toMatchObject({ scale: [2, 2], rotation: 100 })
    expect(pose.origin[0]).toBeCloseTo(540)
    expect(pose.origin[1]).toBeCloseTo(600)
  })

  it('moves its points with their keys, and shapes automatic handles anew', () => {
    const path = curve([{ position: [0, 0] }, { position: [100, 0] }, { position: [200, 0] }], {
      tracks: {
        'point2_position.1': [
          { frame: 0, value: 0, linear: true },
          { frame: 10, value: 50, linear: true },
        ],
      },
    })
    const moved = pathAt(path, 5 / 30, DEFAULT_TIMING)
    expect(moved.points[1].position).toEqual([100, 25])
    expect(pathHandles(moved, 0).outgoing[1]).toBeGreaterThan(0)
    expect(pathAt(path, 0, DEFAULT_TIMING).points[1].position).toEqual([100, 0])
  })
})

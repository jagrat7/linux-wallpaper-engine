import { describe, expect, it } from 'vite-plus/test'
import { classLevels, depthLevels, depthSize, growNear } from './picture-maps'

describe('maps of a picture', () => {
  it('gives the depth model whole tiles in the picture’s shape, whatever its size', () => {
    for (const [width, height] of [
      [3840, 2160],
      [640, 360],
      [1080, 1920],
      [4000, 100],
    ]) {
      const size = depthSize(width, height)
      expect([size.width % 14, size.height % 14]).toEqual([0, 0])
      expect(size.width * size.height).toBeLessThan(518 * 518 * 1.4)
    }
    expect(depthSize(1920, 1080)).toEqual({ width: 686, height: 392 })
  })

  it('spreads depth over every grey level, and leaves a flat picture alone', () => {
    expect([...depthLevels(Float32Array.of(2, 4, 3))]).toEqual([0, 255, 128])
    expect([...depthLevels(Float32Array.of(5, 5))]).toEqual([0, 0])
  })

  it('grows what is near in every direction', () => {
    const dot = Uint8ClampedArray.of(0, 0, 0, 0, 0, 9, 0, 0, 0, 0, 0, 0)
    expect([...growNear(dot, 4, 3, 1)]).toEqual([9, 9, 9, 0, 9, 9, 9, 0, 9, 9, 9, 0])
  })

  it('adds up how sure the model is of each class asked for', () => {
    // Two spots, three classes: the first spot is even, the second all but the last class
    const values = Float32Array.of(0, 0, 0, 0, 0, 50)
    expect([...classLevels(values, 3, [0, 1])]).toEqual([170, 0])
    expect([...classLevels(values, 3, [2])]).toEqual([85, 255])
  })
})

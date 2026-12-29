import { describe, expect, it } from 'vite-plus/test'
import { compilePuppet } from './compile'
import { autoWeights, buildMesh, newPuppet, type PuppetPicture } from './mesh'

const picture = (width: number, height: number, solid: (x: number, y: number) => boolean) =>
  ({
    width,
    height,
    alpha: Uint8Array.from({ length: width * height }, (_, index) =>
      solid(index % width, Math.floor(index / width)) ? 255 : 0,
    ),
  }) satisfies PuppetPicture
const options = { detail: 8, padding: 0, holes: true }
// Twice the area of the mesh, by the way round its triangles go
const area = ({ vertices, faces }: ReturnType<typeof buildMesh>) =>
  faces.reduce((sum, face) => {
    const [a, b, c] = face.map((index) => vertices[index].position)
    return sum + (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])
  }, 0)

describe('buildMesh', () => {
  it('covers what is drawn, with the whole picture’s squares facing one way', () => {
    const mesh = buildMesh(
      picture(64, 32, () => true),
      options,
    )
    expect(area(mesh)).toBeCloseTo(2 * 64 * 32)
    expect(mesh.vertices[0].uvs).toEqual([0, 0.25])
    expect(mesh.vertexislands).toEqual([{ id: 1 }])
  })

  it('keeps drawings apart that share a square', () => {
    const mesh = buildMesh(
      picture(64, 64, (x) => x < 34 || x > 37),
      options,
    )
    expect(mesh.vertexislands).toHaveLength(2)
    const reach = (island: number, axis: 'min' | 'max') =>
      Math[axis](
        ...mesh.vertices
          .filter(({ vertexisland }) => vertexisland === island)
          .map(({ position }) => position[0] + 32),
      )
    expect(reach(1, 'max')).toBeLessThanOrEqual(37)
    expect(reach(2, 'min')).toBeGreaterThanOrEqual(35)
  })

  it('leaves holes out, or fills them', () => {
    const ring = picture(64, 64, (x, y) => Math.max(Math.abs(x - 31.5), Math.abs(y - 31.5)) > 16)
    expect(area(buildMesh(ring, options))).toBeLessThan(2 * 64 * 64 - 1000)
    expect(area(buildMesh(ring, { ...options, holes: false }))).toBeCloseTo(2 * 64 * 64)
  })
})

describe('autoWeights', () => {
  it('gives each piece to the bones on it, and shares what lies between two', () => {
    const source = newPuppet(
      'two',
      picture(64, 32, (x) => x < 28 || x > 36),
      options,
    )
    const bone = (id: number, x: number, parent: number) => ({
      id,
      origin: [x, 0, 0],
      angles: [0, 0, 0],
      parent,
    })
    const puppet = autoWeights({
      ...source.puppet,
      bones: [bone(5, -28, -1), bone(6, -8, 0), bone(9, 20, 0)],
    })
    for (const { vertexisland, indices = [], weights = [] } of puppet.vertices) {
      expect(weights.reduce((sum, weight) => sum + weight)).toBeCloseTo(1)
      const held = indices.filter((_, slot) => weights[slot] > 0)
      expect(held.every((id) => (vertexisland === 2 ? id === 9 : id !== 9))).toBe(true)
    }
    const { model } = compilePuppet({ ...source, puppet })
    expect(model.meshes[0].parts).toHaveLength(2)
  })
})

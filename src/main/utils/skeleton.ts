import type { MakerBone, MakerRig, MakerSkeleton } from '@wallpaperx/contracts/maker'
import type { ModelData } from '@wallpaperx/puppet/model'

// Makes a puppet of a picture and the bones placed on it: a grid over the picture, how much each
// bone moves each point of it, and one motion that repeats.

const CLIP_ID = 1
const FPS = 30
/** Points along the picture's longer side; the shorter one gets as many as keeps them square. */
const GRID = 48

/** The model file of the picture with this texture. */
export const skeletonFile = (texture: string) => `models/${texture}-bones.mdl`

/** The motion as an animation the picture's layer plays. */
export const skeletonRig = ({ id }: MakerSkeleton): MakerRig => ({
  clips: [{ id: CLIP_ID, name: 'Motion' }],
  animations: [{ id, clip: CLIP_ID, rate: 1, blend: 1, additive: false }],
})

/** How much a bone moves a point: all of it up to a third of the way out, and none past its reach. */
function pull({ joint, tip, reach }: MakerBone, x: number, y: number): number {
  const [dx, dy] = [tip[0] - joint[0], tip[1] - joint[1]]
  const along = ((x - joint[0]) * dx + (y - joint[1]) * dy) / (dx * dx + dy * dy || 1)
  const at = Math.min(1, Math.max(0, along))
  const distance = Math.hypot(x - joint[0] - at * dx, y - joint[1] - at * dy)
  const near = Math.min(1, Math.max(0, (1 - distance / reach) * 1.5))
  return near * near * (3 - 2 * near)
}

// Wallpaper Engine's presets for a bouncy and a hanging bone. `tp` is where the bone ends
const PHYSICS = {
  spring: { se: true, re: false, r: true, raz: true, rs: 300, rf: 20, ri: 30, la: true },
  hang: {
    se: false,
    re: true,
    r: true,
    raz: true,
    ge: true,
    gd: '0 -1 0',
    m: 20,
    rf: 20,
    ri: 30,
    la: true,
  },
}
const LIMIT = { spring: Math.PI, hang: Math.PI / 2 }

function physics({ physics: kind, joint, tip }: MakerBone): string {
  if (kind === 'none') return ''
  return JSON.stringify({
    ...PHYSICS[kind],
    lamin: `0 0 ${-LIMIT[kind]}`,
    lamax: `0 0 ${LIMIT[kind]}`,
    tp: `${tip[0] - joint[0]} ${joint[1] - tip[1]} 0`,
  })
}

export function skeletonModel(
  { bones, seconds }: MakerSkeleton,
  [width, height]: readonly [number, number],
  material: string,
): ModelData {
  const step = Math.max(width, height) / GRID
  const [columns, rows] = [width, height].map((side) => Math.max(1, Math.round(side / step)))
  const positions: number[] = []
  const uvs: number[] = []
  const indices: number[] = []
  const joints: number[] = []
  const weights: number[] = []
  for (let row = 0; row <= rows; row++) {
    for (let column = 0; column <= columns; column++) {
      const [x, y] = [(column / columns) * width, (row / rows) * height]
      // A model counts from the picture's centre, with Y up
      positions.push(x - width / 2, height / 2 - y, 0)
      uvs.push(column / columns, row / rows)
      const strongest = bones
        .map((bone, index) => ({ joint: index + 1, pull: pull(bone, x, y) }))
        .toSorted((a, b) => b.pull - a.pull)
        .slice(0, 3)
      const total = Math.max(
        1,
        strongest.reduce((sum, bone) => sum + bone.pull, 0),
      )
      const shares = strongest.map((bone) => bone.pull / total)
      // What no bone holds stays with the picture, the first bone, which never moves
      const slots = [0, 1, 2]
      joints.push(0, ...slots.map((slot) => strongest[slot]?.joint ?? 0))
      weights.push(
        // Rounding can take it a hair below nothing, which the renderer refuses the puppet for
        Math.max(0, 1 - shares.reduce((sum, share) => sum + share, 0)),
        ...slots.map((slot) => shares[slot] ?? 0),
      )
      if (row < rows && column < columns) {
        const corner = row * (columns + 1) + column
        const below = corner + columns + 1
        indices.push(below, below + 1, corner + 1, below, corner + 1, corner)
      }
    }
  }

  const place = (id: number | undefined) => bones.findIndex((bone) => bone.id === id)
  const offsets = bones.map(({ joint, parent }) => {
    const above = bones[place(parent)]?.joint ?? [width / 2, height / 2]
    return [joint[0] - above[0], above[1] - joint[1], 0]
  })
  const frames = Math.round(seconds * FPS)
  const still = [0, 0, 0, 0, 0, 0, 1, 1, 1]
  return {
    puppet: true,
    meshes: [{ material, positions, uvs, indices, joints, weights }],
    bones: [
      { name: 'Picture', parent: -1, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] },
      ...bones.map((bone, index) => ({
        name: bone.name,
        parent: place(bone.parent) + 1,
        matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, ...offsets[index], 1],
        physics: physics(bone),
      })),
    ],
    clips: [
      {
        id: CLIP_ID,
        name: 'Motion',
        mode: 'loop',
        fps: FPS,
        frames,
        tracks: [
          Array.from({ length: frames + 1 }, () => still).flat(),
          ...bones.map(({ swing, times, delay }, index) =>
            Array.from({ length: frames + 1 }, (_, frame) => {
              const phase = (frame / frames) * times + delay
              const angle = ((swing * Math.PI) / 180) * Math.sin(phase * Math.PI * 2)
              return [...offsets[index], 0, 0, angle, 1, 1, 1]
            }).flat(),
          ),
        ],
      },
    ],
  }
}

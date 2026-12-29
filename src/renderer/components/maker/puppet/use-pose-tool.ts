import { useRef } from 'react'
import { invert, multiply, placed, type Matrix } from '@wallpaperx/puppet/matrix'
import type { Point } from '@/lib/puppet-edit'
import { nearest, placeOf } from './bones'
import type { ViewportTool } from './puppet-viewport'

export const POSE_TOOLS = [
  { value: 'turn', label: 'Turn' },
  { value: 'move', label: 'Move' },
  { value: 'scale', label: 'Scale' },
] as const
export type PoseTool = (typeof POSE_TOOLS)[number]['value']

/** Dragging bones about, and what chains reach for. */
export function usePoseTool({
  mode,
  world,
  controllers = [],
  picked,
  pickedController,
  onPick,
  onPickController,
  onPose,
  onMoveController,
  settle,
}: {
  mode: PoseTool
  world: readonly Matrix[]
  controllers?: readonly Matrix[]
  /** Places in the lists of bones and controllers, or -1. */
  picked: number
  pickedController: number
  onPick: (bone: number) => void
  onPickController?: (controller: number) => void
  /** A bone was dragged to `matrix`, from the picture's centre. */
  onPose: (bone: number, matrix: Matrix) => void
  onMoveController?: (controller: number, place: Point) => void
  settle: () => void
}): ViewportTool {
  const drag = useRef<{ bone: number; controller: number; from: Point; matrix: Matrix } | null>(
    null,
  )
  return {
    onDown: ({ at, lens }) => {
      const controller = nearest(controllers.map(placeOf), at, lens)
      const found = nearest(world.map(placeOf), at, lens)
      if (controller >= 0 && onPickController) {
        onPickController(controller)
        drag.current = { bone: -1, controller, from: at, matrix: controllers[controller] }
        return
      }
      if (found >= 0) onPick(found)
      // A press beside the bones drags the picked one, which is easier to turn from further out
      const bone = found >= 0 ? found : picked
      if (bone < 0 || pickedController >= 0) return
      drag.current = { bone, controller: -1, from: at, matrix: [...world[bone]] }
    },
    onDrag: ({ at }) => {
      if (!drag.current) return
      const { bone, controller, from, matrix } = drag.current
      if (controller >= 0) {
        onMoveController?.(controller, [matrix[12] + at[0] - from[0], matrix[13] + at[1] - from[1]])
        return
      }
      const [x, y] = placeOf(matrix)
      if (mode === 'move') {
        onPose(bone, [
          ...matrix.slice(0, 12),
          x + at[0] - from[0],
          y + at[1] - from[1],
          matrix[14],
          1,
        ])
        return
      }
      if (Math.hypot(from[0] - x, from[1] - y) < 2) {
        // Pressed on the joint itself, there is no direction to turn from until it moves off it
        drag.current.from = at
        return
      }
      const around = (change: Matrix) =>
        multiply(placed([x, y, 0]), multiply(change, multiply(placed([-x, -y, 0]), matrix)))
      if (mode === 'turn') {
        const angle = Math.atan2(at[1] - y, at[0] - x) - Math.atan2(from[1] - y, from[0] - x)
        onPose(bone, around(placed([0, 0, 0], [0, 0, angle])))
        return
      }
      const share = Math.max(
        0.05,
        Math.hypot(at[0] - x, at[1] - y) / Math.hypot(from[0] - x, from[1] - y),
      )
      onPose(bone, around([share, 0, 0, 0, 0, share, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]))
    },
    onUp: () => {
      drag.current = null
      settle()
    },
  }
}

/** Where a bone is on the one it hangs on. */
export const onParent = (matrix: Matrix, parent: Matrix | null) =>
  parent ? multiply(invert(parent), matrix) : matrix

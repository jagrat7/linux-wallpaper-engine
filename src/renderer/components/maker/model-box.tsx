import type { MakerLayer } from '@wallpaperx/contracts/maker'
import { modelEdges, type CanvasBox } from '@/lib/maker'

interface ModelBoxProps {
  layer: MakerLayer & { kind: 'model' }
  /** Where it shows on the canvas. */
  box: CanvasBox
}

/** The box around a 3D model, turned with it. */
export function ModelBox({ layer, box }: ModelBoxProps) {
  return (
    <svg
      aria-hidden
      viewBox={`${box.left} ${box.top} ${box.width || 1} ${box.height || 1}`}
      preserveAspectRatio="none"
      className="stroke-primary absolute inset-0 size-full overflow-visible"
    >
      {modelEdges(layer).map(([from, to], edge) => (
        <line
          key={edge}
          x1={from[0]}
          y1={from[1]}
          x2={to[0]}
          y2={to[1]}
          strokeWidth={1.5}
          vectorEffect="non-scaling-stroke"
        />
      ))}
    </svg>
  )
}

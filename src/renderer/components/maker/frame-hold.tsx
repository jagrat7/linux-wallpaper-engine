import { InspectorRow } from './inspector-row'
import { ValueSlider } from './value-slider'

/** Holds an animation on one frame in the preview, to look at a pose; the reset plays it on. */
export function FrameHold({
  frames,
  frame,
  onChange,
}: {
  /** The number of its last frame. */
  frames?: number
  /** The one held; it plays without. */
  frame?: number
  onChange: (frame: number | undefined) => void
}) {
  if (!frames) return null
  return (
    <InspectorRow
      label="Hold frame"
      onReset={frame === undefined ? undefined : () => onChange(undefined)}
    >
      {(labelId) => (
        <ValueSlider
          min={0}
          max={frames}
          step={1}
          floor={0}
          ceiling={frames}
          value={frame ?? 0}
          labelledBy={labelId}
          onChange={onChange}
        />
      )}
    </InspectorRow>
  )
}

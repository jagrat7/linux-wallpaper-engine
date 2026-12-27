import type { MakerKey } from '@wallpaperx/contracts/maker-animation'

export function Curve({
  discrete,
  keys,
  curve,
  length,
  frame,
  seek,
}: {
  discrete: boolean
  keys: readonly MakerKey[]
  curve: readonly MakerKey[]
  length: number
  frame: number
  seek: (frame: number) => void
}) {
  const values = keys.map((key) => key.value)
  const low = Math.min(...values)
  const high = Math.max(...values)
  const y = (value: number) => (high === low ? 50 : 88 - (76 * (value - low)) / (high - low))
  const x = (at: number) => (100 * at) / length
  let path = curve.length ? 'M' + Math.min(0, x(curve[0].frame)) + ' ' + y(curve[0].value) : ''
  curve.forEach((key, i) => {
    const prev = curve[i - 1]
    if (!prev) {
      path += ' H' + x(key.frame)
      return
    }
    if (discrete) {
      path += ' H' + x(key.frame) + ' V' + y(key.value)
      return
    }
    const span = x(key.frame - prev.frame)
    path +=
      ' C' +
      [
        x(prev.frame) + span * (prev.outgoing ?? 0.5),
        y(prev.value),
        x(key.frame) - span * (key.incoming ?? 0.5),
        y(key.value),
        x(key.frame),
        y(key.value),
      ].join(' ')
  })
  return (
    <div className="relative mx-3 mt-1">
      <div className="text-muted-foreground flex justify-between text-[10px] tabular-nums">
        {[0, 1, 2, 3, 4].map((n) => (
          <span key={n}>{Number(((n * length) / 4).toFixed(2))}</span>
        ))}
      </div>
      <div className="bg-muted/35 has-focus-visible:ring-ring relative h-20 rounded-sm border-y has-focus-visible:ring-1">
        <svg
          className="absolute size-full"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          aria-hidden
        >
          <path
            d="M25 0V100 M50 0V100 M75 0V100 M0 50H100"
            className="stroke-border"
            vectorEffect="non-scaling-stroke"
          />
          {path && (
            <path
              d={curve.at(-1)!.frame < length ? path + ' H100' : path}
              fill="none"
              className="stroke-primary"
              strokeWidth="2"
              vectorEffect="non-scaling-stroke"
            />
          )}
        </svg>
        <div className="bg-foreground absolute inset-y-0 w-px" style={{ left: x(frame) + '%' }} />
        <input
          type="range"
          aria-label="Scrub timeline"
          min={0}
          max={length}
          value={frame}
          onChange={(e) => seek(e.target.valueAsNumber)}
          className="absolute size-full cursor-ew-resize opacity-0"
        />
        {keys.map((key) => (
          <button
            type="button"
            key={key.frame}
            aria-label={'Go to keyframe ' + key.frame}
            onClick={() => seek(key.frame)}
            style={{ left: x(key.frame) + '%', top: y(key.value) + '%' }}
            className="absolute flex size-5 -translate-1/2 items-center justify-center"
          >
            <span
              className={
                key.frame === frame
                  ? 'bg-foreground size-2.5 rotate-45'
                  : 'bg-primary size-2 rotate-45'
              }
            />
          </button>
        ))}
      </div>
    </div>
  )
}

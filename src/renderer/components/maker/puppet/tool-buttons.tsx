import { Button } from '@/components/ui/button'
import { POSE_TOOLS, type PoseTool } from './use-pose-tool'

/** What a drag in the picture does to a bone. */
export function ToolButtons({
  mode,
  onMode,
}: {
  mode: PoseTool
  onMode: (mode: PoseTool) => void
}) {
  return (
    <div role="group" aria-label="Drag to" className="flex gap-1">
      {POSE_TOOLS.map(({ value, label }) => (
        <Button
          key={value}
          size="xs"
          variant={mode === value ? 'default' : 'outline'}
          aria-pressed={mode === value}
          className="flex-1"
          onClick={() => onMode(value)}
        >
          {label}
        </Button>
      ))}
    </div>
  )
}

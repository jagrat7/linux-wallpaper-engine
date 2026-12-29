import { Diamond, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/ui/icon-button'
import type { SpaceView } from '@/hooks/use-space-view'

/** Says which camera is looked through, and keys the view on its path. */
export function CameraBar({ space }: { space: SpaceView }) {
  const { camera, path, unkeyed, keyView, lookThrough } = space
  if (!camera) return null
  return (
    <div className="bg-background/90 absolute bottom-2 left-1/2 flex max-w-[calc(100%-1rem)] -translate-x-1/2 items-center gap-2 rounded-md py-1 pr-1 pl-3 text-xs shadow-sm">
      <span className="truncate">
        {camera.name}
        {path && ` · ${path.name}`}
      </span>
      {path && (
        <Button size="xs" variant={unkeyed ? 'default' : 'outline'} onClick={keyView}>
          <Diamond />
          Key this view
        </Button>
      )}
      <IconButton
        size="sm"
        icon={X}
        aria-label="Stop looking through the camera"
        title="Stop looking through the camera"
        onClick={() => lookThrough(null)}
      />
    </div>
  )
}

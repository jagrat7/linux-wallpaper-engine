import { useRef, type ReactNode } from 'react'
import { cn } from '@/lib/utils'

interface TileControlsProps {
  /** Shown without hover. */
  pinned?: boolean
  onOpen: () => void
  className?: string
  children: ReactNode
}

/** Buttons over a tile, seen while it is hovered. A click on them does not reach the tile. */
export function TileControls({ pinned, onOpen, className, children }: TileControlsProps) {
  const tappedUnseen = useRef(false)
  return (
    <div
      className={cn(
        'pointer-events-auto opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-has-focus-visible:opacity-100 has-data-[state=open]:opacity-100 motion-reduce:transition-none [@media(hover:none)]:opacity-100',
        pinned && 'opacity-100',
        className,
      )}
      // Beside a mouse, a touch screen can tap a button before the tile shows it: that opens the tile
      onPointerDownCapture={(event) => {
        tappedUnseen.current =
          event.pointerType === 'touch' &&
          !event.currentTarget.checkVisibility({ opacityProperty: true })
        if (tappedUnseen.current) event.stopPropagation()
      }}
      onClickCapture={(event) => {
        if (!tappedUnseen.current || event.detail === 0) return
        event.stopPropagation()
        onOpen()
      }}
      onClick={(event) => event.stopPropagation()}
    >
      {children}
    </div>
  )
}

import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'

/** Lets a plain mouse wheel move the strip sideways, and the page again once the strip is at its end. */
function scrollSideways(strip: HTMLDivElement) {
  const onWheel = (event: WheelEvent) => {
    // A trackpad or Shift already scrolls sideways, and Ctrl zooms
    if (event.deltaX !== 0 || event.ctrlKey) return
    const before = strip.scrollLeft
    strip.scrollLeft += event.deltaY
    if (strip.scrollLeft !== before) event.preventDefault()
  }
  strip.addEventListener('wheel', onWheel, { passive: false })
  return () => strip.removeEventListener('wheel', onWheel)
}

/** One row that scrolls sideways when it doesn't fit, faded where there is more. */
export function ScrollStrip({ className, ...props }: Omit<ComponentProps<'div'>, 'ref'>) {
  return (
    <div
      ref={scrollSideways}
      className={cn(
        'scrollbar-styled scroll-fade-x flex min-w-0 items-center overflow-x-auto *:shrink-0',
        className,
      )}
      {...props}
    />
  )
}

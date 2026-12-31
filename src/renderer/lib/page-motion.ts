/** Marks a block of the page that slides to its new place when a wallpaper opens or closes. */
export const SHIFTS = { 'data-shifts': '' }

const MOTION = 'page-motion'
export const PAGE_EASING = 'cubic-bezier(0.22, 1, 0.3, 1)'
export const PAGE_MS = 460

let before = new Map<HTMLElement, number>()
const grids = new Map<HTMLElement, (shift: number) => void>()

const topOf = (block: HTMLElement) => block.getBoundingClientRect().top

/** Notes where every block is, just before the page changes. */
export function notePage() {
  before = new Map(
    [...document.querySelectorAll<HTMLElement>('[data-shifts]')].map((block) => [
      block,
      topOf(block),
    ]),
  )
}

/** Puts blocks still on their way in their places, so that they can be measured there. */
export function settlePage() {
  for (const block of before.keys())
    for (const motion of block.getAnimations()) if (motion.id === MOTION) motion.cancel()
}

/**
 * Slides the page from where `notePage` saw it. `grid` moves its own tiles instead, given how far
 * up it went, in px. Runs before the next paint, once every grid has changed and the page has scrolled.
 */
export function movePage(grid: HTMLElement, moveTiles: (shift: number) => void) {
  if (grids.size === 0) queueMicrotask(slide)
  grids.set(grid, moveTiles)
}

function slide() {
  const blocks = [...before.keys()].filter((block) => block.isConnected)
  const shifts = blocks.map((block) => (before.get(block) ?? 0) - topOf(block))
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches
  blocks.forEach((block, i) => {
    if (still) return
    const moveTiles = grids.get(block)
    if (moveTiles) moveTiles(shifts[i])
    else if (Math.abs(shifts[i]) >= 1)
      block.animate([{ translate: `0 ${shifts[i]}px` }, { translate: '0 0' }], {
        id: MOTION,
        duration: PAGE_MS,
        easing: PAGE_EASING,
      })
  })
  before.clear()
  grids.clear()
}

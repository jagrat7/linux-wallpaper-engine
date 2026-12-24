import { z } from 'zod'
import { DEFAULT_REFRESH_RATE, type Display } from '@wallpaperx/contracts/display'

/** One monitor in `hyprctl monitors -j`; every field the display service reads is optional. */
export const hyprlandMonitorSchema = z.object({
  name: z.string().optional(),
  width: z.number().optional(),
  height: z.number().optional(),
  x: z.number().optional(),
  y: z.number().optional(),
  refreshRate: z.number().optional(),
  scale: z.number().optional(),
  transform: z.number().optional(),
})

/**
 * The monitors in `hyprctl monitors -j`. Hyprland gives a position in the
 * scaled layout but the size of the unrotated mode, so the size is scaled and
 * turned here to match the position; `resolution` stays the mode's. It has no
 * primary monitor, so the first one stands in: the focused one would change
 * with the pointer.
 */
export function parseHyprlandDisplays(stdout: string): Display[] {
  const monitors = z
    .array(z.unknown())
    .parse(JSON.parse(stdout))
    .flatMap((entry) => hyprlandMonitorSchema.safeParse(entry).data ?? [])

  return monitors
    .flatMap(({ name, width, height, ...monitor }) =>
      name && width && height ? [{ ...monitor, name, width, height }] : [],
    )
    .map(({ name, width, height, x, y, refreshRate, scale, transform }, index) => {
      const [across, down] = (transform ?? 0) % 2 === 1 ? [height, width] : [width, height]
      return {
        id: name,
        name,
        resolution: `${width}x${height}`,
        width: Math.round(across / (scale || 1)),
        height: Math.round(down / (scale || 1)),
        x: x ?? 0,
        y: y ?? 0,
        refreshRate: Math.round(refreshRate ?? DEFAULT_REFRESH_RATE),
        primary: index === 0,
        connected: true,
        degraded: false,
      }
    })
}

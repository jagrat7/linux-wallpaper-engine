import { z } from 'zod'

/** One monitor in `hyprctl monitors -j`; every field the display service reads is optional. */
export const hyprlandMonitorSchema = z.object({
  name: z.string().optional(),
  width: z.number().optional(),
  height: z.number().optional(),
  x: z.number().optional(),
  y: z.number().optional(),
  refreshRate: z.number().optional(),
  focused: z.boolean().optional(),
})

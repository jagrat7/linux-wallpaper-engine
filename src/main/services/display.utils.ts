import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { Effect, Option, Schema } from 'effect'
import {
  DEFAULT_DISPLAY_HEIGHT,
  DEFAULT_DISPLAY_WIDTH,
  DEFAULT_REFRESH_RATE,
  DISPLAY_COMMANDS,
  DRM_CONNECTOR_PATTERN,
  DRM_PATH,
  type Display,
} from '@wallpaperx/contracts/display'
import { toError } from '../utils/effect'
import { hostExecAsync } from '../utils/host'
import { decodeJson } from '../utils/json'

/** What `command` prints; fails when it cannot run or exits with an error. */
const output = (command: string): Effect.Effect<string, Error> =>
  Effect.tryPromise({ try: () => hostExecAsync(command), catch: toError }).pipe(
    Effect.map(({ stdout }) => stdout),
  )

/** The connected displays in `xrandr --query`'s output. */
export function parseXrandr(stdout: string): Display[] {
  const displays: Display[] = []
  const lines = stdout.split('\n')

  // Regex to match: Name connected [primary] WxH+X+Y ...
  const pattern = /^(\S+)\s+connected\s+(primary\s+)?(\d+)x(\d+)([+-]\d+)([+-]\d+)/

  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].match(pattern)
    if (!match) continue
    const [, name, primaryStr, width, height, x, y] = match

    // Look for refresh rate in the next line (mode line)
    // Example: "   1920x1080     60.00*+  59.93"
    let refreshRate = DEFAULT_REFRESH_RATE
    if (i + 1 < lines.length) {
      const rateMatch = lines[i + 1].match(/(\d+\.\d+)\*/)
      if (rateMatch) {
        refreshRate = Math.round(parseFloat(rateMatch[1]))
      }
    }

    displays.push({
      id: name,
      name,
      resolution: `${width}x${height}`,
      width: parseInt(width, 10),
      height: parseInt(height, 10),
      x: parseInt(x, 10),
      y: parseInt(y, 10),
      refreshRate,
      primary: !!primaryStr,
      connected: true,
      degraded: false,
    })
  }
  return displays
}

/** The outputs in `wlr-randr`'s output, the first one primary. */
export function parseWlrRandr(stdout: string): Display[] {
  const displays: Display[] = []
  let currentDisplay: Display | null = null

  for (const line of stdout.split('\n')) {
    // Output line: "eDP-1 \"AU Optronics 0x243D\" (1920x1080, scale 1.00)"
    const outputMatch = line.match(/^(\S+)\s+"[^"]*"\s+\((\d+)x(\d+)/)
    if (outputMatch) {
      if (currentDisplay) displays.push(currentDisplay)
      const [, name, width, height] = outputMatch
      currentDisplay = {
        id: name,
        name,
        resolution: `${width}x${height}`,
        width: parseInt(width, 10),
        height: parseInt(height, 10),
        x: 0,
        y: 0,
        refreshRate: DEFAULT_REFRESH_RATE,
        primary: displays.length === 0,
        connected: true,
        degraded: false,
      }
    }

    if (currentDisplay) {
      // Refresh rate line: "    1920x1080 px, 144.000 Hz (preferred, current)"
      const rateMatch = line.match(/([\d.]+)\s*Hz.*current/)
      if (rateMatch) {
        currentDisplay.refreshRate = Math.round(parseFloat(rateMatch[1]))
      }

      // Position line: "Position: 0,0"
      const posMatch = line.match(/Position:\s*(-?\d+),(-?\d+)/)
      if (posMatch) {
        currentDisplay.x = parseInt(posMatch[1], 10)
        currentDisplay.y = parseInt(posMatch[2], 10)
      }
    }
  }

  if (currentDisplay) displays.push(currentDisplay)
  return displays
}

/** One monitor in `hyprctl monitors -j`; every field the display service reads is optional. */
const HyprlandMonitor = Schema.Struct({
  name: Schema.optionalKey(Schema.String),
  width: Schema.optionalKey(Schema.Finite),
  height: Schema.optionalKey(Schema.Finite),
  x: Schema.optionalKey(Schema.Finite),
  y: Schema.optionalKey(Schema.Finite),
  refreshRate: Schema.optionalKey(Schema.Finite),
  scale: Schema.optionalKey(Schema.Finite),
  transform: Schema.optionalKey(Schema.Finite),
})
const decodeMonitor = Schema.decodeUnknownOption(HyprlandMonitor)

/**
 * The monitors `hyprctl monitors -j` lists, as displays. Fails with
 * `InvalidJson` when it prints something other than a list. A monitor not
 * shaped as one, or without a name or size, is left out.
 *
 * Hyprland gives a position in the scaled layout but the size of the unrotated
 * mode, so the size is scaled and turned here to match the position;
 * `resolution` stays the mode's. It has no primary monitor, so the first one
 * stands in: the focused one would change with the pointer.
 */
export const parseHyprland = (stdout: string) =>
  decodeJson(
    Schema.Array(Schema.Unknown),
    DISPLAY_COMMANDS.hyprlandMonitors,
  )(stdout).pipe(
    Effect.map((entries) => {
      const displays: Display[] = []
      for (const entry of entries) {
        const monitor = Option.getOrUndefined(decodeMonitor(entry))
        if (!monitor?.name || !monitor.width || !monitor.height) continue
        const { name, width, height } = monitor
        const [across, down] =
          (monitor.transform ?? 0) % 2 === 1 ? [height, width] : [width, height]
        displays.push({
          id: name,
          name,
          resolution: `${width}x${height}`,
          width: Math.round(across / (monitor.scale || 1)),
          height: Math.round(down / (monitor.scale || 1)),
          x: monitor.x ?? 0,
          y: monitor.y ?? 0,
          refreshRate: Math.round(monitor.refreshRate ?? DEFAULT_REFRESH_RATE),
          primary: displays.length === 0,
          connected: true,
          degraded: false,
        })
      }
      return displays
    }),
  )

/** The displays in `gnome-randr`'s output, the first one primary. */
export function parseGnomeRandr(stdout: string): Display[] {
  const displays: Display[] = []
  for (const line of stdout.split('\n')) {
    // Basic parsing for connected displays
    const match = line.match(/^(\S+)\s+(\d+)x(\d+)([+-]\d+)([+-]\d+)/)
    if (!match) continue
    const [, name, width, height, x, y] = match
    displays.push({
      id: name,
      name,
      resolution: `${width}x${height}`,
      width: parseInt(width, 10),
      height: parseInt(height, 10),
      x: parseInt(x, 10),
      y: parseInt(y, 10),
      refreshRate: DEFAULT_REFRESH_RATE,
      primary: displays.length === 0,
      connected: true,
      degraded: false,
    })
  }
  return displays
}

/**
 * The connected connectors in /sys/class/drm, for a session without compositor
 * tools. Sysfs modes have no refresh rate, so each gets `fallbackRefreshRate`.
 */
const drmDisplays = (fallbackRefreshRate: () => number) =>
  Effect.tryPromise({ try: () => fs.readdir(DRM_PATH), catch: toError }).pipe(
    Effect.flatMap((entries) =>
      Effect.promise(async () => {
        const displays: Display[] = []
        const refreshRate = fallbackRefreshRate()
        for (const entry of entries) {
          const match = entry.match(DRM_CONNECTOR_PATTERN)
          if (!match) continue

          const connectorName = match[1]
          if (connectorName.startsWith('Writeback')) continue

          try {
            const entryPath = path.join(DRM_PATH, entry)
            const status = (await fs.readFile(path.join(entryPath, 'status'), 'utf-8')).trim()
            if (status !== 'connected') continue

            let width = DEFAULT_DISPLAY_WIDTH
            let height = DEFAULT_DISPLAY_HEIGHT
            try {
              const modes = (await fs.readFile(path.join(entryPath, 'modes'), 'utf-8')).trim()
              const modeMatch = modes.split('\n')[0]?.match(/(\d+)x(\d+)/)
              if (modeMatch) {
                width = parseInt(modeMatch[1], 10)
                height = parseInt(modeMatch[2], 10)
              }
            } catch {
              // modes may be absent for some connectors
            }

            displays.push({
              id: connectorName,
              name: connectorName,
              resolution: `${width}x${height}`,
              width,
              height,
              x: 0,
              y: 0,
              refreshRate,
              primary: displays.length === 0,
              connected: true,
              degraded: true,
            })
          } catch {
            // Individual connector metadata can disappear while scanning.
          }
        }
        return displays
      }),
    ),
  )

/**
 * The connected displays, from the first source that names one: hyprctl, xrandr,
 * wlr-randr, gnome-randr, then /sys/class/drm. A source that cannot run or names
 * none passes to the next; with none, one stand-in display. Hyprland is asked
 * first because its XWayland answers xrandr too, with sizes and positions that
 * need not match the real layout.
 * `readFallbackRefreshRate` fills in the refresh rate where the source has none.
 */
export const detectDisplays = (readFallbackRefreshRate: () => number): Effect.Effect<Display[]> =>
  Effect.firstSuccessOf(
    [
      Effect.flatMap(output(DISPLAY_COMMANDS.hyprlandMonitors), parseHyprland),
      Effect.map(output(DISPLAY_COMMANDS.xrandrQuery), parseXrandr),
      Effect.map(output(DISPLAY_COMMANDS.wlrRandr), parseWlrRandr),
      Effect.map(output(DISPLAY_COMMANDS.gnomeRandrQuery), parseGnomeRandr),
      drmDisplays(readFallbackRefreshRate),
    ].map(Effect.filterOrFail((displays: Display[]) => displays.length > 0)),
  ).pipe(
    Effect.orElseSucceed((): Display[] => [
      {
        id: 'default',
        name: 'Unknown Display',
        resolution: `${DEFAULT_DISPLAY_WIDTH}x${DEFAULT_DISPLAY_HEIGHT}`,
        width: DEFAULT_DISPLAY_WIDTH,
        height: DEFAULT_DISPLAY_HEIGHT,
        x: 0,
        y: 0,
        refreshRate: readFallbackRefreshRate(),
        primary: true,
        connected: true,
        degraded: true,
      },
    ]),
  )

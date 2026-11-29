import { Rpc, RpcGroup } from 'effect/rpc'
import { Schema } from 'effect'
import { SCALING_OPTIONS } from '../contracts/display'
import {
  COMPATIBILITY_STATUSES,
  type CompatibilityStatus,
  type ScanProgress,
} from '../contracts/compatibility'
import {
  EngineOverrides,
  type Wallpaper,
  type WallpaperOverrides,
  type WallpaperProperty,
} from '../contracts/wallpaper'
import type {
  ActiveWallpaperEntry,
  ApplyResult,
  DebugInfo,
  MutationResult,
} from '../../main/services/wallpaper/wallpaper'
import type { compatibilityService } from '../../main/services/compatibility'
import { contract, ScreenTarget } from './schema'

const Success = Schema.Struct({ success: Schema.Boolean })
const WallpaperPath = { path: Schema.String }
const Screen = { screen: Schema.String }

type ScanReportEntry = ReturnType<typeof compatibilityService.getScanReport>[number] & {
  title: string
}

export const WallpaperRpcs = RpcGroup.make(
  // Whether linux-wallpaperengine is on PATH
  Rpc.make('wallpaper.checkBackend', { success: Schema.Struct({ installed: Schema.Boolean }) }),
  Rpc.make('wallpaper.getWallpapers', {
    success: contract<{ wallpapers: Wallpaper[]; appliedHistory: Record<string, number> }>(),
  }),
  // Drop the scan cache so the next getWallpapers scans again
  Rpc.make('wallpaper.invalidateCache', { success: Success }),
  Rpc.make('wallpaper.getOverrides', {
    payload: WallpaperPath,
    success: contract<WallpaperOverrides | undefined>(),
  }),
  // A wallpaper's customizable properties, read from its project.json
  Rpc.make('wallpaper.listProperties', {
    payload: WallpaperPath,
    success: contract<WallpaperProperty[]>(),
  }),
  Rpc.make('wallpaper.setWallpaper', {
    payload: {
      backgroundId: Schema.String,
      screen: Schema.optional(Schema.String),
      scaling: Schema.optional(Schema.Literals(SCALING_OPTIONS.map((o) => o.value))),
      fps: Schema.optional(Schema.Number),
      volume: Schema.optional(Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 100 }))),
      silent: Schema.optional(Schema.Boolean),
      noAutomute: Schema.optional(Schema.Boolean),
      noAudioProcessing: Schema.optional(Schema.Boolean),
      disableMouse: Schema.optional(Schema.Boolean),
      disableParallax: Schema.optional(Schema.Boolean),
      disableParticles: Schema.optional(Schema.Boolean),
      noFullscreenPause: Schema.optional(Schema.Boolean),
      windowed: Schema.optional(
        Schema.Struct({
          x: Schema.Number,
          y: Schema.Number,
          width: Schema.Number,
          height: Schema.Number,
        }),
      ),
    },
    success: contract<ApplyResult>(),
  }),
  // Stop wallpapers. Pass all screens in one call so a shared process is
  // released atomically; per-screen calls race with the respawn of the rest.
  Rpc.make('wallpaper.stopWalpaper', {
    payload: { screen: ScreenTarget },
    success: contract<MutationResult>(),
  }),
  Rpc.make('wallpaper.pause', {
    payload: { screen: ScreenTarget },
    success: contract<MutationResult>(),
  }),
  Rpc.make('wallpaper.resume', {
    payload: { screen: ScreenTarget },
    success: contract<MutationResult>(),
  }),
  Rpc.make('wallpaper.random', {
    payload: { screen: Schema.optional(Schema.String) },
    success: contract<ApplyResult>(),
  }),
  Rpc.make('wallpaper.getActiveWallpaper', { success: contract<ActiveWallpaperEntry[]>() }),
  Rpc.make('wallpaper.saveOverrides', {
    payload: {
      path: Schema.String,
      overrides: Schema.Struct({
        ...EngineOverrides.fields,
        customProperties: Schema.optional(Schema.Record(Schema.String, Schema.String)),
      }),
    },
    success: Success,
  }),
  Rpc.make('wallpaper.resetOverrides', { payload: WallpaperPath, success: Success }),
  // The user's own compatibility tag for a wallpaper
  Rpc.make('wallpaper.setCompatibility', {
    payload: { path: Schema.String, status: Schema.Literals(COMPATIBILITY_STATUSES) },
    success: Success,
  }),
  Rpc.make('wallpaper.getCompatibilityMap', {
    success: contract<Record<string, CompatibilityStatus>>(),
  }),
  Rpc.make('wallpaper.scanAll', { success: contract<{ total: number; scanned: number }>() }),
  Rpc.make('wallpaper.getScanProgress', { success: contract<ScanProgress>() }),
  // Scan results joined with wallpaper titles
  Rpc.make('wallpaper.getScanReport', { success: contract<ScanReportEntry[]>() }),
  Rpc.make('wallpaper.abortScan', { success: Success }),
  Rpc.make('wallpaper.getDebugLogs', { payload: Screen, success: contract<DebugInfo>() }),
  Rpc.make('wallpaper.clearDebugLogs', { payload: Screen, success: Success }),
)

import { Rpc, RpcGroup } from 'effect/rpc'
import { Schema } from 'effect'
import {
  COMPATIBILITY_STATUSES,
  type CompatibilityStatus,
  type ScanProgress,
  type ScanReportEntry,
} from '@wallpaperx/contracts/compatibility'
import { WallpaperKey } from '@wallpaperx/contracts/provider'
import {
  EngineOverrides,
  type ActiveWallpaperEntry,
  type ApplyResult,
  type Catalog,
  type DebugInfo,
  type MutationResult,
  type WallpaperOverrides,
  type WallpaperProperty,
} from '@wallpaperx/contracts/wallpaper'
import { contract, ScreenTarget } from './schema'

const Success = Schema.Struct({ success: Schema.Boolean })
const WallpaperPath = { path: Schema.String }
const WallpaperId = { id: WallpaperKey }
const Screen = { screen: Schema.String }

export const WallpaperRpcs = RpcGroup.make(
  Rpc.make('wallpaper.getWallpapers', {
    success: contract<Catalog>(),
  }),
  // Start a fresh scan of every provider; the next getWallpapers waits for it
  Rpc.make('wallpaper.invalidateCache', { success: Success }),
  // Take a wallpaper out of its provider's library (e.g. Steam unsubscribes; local deletes)
  Rpc.make('wallpaper.remove', {
    payload: WallpaperId,
    success: contract<MutationResult>(),
  }),
  Rpc.make('wallpaper.getOverrides', {
    payload: WallpaperId,
    success: contract<WallpaperOverrides>(),
  }),
  // A wallpaper's customizable properties, read from its project.json, in the system's language
  Rpc.make('wallpaper.listProperties', {
    payload: WallpaperPath,
    success: contract<WallpaperProperty[]>(),
  }),
  // A PNG of the icon of what a user's shortcut opens; null without one
  Rpc.make('wallpaper.getShortcutIcon', {
    payload: { path: Schema.String },
    success: Schema.NullOr(Schema.String),
  }),
  // Show the wallpaper in folder `backgroundId` on one screen, or on every screen when left out.
  // It plays with the settings and its own overrides as they are when it starts
  Rpc.make('wallpaper.setWallpaper', {
    payload: {
      backgroundId: Schema.String,
      // Which one it is, when two share a folder or a file, as two themes can
      id: Schema.optional(WallpaperKey),
      screen: Schema.optional(Schema.String),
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
      id: WallpaperKey,
      overrides: Schema.Struct({
        ...EngineOverrides.fields,
        customProperties: Schema.optional(Schema.Record(Schema.String, Schema.String)),
      }),
    },
    success: Success,
  }),
  Rpc.make('wallpaper.resetOverrides', { payload: WallpaperId, success: Success }),
  // The user's own compatibility tag for a wallpaper
  Rpc.make('wallpaper.setCompatibility', {
    payload: { ...WallpaperId, status: Schema.Literals(COMPATIBILITY_STATUSES) },
    success: Success,
  }),
  // Each tested wallpaper's compatibility, by wallpaper id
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

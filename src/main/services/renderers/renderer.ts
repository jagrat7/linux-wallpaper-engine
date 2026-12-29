import { Context, Effect, FiberSet, Layer } from 'effect'
import type { KindRenderers, RendererId } from '@wallpaperx/contracts/provider'
import type { IRenderer, ProbeResult } from '@wallpaperx/contracts/renderer'
import type { DebugInfo } from '@wallpaperx/contracts/wallpaper'
import { BackendService } from '../backends/backend'
import { CompatibilityService } from '../compatibility'
import { PlaylistService } from '../playlists/playlist'
import { ProviderService } from '../providers/provider'
import { SettingsService } from '../settings'
import { AwwwRenderer } from './awww/awww'
import { ImageRenderer } from './image/image'
import type { RendererDeps } from './renderer.types'
import { detectRenderers, makeDebugLog } from './renderer.utils'
import { WallpaperEngineRenderer } from './wallpaper-engine/wallpaper-engine'

/** The renderers this version has. A static list, like providers and remotes; there is no registry. */
export class RendererService extends Context.Service<
  RendererService,
  {
    /**
     * Every renderer, by id. `KIND_RENDERERS` says which draw each kind, best
     * first; `pickRenderer` in the supervisor takes the one `detect` makes active.
     */
    readonly renderers: Readonly<Record<RendererId, IRenderer>>

    /** The command and output of each screen's last start, kept in debug mode, for the debug panel. */
    readonly debugLog: {
      read(screen: string): DebugInfo | undefined
      clear(screen: string): void
    }

    /**
     * The compatibility scan's way in: runs the Wallpaper Engine wallpaper in
     * `wallpaperPath` in a 1×1 window for up to five seconds and hands back what
     * it wrote to stderr. `undefined` when the app quits during the probe.
     */
    probe(wallpaperPath: string): Effect.Effect<ProbeResult | undefined>

    /**
     * Every kind with more than one renderer, each renderer with whether it works
     * on this machine, and the one that draws the kind (`active`). Reads the
     * settings, the backend service and the session's environment;
     * `wallpaperEngineShowing` adds awww's warning.
     */
    detect(options?: { wallpaperEngineShowing?: boolean }): Effect.Effect<KindRenderers[]>
  }
>()('wallpaperx/RendererService') {
  /**
   * `detect`, from the backend and settings services alone, for a service the
   * renderers read, as the provider service is, which cannot depend on this one.
   */
  static readonly detectWith = (
    deps: { backend: BackendService['Service']; settings: SettingsService['Service'] },
    options?: { wallpaperEngineShowing?: boolean },
  ): Effect.Effect<KindRenderers[]> => detectRenderers(deps, options)

  static readonly layer = Layer.effect(
    RendererService,
    Effect.gen(function* () {
      const settings = yield* SettingsService
      const deps: RendererDeps = {
        backend: yield* BackendService,
        compatibility: yield* CompatibilityService,
        playlist: yield* PlaylistService,
        provider: yield* ProviderService,
        settings,
        debugLog: makeDebugLog(settings),
        scope: yield* Effect.scope,
        fork: yield* FiberSet.makeRuntime(),
      }
      const wallpaperEngine = new WallpaperEngineRenderer(deps)
      const renderers = {
        'linux-wallpaperengine': wallpaperEngine,
        swaybg: new ImageRenderer(deps),
        awww: new AwwwRenderer(deps),
      }
      // Every backend a renderer started dies with the layer, when the app quits
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          for (const each of Object.values(renderers)) each.shutdown()
        }),
      )

      return RendererService.of({
        renderers,
        debugLog: deps.debugLog,
        probe: (wallpaperPath) => wallpaperEngine.probe(wallpaperPath),
        detect: (options) => RendererService.detectWith(deps, options),
      })
    }),
  )
}

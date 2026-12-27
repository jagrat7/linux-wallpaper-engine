import { nativeImage } from 'electron'
import * as fs from 'node:fs/promises'
import { Context, Effect, Fiber, FiberSet, Layer, Schema, Semaphore } from 'effect'
import {
  MakerAction,
  MakerProjectId,
  type MakerRender,
  type MakerResult,
  type MakerSnapshot,
} from '@wallpaperx/contracts/maker'
import { WALLPAPER_ENGINE_BACKEND } from '@wallpaperx/contracts/provider'
import { fromPromise } from '../../utils/effect'
import {
  installProjectsDir,
  captureProject,
  readProjects,
  showInPreview,
} from '../../utils/maker-project'
import { BackendService } from '../backends/backend'
import { InvalidationService } from '../invalidation'
import { PlaylistService } from '../playlists/playlist'
import { SettingsService } from '../settings'
import { findEffects } from './maker.effects'
import {
  NO_INSTALL_MESSAGE,
  PARTICLE_SETTLE_MS,
  message,
  writeAction,
  writeThumbnail,
} from './maker.utils'

/**
 * Scene wallpapers built in this app. Each project is a folder in Wallpaper Engine's own
 * `projects/myprojects`, so without an install there are none, holding the editable
 * `maker.json` and the files the editor itself would write for it: project.json, scene.json,
 * models, materials and compiled `.tex` textures (docs/re/). The library finds them like any
 * other local scene. Previews are drawn by linux-wallpaperengine off screen (`--headless`) where
 * it can, as single frames one at a time and as a live stream (`makerPreviewResponse` in
 * utils/maker-project); an older renderer draws single frames in a window of its own.
 */
export class MakerService extends Context.Service<
  MakerService,
  {
    /** Where Wallpaper Engine is installed, whether previews can render, and every project the maker wrote. */
    readonly snapshot: Effect.Effect<MakerSnapshot>

    /**
     * Start empty, from a picture or from another project, save, preview or import an asset, or
     * delete one. Edits run one at a time, in the order they came, so file writes cannot overlap,
     * and one that started finishes when its caller goes away. None waits for a capture to draw.
     */
    mutate(action: MakerAction): Effect.Effect<MakerResult>

    /**
     * One frame of a project as linux-wallpaperengine plays it. Drawn off screen where the
     * renderer takes `--headless`, else in a window of its own, never on a screen's background.
     * Callers that ask for the same project while its render waits share it. The frame also
     * replaces the project's preview image unless the author picked a custom cover.
     */
    render(id: string): Effect.Effect<MakerRender>
  }
>()('wallpaperx/MakerService') {
  static readonly layer = Layer.effect(
    MakerService,
    Effect.gen(function* () {
      const backends = yield* BackendService
      const invalidation = yield* InvalidationService
      const playlists = yield* PlaylistService
      const settings = yield* SettingsService
      // One permit, so edits run in the order they came, and a capture copies what came before it
      const turn = yield* Semaphore.make(1)
      // One capture at a time. It draws from its copy, so a slow renderer never holds up a save
      const drawing = yield* Semaphore.make(1)
      // Held while projects are read or written: a project listed halfway through its save would
      // look gone, and close its editor
      const files = yield* Semaphore.make(1)
      // Each runs in a fiber of its own here, so leaving the editor never cuts a save short
      const work = yield* FiberSet.make()
      const runInTurn = yield* FiberSet.makeRuntimePromise()
      // The renders still waiting their turn, by project
      const waitingRenders = new Map<string, Fiber.Fiber<MakerRender>>()

      // The installed Wallpaper Engine, or null
      const install = Effect.gen(function* () {
        const configured =
          settings.getSetting('assetsDir') ?? (yield* playlists.resolveWallpaperEngineAssetsDir())
        const assetsDir = configured
          ? yield* Effect.promise(() =>
              fs.access(configured).then(
                () => configured,
                () => null,
              ),
            )
          : null
        return assetsDir ? { root: installProjectsDir(assetsDir), assetsDir } : null
      })
      const folders = Effect.filterOrFail(
        install,
        (found) => found !== null,
        () => new Error(NO_INSTALL_MESSAGE),
      )

      // linux-wallpaperengine as installed: whether it is there, and the optional flags its help lists
      const engine = Effect.map(backends.query([WALLPAPER_ENGINE_BACKEND]), (states) => {
        const state = states.get(WALLPAPER_ENGINE_BACKEND.command)
        const accepts = state?.accepts ?? []
        return {
          installed: state?.installed ?? false,
          accepts,
          canAnimateModels: accepts.includes('--check-model'),
        }
      })

      const snapshot = Effect.gen(function* () {
        const found = yield* install
        const [{ installed, accepts, canAnimateModels }, projects] = yield* Effect.all(
          [
            engine,
            files.withPermit(Effect.promise(async () => (found ? readProjects(found.root) : []))),
          ],
          { concurrency: 'unbounded' },
        )
        return {
          install: found,
          canRender: installed,
          canStream: accepts.includes('--headless') && accepts.includes('--frame-stream'),
          canEditLive: accepts.includes('--properties-file'),
          canAnimateModels,
          canWrapLoop: accepts.includes('wraploop'),
          canAnimateLayers: accepts.includes('layer-keyframes'),
          canReportShaders: accepts.includes('shader-errors'),
          canBlendMaterials: accepts.includes('material-blending'),
          canRunEvents: accepts.includes('animation-events'),
          projects,
        } satisfies MakerSnapshot
      })

      const mutate = Effect.fnUntraced(function* (action: MakerAction) {
        // Looking for effects writes nothing and can take a while, so saves don't wait for it
        if (action.kind === 'findEffects') return yield* apply(action)
        const fiber = yield* FiberSet.run(
          work,
          turn.withPermit(Effect.uninterruptible(apply(action))),
        )
        return yield* Fiber.join(fiber)
      })

      const apply = (input: MakerAction): Effect.Effect<MakerResult> =>
        Effect.gen(function* () {
          const action = yield* Schema.decodeUnknownEffect(MakerAction)(input)
          if (action.kind === 'preview') {
            const live = yield* fromPromise(() =>
              showInPreview(action.id, action.document, action.frame),
            )
            return { success: true, live } satisfies MakerResult
          }
          const { root, assetsDir } = yield* folders
          if (action.kind === 'findEffects') {
            const found = yield* fromPromise(() => findEffects(action.folder, assetsDir))
            return { success: true, found } satisfies MakerResult
          }
          // Only a model asks what the renderer can do, as that takes running it
          const { canAnimateModels } =
            action.kind === 'addModel' ? yield* engine : { canAnimateModels: false }
          const result = yield* files.withPermit(
            fromPromise(() => writeAction(action, root, assetsDir, canAnimateModels)),
          )
          if (result.success && (action.kind === 'create' || action.kind === 'delete')) {
            invalidation.emit('wallpaper.getWallpapers')
          }
          return result
        }).pipe(
          Effect.catch((error) =>
            Effect.succeed<MakerResult>({
              success: false,
              error: message(error, 'The project could not be written'),
            }),
          ),
        )

      const render = Effect.fnUntraced(function* (id: string) {
        const waiting = waitingRenders.get(id)
        if (waiting) return yield* Fiber.join(waiting)
        const fiber = yield* FiberSet.run(
          work,
          drawing.withPermit(
            Effect.suspend(() => {
              waitingRenders.delete(id)
              return capture(id)
            }),
          ),
          // Listed below before it starts, as starting takes it off the list
          { startImmediately: false },
        )
        waitingRenders.set(id, fiber)
        return yield* Fiber.join(fiber)
      })

      const capture = (input: string): Effect.Effect<MakerRender> =>
        Effect.gen(function* () {
          const id = yield* Schema.decodeUnknownEffect(MakerProjectId)(input)
          const { root, assetsDir } = yield* folders
          const { accepts } = yield* engine
          const png = yield* fromPromise(() =>
            captureProject(
              root,
              id,
              {
                assetsDir,
                headless: accepts.includes('--headless'),
                particleSettleMs: PARTICLE_SETTLE_MS,
              },
              (run) => runInTurn(turn.withPermit(Effect.promise(run))),
              // The library and the project list show the wallpaper as it now looks
              (dir, frame) => writeThumbnail(dir, nativeImage.createFromBuffer(frame)),
            ),
          )
          return {
            success: true,
            image: `data:image/png;base64,${png.toString('base64')}`,
          } satisfies MakerRender
        }).pipe(
          Effect.catch((error) =>
            Effect.succeed<MakerRender>({
              success: false,
              error: message(error, 'The preview could not be rendered'),
            }),
          ),
        )

      return MakerService.of({ snapshot, mutate, render })
    }),
  )
}

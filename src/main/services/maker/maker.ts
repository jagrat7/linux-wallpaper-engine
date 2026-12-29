import { app, nativeImage } from 'electron'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { Context, Effect, Fiber, FiberSet, Layer, Queue, Schema, Semaphore, Stream } from 'effect'
import {
  MakerAction,
  MakerProjectId,
  type MakerRender,
  type MakerResult,
  type MakerSnapshot,
  type MakerVideoInput,
  type MakerVideoProgress,
} from '@wallpaperx/contracts/maker'
import { VideoFailed } from '../../../shared/rpc/maker'
import { fromPromise } from '../../utils/effect'
import { engineFeatures } from '../../utils/engine'
import {
  installProjectsDir,
  captureProject,
  readProject,
  readProjects,
  showInPreview,
} from '../../utils/maker-project'
import { ffmpegEncoders, renderVideo as encodeVideo, videoFormats } from '../../utils/maker-video'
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
 * other local scene. Previews are drawn by Lovely off screen (`--headless`),
 * as single frames one at a time and as a live stream (`makerPreviewResponse` in
 * utils/maker-project).
 */
export class MakerService extends Context.Service<
  MakerService,
  {
    /** Where Wallpaper Engine is installed, and every project the maker wrote. */
    readonly snapshot: Effect.Effect<MakerSnapshot>

    /**
     * Start empty, from a picture or from another project, save, preview or import an asset, or
     * delete one. Edits run one at a time, in the order they came, so file writes cannot overlap,
     * and one that started finishes when its caller goes away. None waits for a capture to draw.
     */
    mutate(action: MakerAction): Effect.Effect<MakerResult>

    /**
     * One frame of a project as Lovely plays it. Drawn off screen.
     * Callers that ask for the same project while its render waits share it. The frame also
     * replaces the project's preview image unless the author picked a custom cover.
     */
    render(id: string): Effect.Effect<MakerRender>

    /**
     * Writes a saved project to a video file with the user's ffmpeg, drawn off screen at an exact
     * frame rate and without sound, while the stream runs. It answers how far it is, and last where
     * the file is. Ending the stream early cancels it and leaves nothing behind. One at a time.
     */
    renderVideo(input: MakerVideoInput): Stream.Stream<MakerVideoProgress, VideoFailed>
  }
>()('wallpaperx/MakerService') {
  static readonly layer = Layer.effect(
    MakerService,
    Effect.gen(function* () {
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

      // What decides how a project is written, by the features this Lovely has
      const engine = Effect.map(engineFeatures, (features) => ({
        features,
        canUsePaths: features.has('paths'),
        canRigPuppets: features.has('puppet-rigs'),
      }))

      const snapshot = Effect.gen(function* () {
        const found = yield* install
        const [{ features, canUsePaths, canRigPuppets }, encoders, projects] = yield* Effect.all(
          [
            engine,
            Effect.promise(ffmpegEncoders),
            files.withPermit(Effect.promise(async () => (found ? readProjects(found.root) : []))),
          ],
          { concurrency: 'unbounded' },
        )
        return {
          install: found,
          canDrawParticles: features.has('particle-elements'),
          canReportShaders: features.has('shader-errors'),
          canBlendMaterials: features.has('material-blending'),
          videoFormats: encoders && videoFormats(encoders),
          canPlayWeb: features.has('local-web'),
          canPlayMedia: features.has('scene-media'),
          canDrawSpace: features.has('camera-layers'),
          canPlayMotion: features.has('state-machines'),
          canUsePaths,
          canUseSceneApi: features.has('scene-script'),
          canShareAnimations: features.has('global-animations'),
          canRigPuppets,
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
              showInPreview(action.id, action.document, action.frame, action.view),
            )
            return { success: true, live } satisfies MakerResult
          }
          const { root, assetsDir } = yield* folders
          if (action.kind === 'findEffects') {
            const found = yield* fromPromise(() => findEffects(action.folder, assetsDir))
            return { success: true, found } satisfies MakerResult
          }
          // What goes into scene.json depends on what the renderer can play
          const renderer = yield* engine
          const result = yield* files.withPermit(
            fromPromise(() => writeAction(action, root, assetsDir, renderer)),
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
          const png = yield* fromPromise(() =>
            captureProject(
              root,
              id,
              { assetsDir, particleSettleMs: PARTICLE_SETTLE_MS },
              (run) => runInTurn(turn.withPermit(Effect.promise(run))),
              // The library and the project list show the wallpaper as it now looks
              (dir, frame, file) => writeThumbnail(dir, nativeImage.createFromBuffer(frame), file),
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

      // One permit, as each video takes the whole graphics card and every core
      const videoTurn = yield* Semaphore.make(1)
      const renderVideo = ({ id, folder, ...video }: MakerVideoInput) =>
        Stream.callback<MakerVideoProgress, VideoFailed>((progress) =>
          Effect.gen(function* () {
            const { root, assetsDir } = yield* folders
            const encoders = yield* Effect.promise(ffmpegEncoders)
            if (!encoders) return yield* Effect.fail(new Error('FFmpeg is not installed.'))
            const dir = path.join(root, id)
            const { document } = yield* files.withPermit(fromPromise(() => readProject(id, dir)))
            const abort = new AbortController()
            const writing = encodeVideo({
              projectDir: dir,
              assetsDir,
              title: document.title,
              folder: folder || app.getPath('videos'),
              encoders,
              video,
              signal: abort.signal,
              onProgress: (state) => Queue.offerUnsafe(progress, state),
            })
            yield* fromPromise(() => writing).pipe(
              // Cancelled once both programs stopped and the unfinished file is gone
              Effect.onInterrupt(() =>
                Effect.promise(() => {
                  abort.abort()
                  return writing.catch(() => undefined)
                }),
              ),
            )
            Queue.endUnsafe(progress)
          }).pipe(
            (writing) => videoTurn.withPermit(writing),
            Effect.mapError(
              (error) => new VideoFailed({ message: message(error, 'The video was not written') }),
            ),
          ),
        )

      return MakerService.of({ snapshot, mutate, render, renderVideo })
    }),
  )
}

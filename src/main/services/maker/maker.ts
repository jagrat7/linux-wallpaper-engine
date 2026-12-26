import { nativeImage } from 'electron'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import {
  MAKER_DOCUMENT_FILE,
  makerProjectId,
  nextMakerId,
  MakerAction,
  MakerProjectId,
  type MakerDocument,
  type MakerLayer,
  type MakerRender,
  type MakerResult,
  type MakerSnapshot,
} from '@wallpaperx/contracts/maker'
import { Schema } from 'effect'
import { hostCommandExists } from '../../utils/host'
import {
  MAKER_PREVIEW_FILE,
  buildProject,
  fallbackProjectsDir,
  imageLayer,
  installProjectsDir,
  newDocument,
  previewSize,
  readProjects,
  readProject,
  renderProject,
  showInPreview,
  writeProject,
} from '../../utils/maker-project'
import { invalidationService } from '../invalidation'
import { playlistService } from '../playlists/playlist'
import { settingsService } from '../settings'
import type { IMakerService } from './maker.interface'
import {
  PARTICLE_SETTLE_MS,
  THUMBNAIL_WIDTH,
  decodePicture,
  freeName,
  message,
  rendererAccepts,
  writeSound,
  writeTexture,
} from './maker.utils'

/**
 * Scene wallpapers built in this app. Each project is a folder in Wallpaper Engine's own
 * `projects/myprojects` (or the app's data folder without an install) holding the editable
 * `maker.json` and the files the editor itself would write for it: project.json, scene.json,
 * models, materials and compiled `.tex` textures (docs/re/). The library finds them like any
 * other local scene. Previews are drawn by linux-wallpaperengine off screen (`--headless`) where
 * it can, as single frames one at a time and as a live stream (`makerPreviewResponse` in maker.utils); an older
 * renderer draws single frames in a window of its own.
 */
class MakerService implements IMakerService {
  private static instance: MakerService | null = null

  private workQueue: Promise<unknown> = Promise.resolve()
  private waitingRenders = new Map<string, Promise<MakerRender>>()

  static getInstance(): MakerService {
    if (!MakerService.instance) {
      MakerService.instance = new MakerService()
    }
    return MakerService.instance
  }

  /** Finds the output folder, render support, and readable maker projects. */
  async snapshot(): Promise<MakerSnapshot> {
    const configured =
      settingsService.getSetting('assetsDir') ??
      (await playlistService.resolveWallpaperEngineAssetsDir())
    const assetsDir = configured
      ? await fs.access(configured).then(
          () => configured,
          () => null,
        )
      : null
    const root = assetsDir ? installProjectsDir(assetsDir) : fallbackProjectsDir()
    const [canRender, accepts, projects] = await Promise.all([
      hostCommandExists('linux-wallpaperengine'),
      rendererAccepts(),
      readProjects(root),
    ])
    const canStream = accepts.includes('--headless') && accepts.includes('--frame-stream')
    return {
      root,
      sharedWithEditor: assetsDir !== null,
      assetsDir,
      canRender,
      canStream,
      canEditLive: accepts.includes('--properties-file'),
      projects,
    }
  }

  /** Serializes edits and captures so file writes cannot overlap or race a preview. */
  mutate(action: MakerAction): Promise<MakerResult> {
    const run = this.workQueue.then(() => this.apply(action))
    this.workQueue = run.catch(() => undefined)
    return run
  }

  private async apply(input: MakerAction): Promise<MakerResult> {
    try {
      const action = Schema.decodeUnknownSync(MakerAction)(input)
      if (action.kind === 'create') {
        const picture = decodePicture(action.image)
        if ('error' in picture) return { success: false, error: picture.error }
        const { root, assetsDir } = await this.snapshot()
        await fs.mkdir(root, { recursive: true })
        const id = await freeName(root, makerProjectId(action.title))
        const dir = path.join(root, id)
        const texture = await writeTexture(dir, action.image, picture)
        const { width, height } = picture
        const document = newDocument(action.title, width, height, texture)
        await writeProject(dir, buildProject(document), assetsDir)
        await fs.writeFile(
          path.join(dir, MAKER_PREVIEW_FILE),
          picture.image
            .resize({ width: Math.min(width, THUMBNAIL_WIDTH), quality: 'good' })
            .toJPEG(85),
        )
        invalidationService.emit('wallpaper.getWallpapers')
        return { success: true, project: await readProject(id, dir) }
      }

      if (action.kind === 'preview') {
        return { success: true, live: await showInPreview(action.id, action.document) }
      }

      const { root, assetsDir } = await this.snapshot()
      const dir = path.join(root, action.id)
      await fs.access(path.join(dir, MAKER_DOCUMENT_FILE))

      if (action.kind === 'delete') {
        await fs.rm(dir, { recursive: true })
        invalidationService.emit('wallpaper.getWallpapers')
        return { success: true }
      }
      // The document on disk with one more layer on top
      const addLayer = async (layer: (document: MakerDocument) => MakerLayer) => {
        const { document } = await readProject(action.id, dir)
        await writeProject(
          dir,
          buildProject({ ...document, layers: [...document.layers, layer(document)] }),
          assetsDir,
        )
      }
      if (action.kind === 'addImage') {
        const picture = decodePicture(action.image)
        if ('error' in picture) return { success: false, error: picture.error }
        const texture = await writeTexture(dir, action.image, picture)
        if (action.target === 'texture') return { success: true, texture }
        await addLayer((document) =>
          imageLayer(document, nextMakerId(document), texture, picture.width, picture.height),
        )
      } else if (action.kind === 'addSound') {
        const sound = await writeSound(dir, action.sound)
        if (typeof sound !== 'string') return { success: false, error: sound.error }
        await addLayer((document) => ({
          kind: 'sound',
          id: nextMakerId(document),
          name: path.basename(action.sound.name, path.extname(action.sound.name)),
          visible: true,
          origin: [document.width / 2, document.height / 2],
          sound,
          loop: true,
          volume: 1,
        }))
      } else {
        await writeProject(dir, buildProject(action.document), assetsDir)
        const live = await showInPreview(action.id, action.document)
        return { success: true, project: await readProject(action.id, dir), live }
      }
      return { success: true, project: await readProject(action.id, dir) }
    } catch (error) {
      return { success: false, error: message(error, 'The project could not be written') }
    }
  }

  /** Captures one frame without applying the project to a desktop, and keeps it as the project's preview. */
  render(id: string): Promise<MakerRender> {
    const waiting = this.waitingRenders.get(id)
    if (waiting) return waiting
    const run = this.workQueue.then(async (): Promise<MakerRender> => {
      this.waitingRenders.delete(id)
      try {
        Schema.decodeUnknownSync(MakerProjectId)(id)
        const { root, assetsDir } = await this.snapshot()
        const dir = path.join(root, id)
        const { document } = await readProject(id, dir)
        const hasParticles = document.layers.some((layer) => layer.kind === 'particle')
        const png = await renderProject({
          projectDir: dir,
          assetsDir,
          ...previewSize(document.width, document.height),
          ...(hasParticles && { settleMs: PARTICLE_SETTLE_MS }),
          headless: (await rendererAccepts()).includes('--headless'),
        })
        // The library and the project list show the wallpaper as it now looks
        const frame = nativeImage.createFromBuffer(png)
        await fs.writeFile(
          path.join(dir, MAKER_PREVIEW_FILE),
          frame
            .resize({ width: Math.min(frame.getSize().width, THUMBNAIL_WIDTH), quality: 'good' })
            .toJPEG(85),
        )
        return { success: true, image: `data:image/png;base64,${png.toString('base64')}` }
      } catch (error) {
        return { success: false, error: message(error, 'The preview could not be rendered') }
      }
    })
    this.waitingRenders.set(id, run)
    this.workQueue = run.catch(() => undefined)
    return run
  }
}

export const makerService = MakerService.getInstance()

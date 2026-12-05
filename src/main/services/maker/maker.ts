import { nativeImage } from 'electron'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import {
  MAKER_DOCUMENT_FILE,
  MAKER_MAX_IMAGE_SIDE,
  MAKER_PROJECT_PREFIX,
  makerProjectId,
  makerTextureStem,
  nextMakerId,
  type MakerDocument,
  type MakerProject,
} from '../../../shared/constants/maker'
import { hostCommandExists } from '../../utils/host'
import {
  MAKER_PREVIEW_FILE,
  MAKER_TEXTURE_SETTINGS,
  buildProject,
  fallbackProjectsDir,
  imageLayer,
  installProjectsDir,
  makerJson,
  newDocument,
  previewSize,
  readProjects,
  renderProject,
  writeProject,
} from '../../utils/maker-project'
import { TEX_FLAGS, encodeTex } from '../../utils/tex'
import { invalidationService } from '../invalidation'
import { playlistService } from '../playlists/playlist'
import { settingsService } from '../settings'
import type { IMakerService } from './maker.interface'
import type {
  MakerAction,
  MakerImageInput,
  MakerRender,
  MakerResult,
  MakerSnapshot,
} from './maker.types'

export type { MakerAction, MakerRender, MakerResult, MakerSnapshot } from './maker.types'

const THUMBNAIL_WIDTH = 512
// Particles need a few seconds on screen before a frame shows them
const PARTICLE_SETTLE_MS = 2500

/** A decoded picture and the file it came from. */
interface Picture {
  image: Electron.NativeImage
  file: Buffer
  width: number
  height: number
}

const message = (error: unknown, fallback: string) =>
  error instanceof Error ? error.message : fallback

class MakerService implements IMakerService {
  private static instance: MakerService | null = null

  // Tail of the render queue: the renderer opens a window per capture, so they run in turn
  private renderQueue: Promise<unknown> = Promise.resolve()
  // Renders that have not started yet, by project: a request made meanwhile shares the wait
  private waitingRenders = new Map<string, Promise<MakerRender>>()

  private constructor() {}

  static getInstance(): MakerService {
    if (!MakerService.instance) {
      MakerService.instance = new MakerService()
    }
    return MakerService.instance
  }

  // ── Public API ─────────────────────────────────────────────────────────

  async snapshot(): Promise<MakerSnapshot> {
    const assetsDir = await this.assetsDir()
    const root = assetsDir ? installProjectsDir(assetsDir) : fallbackProjectsDir()
    const [canRender, projects] = await Promise.all([
      hostCommandExists('linux-wallpaperengine'),
      readProjects(root),
    ])
    return { root, sharedWithEditor: assetsDir !== null, assetsDir, canRender, projects }
  }

  async mutate(action: MakerAction): Promise<MakerResult> {
    try {
      switch (action.kind) {
        case 'create':
          return await this.create(action.title, action.image)
        case 'addImage':
          return await this.addImage(action.id, action.image)
        case 'save':
          return await this.save(action.id, action.document)
        default:
          return await this.remove(action.id)
      }
    } catch (error) {
      return { success: false, error: message(error, 'The project could not be written') }
    }
  }

  render(id: string): Promise<MakerRender> {
    const waiting = this.waitingRenders.get(id)
    if (waiting) return waiting
    const run = this.renderQueue.then(() => {
      this.waitingRenders.delete(id)
      return this.renderNow(id)
    })
    this.waitingRenders.set(id, run)
    this.renderQueue = run.catch(() => undefined)
    return run
  }

  // ── Private: locations ─────────────────────────────────────────────────

  private async assetsDir(): Promise<string | null> {
    const configured =
      settingsService.getSetting('assetsDir') ??
      (await playlistService.resolveWallpaperEngineAssetsDir())
    if (!configured) return null
    return fs.access(configured).then(
      () => configured,
      () => null,
    )
  }

  // A project folder inside the root, refusing ids that are not the maker's own or leave the root
  private async projectDir(id: string): Promise<{ dir: string; assetsDir: string | null }> {
    if (!id.startsWith(MAKER_PROJECT_PREFIX) || path.basename(id) !== id) {
      throw new Error(`Not a maker project: ${id}`)
    }
    const { root, assetsDir } = await this.snapshot()
    return { dir: path.join(root, id), assetsDir }
  }

  private async readProject(id: string, dir: string): Promise<MakerProject> {
    const document: MakerDocument = JSON.parse(
      await fs.readFile(path.join(dir, MAKER_DOCUMENT_FILE), 'utf8'),
    )
    return { id, path: dir, document, thumbnail: path.join(dir, MAKER_PREVIEW_FILE) }
  }

  // ── Private: mutations ─────────────────────────────────────────────────

  private async create(title: string, input: MakerImageInput): Promise<MakerResult> {
    const picture = this.decode(input)
    if ('error' in picture) return { success: false, error: picture.error }

    const { root, assetsDir } = await this.snapshot()
    await fs.mkdir(root, { recursive: true })
    const id = await this.freeName(root, makerProjectId(title))
    const dir = path.join(root, id)
    const texture = await this.writeTexture(dir, input, picture)
    const { width, height } = picture
    await writeProject(dir, buildProject(newDocument(title, width, height, texture)), assetsDir)
    await fs.writeFile(
      path.join(dir, MAKER_PREVIEW_FILE),
      picture.image.resize({ width: Math.min(width, THUMBNAIL_WIDTH), quality: 'good' }).toJPEG(85),
    )

    invalidationService.emit('wallpaper.getWallpapers')
    return { success: true, project: await this.readProject(id, dir) }
  }

  private async addImage(id: string, input: MakerImageInput): Promise<MakerResult> {
    const picture = this.decode(input)
    if ('error' in picture) return { success: false, error: picture.error }

    const { dir, assetsDir } = await this.projectDir(id)
    const { document } = await this.readProject(id, dir)
    const texture = await this.writeTexture(dir, input, picture)
    document.layers.push(
      imageLayer(document, nextMakerId(document), texture, picture.width, picture.height),
    )
    await writeProject(dir, buildProject(document), assetsDir)
    return { success: true, project: await this.readProject(id, dir) }
  }

  private async save(id: string, document: MakerDocument): Promise<MakerResult> {
    const { dir, assetsDir } = await this.projectDir(id)
    // Only an existing project can be saved: its textures were written when they were imported
    await fs.access(path.join(dir, MAKER_DOCUMENT_FILE))
    await writeProject(dir, buildProject(document), assetsDir)
    return { success: true, project: await this.readProject(id, dir) }
  }

  private async remove(id: string): Promise<MakerResult> {
    const { dir } = await this.projectDir(id)
    // The document marks a folder as written by the maker; anything else is left alone
    await fs.access(path.join(dir, MAKER_DOCUMENT_FILE))
    await fs.rm(dir, { recursive: true })
    invalidationService.emit('wallpaper.getWallpapers')
    return { success: true }
  }

  // ── Private: pictures ──────────────────────────────────────────────────

  private decode(input: MakerImageInput): Picture | { error: string } {
    const file = Buffer.from(input.data, 'base64')
    const image = nativeImage.createFromBuffer(file)
    const { width, height } = image.getSize()
    if (image.isEmpty() || width === 0 || height === 0) {
      return { error: 'That file is not a PNG or JPEG image' }
    }
    if (width > MAKER_MAX_IMAGE_SIDE || height > MAKER_MAX_IMAGE_SIDE) {
      return { error: `Images can be at most ${MAKER_MAX_IMAGE_SIDE} pixels on a side` }
    }
    return { image, file, width, height }
  }

  /**
   * A picture's files under materials/, as the editor lays them out: the source image, the
   * compiler settings and the compiled texture. Returns the texture's stem.
   */
  private async writeTexture(dir: string, input: MakerImageInput, picture: Picture) {
    const materials = path.join(dir, 'materials')
    await fs.mkdir(materials, { recursive: true })
    const extension = path.extname(input.name).toLowerCase() === '.png' ? '.png' : '.jpg'
    const texture = await this.freeName(materials, makerTextureStem(input.name), '.tex')
    await Promise.all([
      fs.writeFile(path.join(materials, `${texture}${extension}`), picture.file),
      fs.writeFile(path.join(materials, `${texture}.tex-json`), makerJson(MAKER_TEXTURE_SETTINGS)),
      fs.writeFile(
        path.join(materials, `${texture}.tex`),
        encodeTex({
          width: picture.width,
          height: picture.height,
          rgba: this.toRgba(picture.image),
          flags: TEX_FLAGS.clampUvs,
        }),
      ),
    ])
    return texture
  }

  // The first of `name`, `name-2`, `name-3`, ... that nothing in `directory` uses yet
  private async freeName(directory: string, name: string, extension = ''): Promise<string> {
    for (let attempt = 1; ; attempt++) {
      const candidate = attempt === 1 ? name : `${name}-${attempt}`
      const taken = await fs.access(path.join(directory, `${candidate}${extension}`)).then(
        () => true,
        () => false,
      )
      if (!taken) return candidate
    }
  }

  // Electron hands out premultiplied BGRA; a texture stores straight RGBA
  private toRgba(image: Electron.NativeImage): Uint8Array {
    const pixels = new Uint8Array(image.toBitmap())
    for (let offset = 0; offset < pixels.length; offset += 4) {
      const alpha = pixels[offset + 3]
      const blue = pixels[offset]
      const red = pixels[offset + 2]
      if (alpha === 255 || alpha === 0) {
        pixels[offset] = red
        pixels[offset + 2] = blue
        continue
      }
      const scale = 255 / alpha
      pixels[offset] = Math.min(255, Math.round(red * scale))
      pixels[offset + 1] = Math.min(255, Math.round(pixels[offset + 1] * scale))
      pixels[offset + 2] = Math.min(255, Math.round(blue * scale))
    }
    return pixels
  }

  // ── Private: render ────────────────────────────────────────────────────

  private async renderNow(id: string): Promise<MakerRender> {
    try {
      const { dir, assetsDir } = await this.projectDir(id)
      const { document } = await this.readProject(id, dir)
      const hasParticles = document.layers.some((layer) => layer.kind === 'particle')
      const png = await renderProject({
        projectDir: dir,
        assetsDir,
        ...previewSize(document.width, document.height),
        ...(hasParticles && { settleMs: PARTICLE_SETTLE_MS }),
      })
      return { success: true, image: `data:image/png;base64,${png.toString('base64')}` }
    } catch (error) {
      return { success: false, error: message(error, 'The preview could not be rendered') }
    }
  }
}

export const makerService = MakerService.getInstance()

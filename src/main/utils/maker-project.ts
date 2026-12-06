import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import {
  MAKER_DOCUMENT_FILE,
  MAKER_DOCUMENT_VERSION,
  MAKER_PARTICLE_PRESETS,
  MAKER_PROJECT_PREFIX,
  findMakerEffect,
  isMakerPropertyActive,
  makerEffectValue,
  nextMakerId,
  MakerDocument,
  MakerProjectId,
  type MakerEffectInstance,
  type MakerLayer,
  type MakerProject,
  type MakerUserProperty,
  type MakerValue,
} from '@wallpaperx/contracts/maker'
import { Schema } from 'effect'
import { hostExecFileAsync, hostSpawn } from './host'

// ── Scene generation (pure) ────────────────────────────────────────────────
//
// The shapes below follow what the Wallpaper Engine 2.8.52 editor wrote for the same actions
// (docs/re/live-editor.md): file names, the model and material per image, ids, key order and
// value encodings. Where the installed renderer needs something else, a comment says so.

/** A file the maker writes itself, relative to the project folder. */
export interface MakerFile {
  path: string
  data: string
}

/** A file copied as is from the Wallpaper Engine assets directory. */
export interface MakerCopy {
  from: string
  to: string
}

export interface MakerBuild {
  files: MakerFile[]
  copies: MakerCopy[]
}

export const MAKER_PREVIEW_FILE = 'preview.jpg'

/** What the editor writes next to an imported picture; its compiler reads it to rebuild the .tex. */
export const MAKER_TEXTURE_SETTINGS = {
  bleedtransparentcolors: true,
  clampuvs: true,
  format: 'rgba8888',
  halfmip: true,
  nonpoweroftwo: true,
}

// Keys in alphabetical order at every level, as the editor saves them
const sorted = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(sorted)
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(
    Object.entries(value)
      .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, entry]) => [key, sorted(entry)]),
  )
}

export const makerJson = (value: unknown) => `${JSON.stringify(sorted(value), null, '\t')}\n`

const vector = (...components: number[]) =>
  components.map((component) => component.toFixed(5)).join(' ')

/**
 * A unit-range colour as the editor writes one, every channel with decimals. The installed
 * renderer reads a colour without a decimal point, such as `1 1 1`, as 0-255 channels, so
 * white text drew black.
 */
const unitColor = (color: string) =>
  vector(
    ...color
      .trim()
      .split(/\s+/)
      .map((channel) => Number(channel) || 0),
  )

/**
 * The installed renderer splits a text value on ASCII spaces and reads it as a vector, so a
 * caption with a space draws nothing. It draws a tab as a blank of the same width, and reads
 * text byte by byte, so a no-break space or any other non-ASCII stand-in comes out as garbage.
 */
const captionText = (text: string) => text.replaceAll(' ', '\t')

// A literal, or the `{ user, value }` wrapper when a user property drives the field
const bound = (value: MakerValue, userProperty: string | undefined, known: ReadonlySet<string>) =>
  userProperty && known.has(userProperty) ? { user: userProperty, value } : value

function effectObject(instance: MakerEffectInstance, known: ReadonlySet<string>) {
  const definition = findMakerEffect(instance.effect)
  if (!definition) return null

  // One override block per material pass, in pass order. The editor writes every value of
  // the branch the combos select, not only the changed ones, and combos only once changed
  const passes = definition.passes.map((pass, passIndex) => {
    const combos: Record<string, number> = {}
    const constantshadervalues: Record<string, unknown> = {}
    for (const property of definition.properties) {
      if (!property.passes.includes(passIndex)) continue
      if (property.target === 'combo') {
        const value = instance.values[property.key]
        if (value !== undefined) combos[property.key] = Number(value)
      } else if (isMakerPropertyActive(instance, definition, property)) {
        constantshadervalues[property.key] = bound(
          makerEffectValue(instance, property),
          instance.bindings?.[property.key],
          known,
        )
      }
    }
    return {
      ...(Object.keys(combos).length > 0 && { combos }),
      ...(Object.keys(constantshadervalues).length > 0 && { constantshadervalues }),
      // Pass ids follow the effect's own
      id: instance.id + 1 + passIndex,
      ...(pass.textures && { textures: pass.textures }),
    }
  })

  return {
    file: `effects/${definition.id}/effect.json`,
    id: instance.id,
    name: '',
    passes,
    visible: bound(instance.visible, instance.bindings?.visible, known),
  }
}

function layerObject(
  layer: MakerLayer,
  known: ReadonlySet<string>,
): Record<string, unknown> | null {
  // The editor leaves out fields at their defaults; a hidden or bound `visible` is not one
  const visible = bound(layer.visible, layer.bindings?.visible, known)
  const base = {
    disablepropagation: false,
    id: layer.id,
    name: layer.name,
    origin: vector(layer.origin[0], layer.origin[1], 0),
    ...(visible !== true && { visible }),
  }

  if (layer.kind === 'image') {
    const effects = layer.effects.flatMap((instance) => effectObject(instance, known) ?? [])
    const scaled = layer.scale[0] !== 1 || layer.scale[1] !== 1
    return {
      ...base,
      ...(layer.bindings?.alpha && { alpha: bound(1, layer.bindings.alpha, known) }),
      ...(effects.length > 0 && { effects }),
      image: `models/${layer.texture}.json`,
      ...(scaled && { scale: vector(layer.scale[0], layer.scale[1], 1) }),
      size: vector(layer.size[0], layer.size[1]),
    }
  }

  if (layer.kind === 'text') {
    return {
      ...base,
      color: bound(unitColor(layer.color), layer.bindings?.color, known),
      // The editor's default is `systemfont_arial`, which only resolves on Windows; a font
      // from the assets directory draws in both
      font: layer.font,
      horizontalalign: 'center',
      limitrows: false,
      limituseellipsis: false,
      limitwidth: false,
      maxrows: 1,
      maxwidth: 500,
      // The editor writes a two-component string here ("32.00000 32.00000"); the installed
      // renderer aborts on anything but a number, and older editor projects use one too
      padding: 32,
      pointsize: layer.pointSize,
      spacing: vector(0, 0),
      text: captionText(layer.text),
      verticalalign: 'center',
    }
  }

  const preset = MAKER_PARTICLE_PRESETS.find((candidate) => candidate.id === layer.preset)
  if (!preset) return null
  return { ...base, particle: preset.particle, solid: true }
}

function propertyEntry(property: MakerUserProperty, index: number) {
  const base = { index, order: 100 + index, text: property.text, type: property.type }
  if (property.type === 'bool') return { ...base, value: property.value === '1' }
  if (property.type === 'color') return { ...base, value: property.value }
  return {
    ...base,
    fraction: true,
    max: property.max ?? 1,
    min: property.min ?? 0,
    precision: 2,
    step: property.step ?? 0.1,
    value: Number(property.value),
  }
}

/**
 * Everything a scene project consists of besides its textures: project.json, scene.json, a
 * model and material per image layer, the maker's own document, and the list of effect and
 * particle files to bring over from the Wallpaper Engine assets directory.
 */
export function buildProject(document: MakerDocument): MakerBuild {
  const known = new Set(document.properties.map((property) => property.name))
  const files: MakerFile[] = []
  const copies = new Map<string, MakerCopy>()

  for (const layer of document.layers) {
    if (layer.kind === 'image') {
      files.push({
        path: `models/${layer.texture}.json`,
        data: makerJson({ autosize: true, material: `materials/${layer.texture}.json` }),
      })
      files.push({
        path: `materials/${layer.texture}.json`,
        data: makerJson({
          passes: [
            {
              blending: 'translucent',
              combos: {},
              cullmode: 'nocull',
              depthtest: 'disabled',
              depthwrite: 'disabled',
              shader: 'genericimage4',
              textures: [layer.texture],
            },
          ],
        }),
      })
      for (const instance of layer.effects) {
        for (const file of findMakerEffect(instance.effect)?.files ?? []) copies.set(file.to, file)
      }
    }
    if (layer.kind === 'particle') {
      const preset = MAKER_PARTICLE_PRESETS.find((candidate) => candidate.id === layer.preset)
      for (const file of preset?.files ?? []) copies.set(file.to, file)
    }
  }

  const properties: Record<string, unknown> = {
    schemecolor: {
      order: 0,
      text: 'ui_browse_properties_scheme_color',
      type: 'color',
      value: '0 0 0',
    },
  }
  document.properties.forEach((property, index) => {
    properties[property.name] = propertyEntry(property, index)
  })

  files.push({
    path: 'project.json',
    data: makerJson({
      file: 'scene.json',
      general: { properties },
      // Not written by the editor until a wallpaper is shared; this app's library shows it
      preview: MAKER_PREVIEW_FILE,
      tags: ['Unspecified'],
      title: document.title,
      type: 'scene',
      version: 0,
    }),
  })

  files.push({
    path: 'scene.json',
    data: makerJson({
      camera: { center: vector(0, 0, 0), eye: vector(0, 0, 1), up: vector(0, 1, 0) },
      general: {
        ambientcolor: vector(0.3, 0.3, 0.3),
        bloom: false,
        bloomhdrfeather: 0.1,
        bloomhdriterations: 8,
        bloomhdrscatter: 1.619,
        bloomhdrstrength: 2,
        bloomhdrthreshold: 1,
        bloomstrength: 2,
        bloomthreshold: 0.65,
        bloomtint: vector(1, 1, 1),
        camerafade: true,
        cameraparallax: false,
        cameraparallaxamount: 0.5,
        cameraparallaxdelay: 0.1,
        cameraparallaxmouseinfluence: 0.5,
        camerapreview: true,
        camerashake: false,
        camerashakeamplitude: 0.5,
        camerashakeroughness: 1,
        camerashakespeed: 3,
        clearcolor: vector(0.7, 0.7, 0.7),
        clearenabled: true,
        farz: 10000,
        fov: 50,
        gravitydirection: vector(0, -1, 0),
        gravitystrength: 1,
        hdr: false,
        nearz: 0.01,
        orthogonalprojection: { height: document.height, width: document.width },
        perspectiveoverridefov: 90,
        skylightcolor: vector(0.3, 0.3, 0.3),
        winddirection: '0.70700 0.70700 0.00000',
        windenabled: false,
        windstrength: 1,
        zoom: 1,
      },
      objects: document.layers.flatMap((layer) => layerObject(layer, known) ?? []),
      version: 5,
    }),
  })

  files.push({ path: MAKER_DOCUMENT_FILE, data: `${JSON.stringify(document, null, 2)}\n` })

  return { files, copies: [...copies.values()] }
}

/** An image layer for a picture, centred on the canvas at its own size. */
export function imageLayer(
  document: Pick<MakerDocument, 'width' | 'height'>,
  id: number,
  texture: string,
  width: number,
  height: number,
): MakerLayer {
  return {
    kind: 'image',
    id,
    name: texture,
    visible: true,
    origin: [document.width / 2, document.height / 2],
    texture,
    size: [width, height],
    scale: [1, 1],
    effects: [],
  }
}

/** The document of a brand-new project: the picture as one image layer, the canvas its size. */
export function newDocument(
  title: string,
  width: number,
  height: number,
  texture = 'background',
): MakerDocument {
  const document: MakerDocument = {
    version: MAKER_DOCUMENT_VERSION,
    title,
    width,
    height,
    layers: [],
    properties: [],
  }
  document.layers.push(imageLayer(document, nextMakerId(document), texture, width, height))
  return document
}

// ── Files ──────────────────────────────────────────────────────────────────

/** Where projects go when no Wallpaper Engine install is found. */
export const fallbackProjectsDir = () =>
  path.join(
    process.env.XDG_DATA_HOME ?? path.join(os.homedir(), '.local/share'),
    'linux-wallpaper-engine/projects',
  )

/** The editor's own project folder next to an assets directory, so both apps list the result. */
export const installProjectsDir = (assetsDir: string) =>
  path.join(path.dirname(assetsDir), 'projects/myprojects')

/** Writes a build into a project folder and brings over the assets it references. */
export async function writeProject(
  projectDir: string,
  build: MakerBuild,
  assetsDir: string | null,
): Promise<void> {
  for (const file of build.files) {
    const target = path.join(projectDir, file.path)
    await fs.mkdir(path.dirname(target), { recursive: true })
    await fs.writeFile(target, file.data)
  }
  if (!assetsDir) return
  for (const copy of build.copies) {
    const target = path.join(projectDir, copy.to)
    await fs.mkdir(path.dirname(target), { recursive: true })
    await fs.copyFile(path.join(assetsDir, copy.from), target)
  }
}

const modified = (file: string) =>
  fs.stat(file).then(
    (stat) => stat.mtimeMs,
    () => null,
  )

/** A maker document decoded from disk, using the same schema as save requests. */
export async function readProject(id: string, dir: string): Promise<MakerProject> {
  Schema.decodeUnknownSync(MakerProjectId)(id)
  const document = Schema.decodeUnknownSync(MakerDocument)(
    JSON.parse(await fs.readFile(path.join(dir, MAKER_DOCUMENT_FILE), 'utf8')),
  )
  const thumbnail = path.join(dir, MAKER_PREVIEW_FILE)
  const [saved, previewed] = await Promise.all([
    modified(path.join(dir, MAKER_DOCUMENT_FILE)),
    modified(thumbnail),
  ])
  return {
    id,
    path: dir,
    document,
    ...(previewed !== null && { thumbnail }),
    updatedAt: Math.max(saved ?? 0, previewed ?? 0),
  }
}

/** Projects the maker wrote under a root: folders with its prefix that hold a readable document. */
export async function readProjects(root: string): Promise<MakerProject[]> {
  const entries = await fs.readdir(root, { withFileTypes: true }).catch(() => [])
  const projects: MakerProject[] = []
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith(MAKER_PROJECT_PREFIX)) continue
    const projectPath = path.join(root, entry.name)
    try {
      projects.push(await readProject(entry.name, projectPath))
    } catch {
      continue
    }
  }
  return projects.toSorted((a, b) => a.document.title.localeCompare(b.document.title))
}

// ── Preview render ─────────────────────────────────────────────────────────

export interface RenderOptions {
  projectDir: string
  assetsDir: string | null
  /** Size of the capture in pixels. */
  width: number
  height: number
  /** How long the scene plays before the capture; particles need a few seconds to show. */
  settleMs?: number
  timeoutMs?: number
}

// The renderer captures its fifth frame at the latest, whatever --screenshot-delay asks for
// beyond that, so the frame rate is what decides how much time passes before the capture
const CAPTURE_FRAME = 5

/** The largest size with the canvas's aspect ratio that fits the preview bounds. */
export function previewSize(width: number, height: number, longestSide = 960) {
  const scale = Math.min(1, longestSide / Math.max(width, height))
  return {
    width: Math.max(2, Math.round(width * scale)),
    height: Math.max(2, Math.round(height * scale)),
  }
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const HYPRLAND_PREVIEW_RULE = {
  on: 'hl.window_rule({ name = "lwe-maker-preview", enabled = true, match = { title = "^wallpaperengine$", class = "^$" }, workspace = "special:lwe-maker-preview silent", no_focus = true, no_initial_focus = true, render_unfocused = true, no_anim = true })',
  off: 'hl.window_rule({ name = "lwe-maker-preview", enabled = false })',
}
let previewsRendering = 0
let previewRuleChange: Promise<unknown> = Promise.resolve()

const setHyprlandPreviewRule = (state: keyof typeof HYPRLAND_PREVIEW_RULE) => {
  previewRuleChange = previewRuleChange
    .then(() => hostExecFileAsync('hyprctl', ['eval', HYPRLAND_PREVIEW_RULE[state]]))
    .catch(() => undefined)
  return previewRuleChange
}

/**
 * linux-wallpaperengine can only draw in a real window, so on Hyprland its preview windows are
 * sent to a hidden special workspace without focus while any preview renders. The window shares
 * its title with window-mode wallpapers, which is why the rule is only on for that time. Other
 * desktops still show the window briefly until the renderer gains an offscreen mode.
 */
async function keepPreviewsOffScreen(): Promise<() => Promise<void>> {
  if (!process.env.HYPRLAND_INSTANCE_SIGNATURE) return async () => undefined
  previewsRendering += 1
  if (previewsRendering === 1) await setHyprlandPreviewRule('on')
  else await previewRuleChange
  return async () => {
    previewsRendering -= 1
    if (previewsRendering === 0) await setHyprlandPreviewRule('off')
  }
}

/**
 * Renders a project off the desktop and returns one frame as PNG bytes. It runs the renderer in
 * its screenshot mode in a window of its own, never on a screen's background, and stops it as
 * soon as the capture is on disk (the renderer keeps running after writing it).
 */
export async function renderProject({
  projectDir,
  assetsDir,
  width,
  height,
  settleMs = 250,
  timeoutMs = 20_000,
}: RenderOptions): Promise<Buffer> {
  const fps = Math.min(60, Math.max(1, Math.round((CAPTURE_FRAME * 1000) / settleMs)))
  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'lwe-maker-'))
  const screenshot = path.join(scratch, 'frame.png')
  const args = [
    '--window',
    `0x0x${width}x${height}`,
    '--silent',
    '--no-audio-processing',
    '--no-fullscreen-pause',
    '--disable-mouse',
    ...(assetsDir ? ['--assets-dir', assetsDir] : []),
    '--screenshot',
    screenshot,
    '--screenshot-delay',
    String(CAPTURE_FRAME),
    '--fps',
    String(fps),
    projectDir,
  ]

  const showPreviewsAgain = await keepPreviewsOffScreen()
  const proc = hostSpawn('linux-wallpaperengine', args, { stdio: ['ignore', 'ignore', 'pipe'] })
  let stderr = ''
  let exited = false
  proc.stderr?.on('data', (chunk: Buffer) => {
    stderr = (stderr + chunk.toString()).slice(-4000)
  })
  const spawnError = new Promise<Error | null>((resolve) => {
    proc.once('error', (error) => {
      exited = true
      resolve(error)
    })
    proc.once('exit', () => {
      exited = true
      resolve(null)
    })
  })

  try {
    const deadline = Date.now() + timeoutMs
    let lastSize = -1
    while (Date.now() < deadline) {
      // The file appears before it is complete; two equal sizes in a row mean it is written
      const size = await fs.stat(screenshot).then(
        (stat) => stat.size,
        () => 0,
      )
      if (size > 0 && size === lastSize) return await fs.readFile(screenshot)
      lastSize = size
      if (exited) {
        const error = await spawnError
        const detail = error?.message ?? stderr.trim().split('\n').slice(-3).join('\n')
        throw new Error(`The renderer stopped before it drew a frame. ${detail}`.trim())
      }
      await wait(100)
    }
    throw new Error('The renderer did not draw a frame in time')
  } finally {
    if (!exited) {
      proc.kill('SIGTERM')
      const forced = setTimeout(() => proc.kill('SIGKILL'), 2000)
      await spawnError
      clearTimeout(forced)
    }
    await showPreviewsAgain()
    await fs.rm(scratch, { recursive: true, force: true })
  }
}

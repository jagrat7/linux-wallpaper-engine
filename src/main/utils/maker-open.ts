import { existsSync } from 'node:fs'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import {
  MAKER_DOCUMENT_FILE,
  MAKER_SOURCE_FILE,
  MAKER_MEDIA_EXTENSIONS,
  type MakerDocument,
  type MakerMedia,
} from '@wallpaperx/contracts/maker'
import { parseLoose, readOpened } from './maker-import'
import { isJson, type Json, type MakerOriginal } from './maker-source'
import { openPackage } from './pkg'

// Copies a wallpaper made elsewhere into a project of its own. The original is only read.

const readJson = (data: Buffer | null, file: string): Json => {
  let value: unknown
  try {
    value = data && parseLoose(data.toString('utf8'))
  } catch {
    throw new Error(`The wallpaper’s ${file} can’t be read`)
  }
  if (!isJson(value)) throw new Error(`The wallpaper has no ${file}`)
  return value
}

/** A path from a wallpaper, inside the folder it is copied to. Throws when it points out of it. */
function inside(dir: string, name: string) {
  const target = path.resolve(dir, name.replaceAll('\\', '/'))
  if (!target.startsWith(dir + path.sep)) {
    throw new Error(`The wallpaper has a file outside its folder: ${name}`)
  }
  return target
}

// Steam names an item's folder by its id, which not every project.json has
function workshopItem(from: string, project: Json) {
  const id = path.basename(from)
  if (/^\d+$/.test(id) && from.includes(`${path.sep}workshop${path.sep}content${path.sep}`))
    return id
  return typeof project.workshopid === 'string' ? project.workshopid : undefined
}

const AUTHOR_TIMEOUT_MS = 4000

/** Who published a Workshop item, by their name on Steam; undefined when Steam can't be asked. */
async function workshopAuthor(id: string): Promise<string | undefined> {
  const signal = AbortSignal.timeout(AUTHOR_TIMEOUT_MS)
  try {
    const details = await fetch(
      'https://api.steampowered.com/ISteamRemoteStorage/GetPublishedFileDetails/v1/',
      {
        method: 'POST',
        body: new URLSearchParams({ itemcount: '1', 'publishedfileids[0]': id }),
        signal,
      },
    )
    const creator = /"creator":"(\d+)"/.exec(await details.text())?.[1]
    if (!creator) return undefined
    const profile = await fetch(`https://steamcommunity.com/profiles/${creator}?xml=1`, { signal })
    const name = /<steamID><!\[CDATA\[([^\]]*)\]\]>/.exec(await profile.text())?.[1].trim()
    return name || undefined
  } catch {
    return undefined
  }
}

/**
 * Copies the wallpaper in `from`, the editor's folder or a Workshop item with its files in a
 * package, to the empty folder `dir`, and reads its scene into a document.
 */
export async function openWallpaper(
  from: string,
  dir: string,
  preset?: Json,
): Promise<{ document: MakerDocument; original: MakerOriginal }> {
  const project = readJson(
    await fs.readFile(path.join(from, 'project.json')).catch(() => null),
    'project.json',
  )
  if (preset) applyPreset(project, preset)
  if (project.type === undefined && project.file === undefined && project.dependency) {
    return openPreset(project, from, dir)
  }
  const type = typeof project.type === 'string' ? project.type.toLowerCase() : 'scene'
  if (type !== 'scene' && type !== 'video' && type !== 'web') {
    throw new Error('Only scene, video and web wallpapers can be opened here')
  }
  const sceneFile = typeof project.file === 'string' ? project.file : 'scene.json'
  const media: MakerMedia | undefined =
    type === 'scene' ? undefined : { kind: type, file: sceneFile }
  const ownFiles = [MAKER_DOCUMENT_FILE, MAKER_SOURCE_FILE, 'project.json']
  const packageFile = media ? null : sceneFile.replace(/\.json$/i, '.pkg')
  if (packageFile) ownFiles.push(packageFile)

  const workshopId = workshopItem(from, project)
  const asked = workshopId && !project.author ? workshopAuthor(workshopId) : undefined

  await fs.cp(from, dir, {
    recursive: true,
    filter: async (file) => {
      if (ownFiles.includes(path.relative(from, file))) return false
      const stat = await fs.lstat(file)
      if (!stat.isFile() && !stat.isDirectory()) {
        throw new Error('Only regular files and folders can be copied into a project')
      }
      return true
    },
  })
  const packed = packageFile && path.join(from, packageFile)
  if (
    packed &&
    (await fs.access(packed).then(
      () => true,
      () => false,
    ))
  ) {
    const { names, read } = await openPackage(packed)
    for (const name of names) {
      const target = inside(dir, name)
      const data = await read(name)
      if (!data) throw new Error('That scene package is cut short')
      await fs.mkdir(path.dirname(target), { recursive: true })
      await fs.writeFile(target, data)
    }
  }

  const read = (name: string) => fs.readFile(inside(dir, name)).catch(() => null)
  if (media) await fs.access(inside(dir, media.file))
  const scene = media ? {} : readJson(await read(sceneFile), sceneFile)
  // Create keeps every project's scene under the one name
  if (!media && sceneFile !== 'scene.json') await fs.rm(inside(dir, sceneFile), { force: true })
  const author = await asked
  const document = await readOpened({
    scene,
    media,
    project: {
      ...project,
      ...(workshopId && { workshopid: workshopId }),
      ...(author && { author }),
    },
    read,
  })
  const original = { scene, project: { ...project, file: media?.file ?? 'scene.json' }, document }
  await fs.writeFile(path.join(dir, MAKER_SOURCE_FILE), `${JSON.stringify(original)}\n`)
  return { document, original }
}

/** Opens the wallpaper a preset has settings for, with those settings. */
function openPreset(project: Json, from: string, dir: string) {
  const { dependency, preset } = project
  const id = typeof dependency === 'number' ? String(dependency) : dependency
  const target = typeof id === 'string' && /^\d+$/.test(id) && path.join(path.dirname(from), id)
  if (!target || target === from || !existsSync(path.join(target, 'project.json'))) {
    throw new Error('This is a preset of another wallpaper, which isn’t installed')
  }
  return openWallpaper(target, dir, isJson(preset) ? preset : {})
}

/** Gives a wallpaper's settings the values a preset has for them. */
function applyPreset(project: Json, preset: Json) {
  if (project.dependency && project.file === undefined) {
    throw new Error('This preset is of another preset, which can’t be opened')
  }
  const properties = isJson(project.general) ? project.general.properties : undefined
  if (!isJson(properties)) return
  for (const [name, value] of Object.entries(preset)) {
    const property = properties[name]
    if (value !== null && isJson(property)) properties[name] = { ...property, value }
  }
}

// A page is copied with everything in its folder, so one saved among other files brings those too
const MAX_WEB_FILES = 2000
const MAX_WEB_BYTES = 2 * 1024 ** 3

async function checkWebFolder(folder: string) {
  let files = 0
  let bytes = 0
  const folders = [folder]
  for (let next = folders.pop(); next !== undefined; next = folders.pop()) {
    for (const entry of await fs.readdir(next, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue
      const file = path.join(next, entry.name)
      if (entry.isDirectory()) folders.push(file)
      else bytes += (await fs.lstat(file)).size
      if (++files > MAX_WEB_FILES || bytes > MAX_WEB_BYTES) {
        throw new Error(
          'That page’s folder has too much in it. Put the page in a folder of its own',
        )
      }
    }
  }
}

/** Copies a video, or a web page with its folder, into a project folder. Throws an error to show. */
export async function copyMedia(from: string, dir: string): Promise<MakerMedia> {
  const stat = await fs.stat(from).catch(() => null)
  if (!stat) throw new Error('That file is gone')
  const page = stat.isDirectory() ? path.join(from, 'index.html') : from
  const extension = path.extname(page).toLowerCase()
  const file = path.basename(page)
  if (MAKER_MEDIA_EXTENSIONS.video.some((allowed) => allowed === extension)) {
    // Never over a video already there, which undoing goes back to
    let name = file
    for (let attempt = 2; ; attempt++) {
      try {
        await fs.copyFile(
          page,
          path.join(dir, name),
          fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE,
        )
        return { kind: 'video', file: name }
      } catch (error) {
        if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error
        name = `${path.basename(file, path.extname(file))}-${attempt}${path.extname(file)}`
      }
    }
  }
  if (!MAKER_MEDIA_EXTENSIONS.web.some((allowed) => allowed === extension)) {
    throw new Error('Pick a video or an HTML file')
  }
  await fs.access(page).catch(() => {
    throw new Error('That folder has no index.html')
  })
  const folder = path.dirname(page)
  await checkWebFolder(folder)
  const ownFiles = [MAKER_DOCUMENT_FILE, MAKER_SOURCE_FILE, 'project.json']
  await fs.cp(folder, dir, {
    recursive: true,
    filter: async (source) => {
      const relative = path.relative(folder, source)
      if (relative.startsWith('.') || ownFiles.includes(relative)) return false
      const found = await fs.lstat(source)
      return path.basename(source).startsWith('.') && relative !== ''
        ? false
        : found.isFile() || found.isDirectory()
    },
  })
  return { kind: 'web', file }
}

import { existsSync } from 'node:fs'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import {
  MAKER_DOCUMENT_FILE,
  MAKER_SOURCE_FILE,
  type MakerDocument,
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
  if (type !== 'scene') throw new Error('Only scene wallpapers can be opened here')
  const sceneFile = typeof project.file === 'string' ? project.file : 'scene.json'
  const packageFile = sceneFile.replace(/\.json$/i, '.pkg')
  const ownFiles = [MAKER_DOCUMENT_FILE, MAKER_SOURCE_FILE, 'project.json', packageFile]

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
  const packed = path.join(from, packageFile)
  if (
    await fs.access(packed).then(
      () => true,
      () => false,
    )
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
  const scene = readJson(await read(sceneFile), sceneFile)
  // Create keeps every project's scene under the one name
  if (sceneFile !== 'scene.json') await fs.rm(inside(dir, sceneFile), { force: true })
  const author = await asked
  const document = await readOpened({
    scene,
    project: {
      ...project,
      ...(workshopId && { workshopid: workshopId }),
      ...(author && { author }),
    },
    read,
  })
  const original = { scene, project: { ...project, file: 'scene.json' }, document }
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

import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import type { Wallpaper } from '@wallpaperx/contracts/wallpaper'
import { wallpaperKey } from '@wallpaperx/contracts/utils/wallpaper-key'
import { hostExecFileAsync } from '../../utils/host'

// ── The library ────────────────────────────────────────────────────────────

/** `wallpapers` sorted by title, ignoring case. */
export const sortByTitle = (wallpapers: Wallpaper[]): Wallpaper[] =>
  wallpapers.toSorted((a, b) => a.title.toLowerCase().localeCompare(b.title.toLowerCase()))

/** A wallpaper from `wallpapers`, preferring one whose id is not in `activeIds`. */
export const pickRandomWallpaper = (
  wallpapers: Wallpaper[],
  activeIds: ReadonlySet<string>,
): Wallpaper => {
  const unused = wallpapers.filter(
    (wallpaper) => !activeIds.has(wallpaperKey(wallpaper.provider, wallpaper.id)),
  )
  const pool = unused.length > 0 ? unused : wallpapers
  return pool[Math.floor(Math.random() * pool.length)]
}

/** Whether `folder` is there on disk. */
export const folderExists = (folder: string): Promise<boolean> =>
  fs.access(folder).then(
    () => true,
    () => false,
  )

const PREVIEW_CANDIDATES = ['preview.jpg', 'preview.png', 'preview.gif']

/** Title and preview image of one wallpaper folder, read from its project.json without a library scan. */
export async function readProjectSummary(
  wallpaperPath: string,
): Promise<{ title?: string; thumbnail: string }> {
  try {
    const projectPath = path.join(wallpaperPath, 'project.json')
    const projectData = await fs.readFile(projectPath, 'utf-8')
    const project = JSON.parse(projectData)
    return {
      title: project.title,
      thumbnail: project.preview ? path.join(wallpaperPath, project.preview) : '',
    }
  } catch {
    // Fallback: try common preview filenames
    for (const candidate of PREVIEW_CANDIDATES) {
      const candidatePath = path.join(wallpaperPath, candidate)
      try {
        await fs.access(candidatePath)
        return { thumbnail: candidatePath }
      } catch {
        /* continue */
      }
    }
  }
  return { thumbnail: '' }
}

// ── File readers any provider can use ──────────────────────────────────────

type ImageType = 'jpeg' | 'png' | 'bmp'

const IMAGE_HEADERS_IDENTIFIERS = {
  jpeg: 0xffd8,
  png: 0x89504e47,
  bmp: 0x424d,
}
const MAX_BYTES = 8192

/** `p` with a leading `~` replaced by the home folder. */
export function expandPath(p: string): string {
  if (p.startsWith('~')) {
    return path.join(process.env.HOME ?? '', p.slice(1))
  }
  return p
}

/** Size on disk of a file or folder in bytes, or 0 when it cannot be read. */
export async function diskUsage(target: string): Promise<number> {
  try {
    const { stdout } = await hostExecFileAsync('du', ['-sb', target])
    return parseInt(stdout.split('\t')[0], 10) || 0
  } catch {
    return 0
  }
}

/** Width and height read from an image's header bytes; 0x0 when it is not a JPEG, PNG or BMP. */
export async function parseImageHeader(imagePath: string) {
  try {
    const file = await fs.open(imagePath, 'r')
    const buffer = Buffer.alloc(8192) // 8kb
    const { bytesRead } = await file.read(buffer, 0, MAX_BYTES, 0)
    await file.close()

    const res = { height: 0, width: 0 }

    if (matchHeader(buffer, 'png')) {
      // https://en.wikipedia.org/wiki/PNG#Examples
      const widthOffset = 16
      const heightOffset = widthOffset + 4
      res.width = buffer.readUInt32BE(widthOffset)
      res.height = buffer.readUInt32BE(heightOffset)
    } else if (matchHeader(buffer, 'bmp')) {
      // BMP uses little endian
      const widthOffset = 18
      const heightOffset = widthOffset + 4
      res.width = buffer.readUInt32LE(widthOffset)
      res.height = buffer.readUInt32LE(heightOffset)
    } else if (matchHeader(buffer, 'jpeg')) {
      // https://stackoverflow.com/questions/14414884
      let offset = 2
      while (offset < bytesRead - 8) {
        if (buffer[offset] !== 0xff) {
          offset++
          continue
        }
        const marker = buffer[offset + 1]

        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
          const heightOffset = offset + 5
          const widthOffset = heightOffset + 2
          res.height = buffer.readUInt16BE(heightOffset)
          res.width = buffer.readUInt16BE(widthOffset)
          break
        }
        offset += 2 + buffer.readUInt16BE(offset + 2) // 2 + length segment, +2 so we skip the marker
      }
    }

    return res
  } catch {
    return { height: 0, width: 0 }
  }
}

function matchHeader(buffer: Buffer, imageType: ImageType) {
  const header = imageType === 'png' ? buffer.readUInt32BE(0) : buffer.readUInt16BE(0)
  return header === IMAGE_HEADERS_IDENTIFIERS[imageType]
}

/** Resolution of a wallpaper folder's video or main image; 0x0 when none is found. */
export async function detectResolution(
  wallpaperPath: string,
): Promise<{ width: number; height: number }> {
  try {
    const files = await fs.readdir(wallpaperPath)

    // Look for video files first
    const videoFile = files.find((f) => {
      const file = f.toLowerCase()
      return (
        file.endsWith('.mp4') ||
        file.endsWith('.webm') ||
        file.endsWith('.avi') ||
        file.endsWith('.mkv')
      )
    })

    if (videoFile) {
      const videoPath = path.join(wallpaperPath, videoFile)
      const { stdout } = await hostExecFileAsync('ffprobe', [
        '-v',
        'error',
        '-select_streams',
        'v:0',
        '-show_entries',
        'stream=width,height',
        '-of',
        'csv=p=0',
        videoPath,
      ])
      const [w, h] = stdout.trim().split(',')
      if (w && h) {
        return { width: parseInt(w, 10), height: parseInt(h, 10) }
      }
    } else {
      // Look for image files (excluding preview thumbnails)
      const imageFile = files.find((f) => {
        const file = f.toLowerCase()
        return (
          (file.endsWith('.png') ||
            file.endsWith('.jpg') ||
            file.endsWith('.jpeg') ||
            file.endsWith('.bmp')) &&
          !file.includes('preview')
        )
      })

      if (imageFile) {
        const imagePath = path.join(wallpaperPath, imageFile)
        const { stdout } = await hostExecFileAsync('file', [imagePath])
        const match = stdout.match(/(\d+)\s*x\s*(\d+)/)
        if (match) {
          return { width: parseInt(match[1], 10), height: parseInt(match[2], 10) }
        }
        return parseImageHeader(imagePath)
      }
    }
  } catch {
    // Keep 0x0 if detection fails
  }

  return { width: 0, height: 0 }
}

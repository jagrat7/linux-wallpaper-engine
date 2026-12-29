import * as fs from 'node:fs/promises'
import { existsSync } from 'node:fs'
import * as path from 'node:path'
import { Duplex, type Writable } from 'node:stream'
import {
  MAKER_FRAME_HEADER_BYTES,
  MAKER_VIDEO_FORMATS,
  type MakerVideoFormat,
  type MakerVideoInput,
  type MakerVideoProgress,
} from '@wallpaperx/contracts/maker'
import { ENGINE } from '@wallpaperx/contracts/engine'
import { hostExecFileAsync, hostSpawn, resolveHostCommand } from './host'
import { previewArgs, stopRenderer, watchRenderer } from './maker-project'

/**
 * Rendering a Create project to a video, as Wallpaper Engine's Render Video does: without sound,
 * and with the user's own ffmpeg writing the file. The renderer draws off screen on a clock that
 * moves by exactly one frame a frame (`LWE_FIXEDSTEP`), so a slow machine takes longer and drops
 * nothing.
 */

// ── ffmpeg ─────────────────────────────────────────────────────────────────

// The encoders that write each format, best first, as not every distribution builds in all of them
const ENCODERS: Record<MakerVideoFormat, readonly string[]> = {
  mp4_h264: ['libx264', 'libopenh264'],
  mp4_h265: ['libx265'],
  webm_vp9: ['libvpx-vp9'],
  webm_vp8: ['libvpx'],
  gif: ['gif'],
  avi: ['huffyuv'],
  png: ['png'],
}

/** The video encoders that `ffmpeg -encoders` lists. */
export const readEncoders = (output: string): string[] =>
  [...output.matchAll(/^ V[A-Z.]{5} (\S+)/gm)]
    .map(([, name]) => name)
    .filter((name) => name !== '=')

// What ffmpeg could encode, until its file changes
const known = new Map<string, string[]>()

/** The encoders of the ffmpeg on PATH, or null without one that starts. */
export async function ffmpegEncoders(): Promise<string[] | null> {
  const file = await resolveHostCommand('ffmpeg')
  const stat = file && (await fs.stat(file).catch(() => null))
  if (!stat) return null
  const key = `${file}:${stat.ino}:${stat.mtimeMs}`
  const found = known.get(key)
  if (found) return found
  const encoders = await hostExecFileAsync('ffmpeg', ['-hide_banner', '-encoders']).then(
    ({ stdout }) => readEncoders(stdout),
    () => null,
  )
  if (encoders) known.set(key, encoders)
  return encoders
}

/** The formats `encoders` can write. */
export const videoFormats = (encoders: readonly string[]): MakerVideoFormat[] =>
  MAKER_VIDEO_FORMATS.flatMap(({ id }) =>
    ENCODERS[id].some((name) => encoders.includes(name)) ? id : [],
  )

const BT709 = 'scale=out_color_matrix=bt709:out_range=tv'
const BT709_TAGS = ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709']

/** ffmpeg's arguments to write the RGBA frames on its stdin to `file`. */
export function ffmpegArgs(
  { format, width, height, fps, bitrate }: Omit<MakerVideoInput, 'id'>,
  encoders: readonly string[],
  file: string,
): string[] {
  const encoder = ENCODERS[format].find((name) => encoders.includes(name))
  if (!encoder) throw new Error('The installed FFmpeg cannot write this format.')
  const output: Record<MakerVideoFormat, string[]> = {
    mp4_h264: ['-pix_fmt', 'yuv420p', '-movflags', '+faststart'],
    // hvc1 is the tag Apple's players know
    mp4_h265: ['-pix_fmt', 'yuv420p', '-tag:v', 'hvc1', '-movflags', '+faststart'],
    webm_vp9: ['-pix_fmt', 'yuv420p', '-row-mt', '1'],
    webm_vp8: ['-pix_fmt', 'yuv420p'],
    // A palette for each frame, as one for them all would hold every frame in memory. GIF counts
    // in hundredths of a second, and players slow a frame shorter than two of them down
    gif: [
      '-vf',
      `fps=${Math.min(fps, 50)},split[a][b];[a]palettegen=stats_mode=single[p];[b][p]paletteuse=new=1`,
      '-loop',
      '0',
    ],
    avi: ['-pix_fmt', 'rgb24'],
    png: ['-pix_fmt', 'rgb24'],
  }
  const compressed = MAKER_VIDEO_FORMATS.some(({ id, bitrate: takes }) => id === format && takes)
  // The scene's alpha means nothing on a desktop, so `rgb0` leaves it out
  const input = `-f rawvideo -pix_fmt rgb0 -video_size ${width}x${height} -framerate ${fps} -i pipe:0`
  return [
    ...`-hide_banner -loglevel error -y ${input} -an -c:v ${encoder}`.split(' '),
    ...(compressed ? ['-b:v', String(bitrate), '-vf', BT709, ...BT709_TAGS] : []),
    ...output[format],
    file,
  ]
}

// ── Frames ─────────────────────────────────────────────────────────────────

/** Splits the renderer's `--frame-stream` into its pixels; each buffer is good until the next. */
export async function* readFrames(
  chunks: AsyncIterable<Buffer>,
  pixelBytes: number,
): AsyncGenerator<Buffer> {
  const frame = Buffer.allocUnsafeSlow(MAKER_FRAME_HEADER_BYTES + pixelBytes)
  let filled = 0
  for await (const chunk of chunks) {
    let offset = 0
    while (offset < chunk.length) {
      const taken = chunk.copy(frame, filled, offset)
      filled += taken
      offset += taken
      if (filled < frame.length) continue
      filled = 0
      yield frame.subarray(MAKER_FRAME_HEADER_BYTES)
    }
  }
}

/** Mixes `share` (0 to 1) of `top` into `base`, in place. */
export function mixFrame(base: Uint8Array, top: Uint8Array, share: number) {
  const weight = Math.round(share * 256)
  for (let i = 0; i < base.length; i++) base[i] += ((top[i] - base[i]) * weight + 128) >> 8
}

// ffmpeg's end of the pipe takes the frame before the next one overwrites it
const send = (stream: Writable, frame: Uint8Array) =>
  new Promise<void>((resolve, reject) => {
    stream.write(frame, (error) => (error ? reject(error) : resolve()))
  })

// ── The video ──────────────────────────────────────────────────────────────

/** `name` in `folder`, numbered when something is there already, so nothing is overwritten. */
async function freePath(folder: string, name: string, extension: string) {
  for (let count = 1; ; count++) {
    const file = path.join(folder, `${name}${count > 1 ? ` ${count}` : ''}${extension}`)
    // `lstat`, as a link to nothing is still something
    const taken = await fs.lstat(file).then(
      () => true,
      () => false,
    )
    if (!taken) return file
  }
}

/** A title as a file name: no path separators, no leading dot, not too long. */
export const videoFileName = (title: string): string =>
  title
    // oxlint-disable-next-line no-control-regex
    .replace(/[/\\:*?"<>|\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[. ]+|[. ]+$/g, '')
    .slice(0, 60)
    .trim() || 'wallpaper'

const WORK = '.wallpaperx-video-'

const OURS = /^\.wallpaperx-video-(\d+)-[A-Za-z0-9]{6}$/
const CONTENTS = /^(video\.\w+|frames|start\.raw)$/

/**
 * Removes what an app that was killed while rendering left in `folder`, which can be gigabytes: only
 * folders named and filled as `renderVideo` does. A folder that cannot be listed is left as it is.
 */
async function removeLeftovers(folder: string) {
  for (const name of await fs.readdir(folder).catch((): string[] => [])) {
    const pid = OURS.exec(name)?.[1]
    if (!pid || existsSync(`/proc/${pid}`)) continue
    const left = path.join(folder, name)
    // Fails on a file, which is not ours
    const contents = await fs.readdir(left).catch(() => null)
    if (contents?.every((entry) => CONTENTS.test(entry))) {
      await fs.rm(left, { recursive: true, force: true }).catch(() => undefined)
    }
  }
}

/**
 * Renders the project in `projectDir` to a new file in `folder`, and reports its path last. Aborting
 * stops both programs and leaves nothing behind.
 *
 * To loop, the scene plays `blend` seconds longer: the video starts that far in, and its end
 * fades into the frames before its start.
 */
export async function renderVideo({
  projectDir,
  assetsDir,
  title,
  folder,
  encoders,
  video,
  signal,
  onProgress,
}: {
  projectDir: string
  assetsDir: string
  title: string
  folder: string
  encoders: readonly string[]
  video: Omit<MakerVideoInput, 'id' | 'folder'>
  signal: AbortSignal
  onProgress: (progress: MakerVideoProgress) => void
}): Promise<void> {
  // Most video formats store colour for each 2x2 pixels, so a side cannot be odd
  const width = video.width + (video.width % 2)
  const height = video.height + (video.height % 2)
  const length = Math.max(1, Math.round(video.duration * video.fps))
  const blend = Math.min(length, Math.round(video.blend * video.fps))
  const frames = length + blend
  const pixelBytes = width * height * 4
  const { extension } = MAKER_VIDEO_FORMATS.find(({ id }) => id === video.format)!
  const name = videoFileName(title)

  await fs.mkdir(folder, { recursive: true })
  // Built beside the result, so a video that did not finish never looks like one that did
  await removeLeftovers(folder)
  const work = await fs.mkdtemp(path.join(folder, `${WORK}${process.pid}-`))
  try {
    const built = path.join(work, extension ? `video.${extension}` : 'frames')
    if (!extension) await fs.mkdir(built)
    const args = ffmpegArgs(
      { ...video, width, height },
      encoders,
      // A pattern, so the folder goes in `cwd`, where a % in its name means nothing
      extension ? built : '%06d.png',
    )
    signal.throwIfAborted()

    const encoder = hostSpawn('ffmpeg', args, {
      stdio: ['pipe', 'ignore', 'pipe'],
      cwd: extension ? work : built,
    })
    const encoding = watchRenderer(encoder)
    // After its exit, once everything it said has arrived
    const encoded = new Promise<number | null>((resolve) => encoder.once('close', resolve))
    const renderer = hostSpawn(
      ENGINE.command,
      [
        '--headless',
        // Each frame is drawn as soon as the last one is taken; LWE_FIXEDSTEP keeps the time
        ...previewArgs({ assetsDir, width, height, fps: 1000 }),
        // Nothing the computer happens to play belongs in the video
        '--no-audio-processing',
        '--frame-stream',
        '/dev/fd/3',
        projectDir,
      ],
      {
        stdio: ['ignore', 'pipe', 'pipe', 'pipe'],
        env: { ...process.env, LWE_FIXEDSTEP: String(1 / video.fps) },
      },
    )
    const drawing = watchRenderer(renderer)
    // It says so when it takes the fixed clock. One that does not would play in real time
    let fixedClock = false
    renderer.stdout?.on('data', (chunk: Buffer) => {
      fixedClock ||= chunk.includes('Advancing the clock by')
    })
    const stop = () => {
      void stopRenderer(renderer, drawing.exited)
      encoder.kill('SIGKILL')
    }
    signal.addEventListener('abort', stop)

    let failure: unknown
    let drawn = 0
    let start: fs.FileHandle | undefined
    try {
      const { stdin } = encoder
      const source = renderer.stdio[3]
      if (!stdin || !(source instanceof Duplex)) throw new Error('The renderer has no frame stream')
      // The write that hits a closed pipe reports it; unhandled, this event would end the app
      stdin.on('error', () => undefined)
      // The frames before the start wait on disk, as a second of 4K is two gigabytes
      if (blend > 0) start = await fs.open(path.join(work, 'start.raw'), 'wx+')
      const early = Buffer.allocUnsafe(start ? pixelBytes : 0)
      let percent = -1
      for await (const frame of readFrames(source, pixelBytes)) {
        if (drawn < blend) {
          await start?.write(frame, 0, pixelBytes, drawn * pixelBytes)
        } else {
          const into = drawn - length
          if (into >= 0 && start) {
            await start.read(early, 0, pixelBytes, into * pixelBytes)
            mixFrame(frame, early, (into + 1) / (blend + 1))
          }
          await send(stdin, frame)
        }
        drawn += 1
        const reached = Math.floor((drawn / frames) * 100)
        if (reached !== percent) onProgress({ frame: drawn, frames })
        percent = reached
        if (drawn === frames) break
      }
      if (drawn === frames) {
        stdin.end()
        await encoded
      }
    } catch (error) {
      failure = error
    } finally {
      signal.removeEventListener('abort', stop)
      await start?.close()
      await stopRenderer(renderer, drawing.exited)
      if (drawn < frames || failure) encoder.kill('SIGKILL')
      await encoded
    }
    signal.throwIfAborted()
    // ffmpeg closing its end is what stops the frames, so what it said comes first
    const said = encoding.detail((await encoding.exited).error)
    if ((await encoded) !== 0 && (said || drawn === frames)) {
      throw new Error(`FFmpeg could not write the video. ${said}`.trim())
    }
    if (drawn < frames) {
      const { error } = await drawing.exited
      throw new Error(`The renderer stopped before the end. ${drawing.detail(error)}`.trim())
    }
    if (failure) throw failure
    if (!fixedClock) {
      throw new Error('This Lovely cannot draw at an exact frame rate. Update it in Settings.')
    }

    const file = await freePath(folder, name, extension ? `.${extension}` : ' frames')
    signal.throwIfAborted()
    await fs.rename(built, file)
    onProgress({ frame: frames, frames, path: file })
  } finally {
    await fs.rm(work, { recursive: true, force: true })
  }
}

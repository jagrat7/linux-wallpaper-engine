import * as fs from 'node:fs'
import * as path from 'node:path'
import fc from 'fast-check'
import { afterAll, beforeEach, describe, expect, it } from 'vite-plus/test'
import {
  MAKER_VIDEO_FORMATS,
  type MakerVideoFormat,
  type MakerVideoProgress,
} from '@wallpaperx/contracts/maker'
import { params } from '#test/helpers/arbitraries'
import { createTestEnv } from '#test/helpers/test-env'
import { encoderList, writeFakeFfmpeg, writeFakeFrames } from '#test/helpers/video'
import {
  ffmpegArgs,
  ffmpegEncoders,
  mixFrame,
  readEncoders,
  readFrames,
  renderVideo,
  videoFileName,
  videoFormats,
} from './maker-video'

const env = createTestEnv()
const folder = path.join(env.root, 'Videos')
afterAll(() => env.dispose())
beforeEach(() => {
  fs.rmSync(folder, { recursive: true, force: true })
  writeFakeFfmpeg(env)
  writeFakeFrames(env)
})

const VIDEO = {
  format: 'mp4_h264',
  width: 16,
  height: 16,
  fps: 10,
  duration: 1,
  blend: 0,
  bitrate: 8_000_000,
} as const
const FRAME_BYTES = 16 * 16 * 4

// Renders with the fakes, and answers the file, its progress, and each frame's first byte
const render = async (
  video: Partial<Parameters<typeof renderVideo>[0]['video']> = {},
  signal = new AbortController().signal,
  onProgress: (progress: MakerVideoProgress) => void = () => undefined,
) => {
  const progress: MakerVideoProgress[] = []
  await renderVideo({
    projectDir: '/nowhere',
    assetsDir: '/nowhere',
    title: 'Dusk',
    folder,
    encoders: ['libx264', 'gif', 'png'],
    video: { ...VIDEO, ...video },
    signal,
    onProgress: (state) => {
      progress.push(state)
      onProgress(state)
    },
  })
  const file = progress.at(-1)?.path ?? ''
  const data = fs.readFileSync(file)
  const values = Array.from({ length: data.length / FRAME_BYTES }, (_, i) => data[i * FRAME_BYTES])
  return { file, progress, values }
}

describe('renderVideo', () => {
  it('writes every frame once, in order, and reports how far it is', async () => {
    const { file, progress, values } = await render()
    expect(file).toBe(path.join(folder, 'Dusk.mp4'))
    expect(values).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
    expect(progress[0]).toEqual({ frame: 1, frames: 10 })
    expect(progress.at(-1)).toEqual({ frame: 10, frames: 10, path: file })
  })

  it('fades the end into the frames before the start, so the last leads into the first', async () => {
    const { values } = await render({ blend: 0.4 })
    expect(values).toHaveLength(10)
    expect(values.slice(0, 6)).toEqual([4, 5, 6, 7, 8, 9])
    // Frames 10 to 13 give way to frames 0 to 3, and the video starts again at frame 4
    expect(values.slice(6)).toEqual([8, 7, 6, 5])
  })

  it('never writes over a video that is there', async () => {
    const first = await render()
    const second = await render({ duration: 0.2 })
    expect(second.file).toBe(path.join(folder, 'Dusk 2.mp4'))
    fs.symlinkSync('/nowhere', path.join(folder, 'Dusk 3.mp4'))
    expect((await render()).file).toBe(path.join(folder, 'Dusk 4.mp4'))
    expect(fs.statSync(first.file).size).toBe(10 * FRAME_BYTES)
  })

  it('writes a picture for each frame into a folder, whatever its path', async () => {
    const percent = path.join(folder, '100% done')
    const progress: MakerVideoProgress[] = []
    await renderVideo({
      projectDir: '/nowhere',
      assetsDir: '/nowhere',
      title: 'Dusk',
      folder: percent,
      encoders: ['png'],
      video: { ...VIDEO, format: 'png' },
      signal: new AbortController().signal,
      onProgress: (state) => progress.push(state),
    })
    expect(progress.at(-1)?.path).toBe(path.join(percent, 'Dusk frames'))
    // ffmpeg numbers them itself; the fake one writes them all under the pattern's name
    expect(fs.readdirSync(path.join(percent, 'Dusk frames'))).toEqual(['%06d.png'])
  })

  it('clears what a killed app left, and nothing of one still running', async () => {
    const gone = 2 ** 30
    const dead = `.wallpaperx-video-${gone}-aB3xYz`
    const kept = [
      `.wallpaperx-video-${process.pid}-aB3xYz`,
      // Named alike, or with something else inside: someone else's
      `.wallpaperx-video-${gone}-backup1`,
      `.wallpaperx-video-${gone}-mine00`,
    ]
    for (const name of [dead, ...kept]) fs.mkdirSync(path.join(folder, name), { recursive: true })
    fs.writeFileSync(path.join(folder, dead, 'start.raw'), 'x')
    fs.writeFileSync(path.join(folder, kept[2], 'notes.txt'), 'x')
    await render()
    expect(fs.readdirSync(folder).toSorted()).toEqual([...kept, 'Dusk.mp4'].toSorted())
  })

  it('leaves nothing behind when it is cancelled', async () => {
    const abort = new AbortController()
    const rendering = render({ duration: 600 }, abort.signal, () => abort.abort())
    await expect(rendering).rejects.toThrow('abort')
    expect(fs.readdirSync(folder)).toEqual([])
  })

  it('says why, and leaves nothing behind, when a program fails', async () => {
    writeFakeFrames(env, { frames: 3 })
    await expect(render()).rejects.toThrow('The renderer stopped before the end')
    writeFakeFrames(env, { oldClock: true })
    await expect(render()).rejects.toThrow('cannot draw at an exact frame rate')
    writeFakeFrames(env)
    writeFakeFfmpeg(env, [], 'Unknown encoder')
    await expect(render({ duration: 60 })).rejects.toThrow(
      'FFmpeg could not write the video. Unknown encoder',
    )
    fs.rmSync(path.join(env.bin.binDir, 'ffmpeg'))
    await expect(render()).rejects.toThrow('FFmpeg could not write the video')
    expect(fs.readdirSync(folder)).toEqual([])
  })
})

describe('ffmpeg', () => {
  it('is asked again only once its file changes, and null while it is missing', async () => {
    expect(videoFormats((await ffmpegEncoders()) ?? [])).toEqual(['mp4_h264', 'gif', 'png'])
    fs.rmSync(path.join(env.bin.binDir, 'ffmpeg'))
    expect(await ffmpegEncoders()).toBeNull()
    writeFakeFfmpeg(env, ['libvpx'])
    expect(await ffmpegEncoders()).toEqual(['libvpx'])
  })

  it('reads only video encoders, and writes H.264 with whichever there is', () => {
    const encoders = readEncoders(encoderList(['libopenh264', 'libvpx-vp9']))
    expect(encoders).toEqual(['libopenh264', 'libvpx-vp9'])
    expect(videoFormats(encoders)).toEqual(['mp4_h264', 'webm_vp9'])
    expect(ffmpegArgs(VIDEO, encoders, 'a.mp4')).toContain('libopenh264')
    expect(() => ffmpegArgs({ ...VIDEO, format: 'gif' }, encoders, 'a.gif')).toThrow('format')
  })

  it('passes a bitrate only to the formats that take one', () => {
    const all = ['libx264', 'libx265', 'libvpx', 'libvpx-vp9', 'gif', 'huffyuv', 'png']
    const taking = MAKER_VIDEO_FORMATS.filter(({ id }) =>
      ffmpegArgs({ ...VIDEO, format: id }, all, 'out').includes('8000000'),
    ).map(({ id }): MakerVideoFormat => id)
    expect(taking).toEqual(['mp4_h264', 'mp4_h265', 'webm_vp9', 'webm_vp8'])
  })
})

describe('frames', () => {
  it('come out whole however the stream is cut', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 5 }),
        fc.array(fc.integer({ min: 1, max: 40 }), { minLength: 1 }),
        async (count, cuts) => {
          const bytes = Buffer.concat(
            Array.from({ length: count }, (_, i) =>
              Buffer.concat([Buffer.alloc(16, 0xff), Buffer.alloc(8, i)]),
            ),
          )
          async function* chunks() {
            for (let at = 0, i = 0; at < bytes.length; at += cuts[i++ % cuts.length]) {
              yield bytes.subarray(at, at + cuts[i % cuts.length])
            }
          }
          const seen: number[][] = []
          for await (const pixels of readFrames(chunks(), 8)) seen.push([...pixels])
          expect(seen).toEqual(Array.from({ length: count }, (_, i) => Array(8).fill(i)))
        },
      ),
      params(50),
    )
  })

  it('mix between the two pictures, from all of one to all of the other', () => {
    const byte = fc.integer({ min: 0, max: 255 })
    fc.assert(
      fc.property(byte, byte, fc.double({ min: 0, max: 1, noNaN: true }), (a, b, share) => {
        const base = Uint8Array.of(a)
        mixFrame(base, Uint8Array.of(b), share)
        expect(Math.abs(base[0] - (a + (b - a) * share))).toBeLessThan(2)
        if (share === 0) expect(base[0]).toBe(a)
        if (share === 1) expect(base[0]).toBe(b)
      }),
      params(200),
    )
  })
})

it('names a file after the title, whatever is in it', () => {
  expect(videoFileName('  Dusk: a/b ')).toBe('Dusk a b')
  expect(videoFileName('../..')).toBe('wallpaper')
  fc.assert(
    fc.property(fc.string(), (title) => {
      const name = videoFileName(title)
      expect(path.basename(name)).toBe(name)
      expect(name).not.toMatch(/^\.|^$/)
    }),
    params(200),
  )
})

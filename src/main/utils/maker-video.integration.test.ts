import { existsSync } from 'node:fs'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterAll, describe, expect, it } from 'vite-plus/test'
import type { MakerVideoFormat } from '@wallpaperx/contracts/maker'
import { decodePng } from '../../../dev/maker/png'
import { hostCommandExists, hostExecFileAsync } from './host'
import { buildProject, newDocument, writeProject } from './maker-project'
import { ffmpegEncoders, renderVideo, videoFormats } from './maker-video'

// Real videos from the real renderer and ffmpeg, off screen:
//   LWE_RENDER_TESTS=1 bun run test src/main/utils/maker-video.integration.test.ts
const assetsDir = path.join(
  os.homedir(),
  '.local/share/Steam/steamapps/common/wallpaper_engine/assets',
)
const canRender =
  process.env.LWE_RENDER_TESTS === '1' &&
  existsSync(assetsDir) &&
  (await hostCommandExists('linux-wallpaperengine'))
const encoders = canRender ? ((await ffmpegEncoders()) ?? []) : []

const WIDTH = 160
const HEIGHT = 90
const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'lwe-video-test-'))
afterAll(() => fs.rm(scratch, { recursive: true, force: true }))

// A white bar that moves 60 pixels a second across black
const movingBar = async () => {
  const document = newDocument('Bar', WIDTH, HEIGHT, null)
  const solid = (id: number, size: [number, number], color: string) => ({
    kind: 'solid' as const,
    id,
    name: 'Solid color',
    visible: true,
    origin: [WIDTH / 2, HEIGHT / 2] as [number, number],
    size,
    color,
  })
  document.layers.push(solid(20, [WIDTH, HEIGHT], '0 0 0'), {
    ...solid(21, [10, HEIGHT], '1 1 1'),
    origin: [20, HEIGHT / 2],
    tracks: {
      'origin.0': [
        { frame: 0, value: 20, linear: true },
        { frame: 60, value: 140, linear: true },
      ],
      'origin.1': [{ frame: 0, value: HEIGHT / 2 }],
    },
    animations: { origin: { timing: { fps: 30, length: 60, mode: 'single' as const } } },
  })
  const projectDir = path.join(scratch, 'bar')
  await writeProject(projectDir, buildProject(document), assetsDir)
  return projectDir
}

const render = async (format: MakerVideoFormat, options = {}) => {
  let file = ''
  await renderVideo({
    projectDir: await movingBar(),
    assetsDir,
    title: format,
    // ffmpeg reads a % in the name it writes to as a pattern
    folder: path.join(scratch, '100% done'),
    encoders,
    video: {
      format,
      width: WIDTH,
      height: HEIGHT,
      fps: 30,
      duration: 1,
      blend: 0,
      bitrate: 8_000_000,
      ...options,
    },
    signal: AbortSignal.timeout(60_000),
    onProgress: (state) => {
      file = state.path ?? ''
    },
  })
  return file
}

/** The middle of the bright bar, over the middle row. */
const barAt = async (png: string) => {
  const { rgba } = decodePng(await fs.readFile(png))
  const row = Array.from({ length: WIDTH }, (_, x) => rgba[((HEIGHT / 2) * WIDTH + x) * 4])
  const lit = row.flatMap((value, x) => (value > 127 ? x : []))
  return (lit[0] + lit[lit.length - 1] + 1) / 2
}

describe.skipIf(!canRender || !encoders.length)('a rendered video', () => {
  it('moves by exactly one frame a frame, however fast it was drawn', async () => {
    const folder = await render('png')
    const names = (await fs.readdir(folder)).toSorted()
    expect(names).toHaveLength(30)
    const positions = await Promise.all(names.map((name) => barAt(path.join(folder, name))))
    // To the pixel, as the bar's edges can round either way
    const off = positions.map((x, frame) => Math.abs(x - (20 + frame * 2)))
    expect(Math.max(...off)).toBeLessThanOrEqual(1)
  }, 90_000)

  it.each(videoFormats(encoders).filter((format) => format !== 'png'))(
    'plays as %s, with the length, size and rate asked for',
    async (format) => {
      const file = await render(format, { fps: 25, duration: 0.8, blend: 0.2, width: 161 })
      const { stdout } = await hostExecFileAsync('ffprobe', [
        ...'-v error -count_frames -of json -show_entries'.split(' '),
        'stream=codec_type,width,height,r_frame_rate,nb_read_frames',
        file,
      ])
      expect(JSON.parse(stdout).streams).toEqual([
        {
          codec_type: 'video',
          width: 162,
          height: HEIGHT,
          r_frame_rate: '25/1',
          nb_read_frames: '20',
        },
      ])
    },
    90_000,
  )
})

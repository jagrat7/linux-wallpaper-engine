import { crc32, deflateSync } from 'node:zlib'
import type { Bitmap } from '@wallpaperx/puppet/sheet'

const chunk = (type: string, data: Buffer) => {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
  const ends = Buffer.alloc(8)
  ends.writeUInt32BE(data.length, 0)
  ends.writeUInt32BE(crc32(body), 4)
  return Buffer.concat([ends.subarray(0, 4), body, ends.subarray(4)])
}

/** Straight RGBA as a PNG file. Electron's own pictures lose the colours of see-through pixels. */
export function encodePng({ width, height, rgba }: Bitmap): Buffer {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  // Eight bits each of red, green, blue and opacity
  header.set([8, 6, 0, 0, 0], 8)
  const rows = Buffer.alloc(height * (width * 4 + 1))
  for (let row = 0; row < height; row++) {
    const from = row * width * 4
    // Each row less the pixel before, which pictures shrink best with for the time it takes
    const to = row * (width * 4 + 1)
    rows[to] = 1
    for (let at = 0; at < width * 4; at++) {
      rows[to + 1 + at] = rgba[from + at] - (at < 4 ? 0 : rgba[from + at - 4])
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows, { level: 6 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

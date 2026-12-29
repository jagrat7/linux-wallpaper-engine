import * as fs from 'node:fs/promises'

// Reader for `scene.pkg`, the one file a published scene's files are packed in.
// Layout: docs/re/formats/pkg.md.

export interface Package {
  /** The files in it, by their path from the project folder. */
  names: string[]
  /** One of them, whatever the case of its path, or null when it is not there. */
  read(this: void, name: string): Promise<Buffer | null>
}

/** Opens a package, reading only its list of files. Throws an error to show when it is not one. */
export async function openPackage(file: string): Promise<Package> {
  const handle = await fs.open(file)
  try {
    const { size } = await handle.stat()
    let offset = 0
    const take = async (bytes: number) => {
      if (offset + bytes > size) throw new Error('That scene package is cut short')
      const { buffer } = await handle.read(Buffer.alloc(bytes), 0, bytes, offset)
      offset += bytes
      return buffer
    }
    const u32 = async () => (await take(4)).readUInt32LE()
    // A name is a path, so a longer one means this is some other kind of file
    const text = async () => {
      const bytes = await u32()
      if (bytes > 4096) throw new Error('That file is not a scene package')
      return (await take(bytes)).toString('utf8')
    }
    if (!/^PKGV\d{4}$/.test(await text())) throw new Error('That file is not a scene package')
    const entries = new Map<string, { name: string; start: number; bytes: number }>()
    for (let left = await u32(); left > 0; left--) {
      const name = await text()
      entries.set(name.toLowerCase(), { name, start: await u32(), bytes: await u32() })
    }
    const body = offset
    return {
      names: [...entries.values()].map(({ name }) => name),
      async read(name) {
        const entry = entries.get(name.toLowerCase())
        if (!entry) return null
        if (body + entry.start + entry.bytes > size) {
          throw new Error('That scene package is cut short')
        }
        const data = Buffer.alloc(entry.bytes)
        const packed = await fs.open(file)
        try {
          const { bytesRead } = await packed.read(data, 0, entry.bytes, body + entry.start)
          if (bytesRead < entry.bytes) throw new Error('That scene package is cut short')
        } finally {
          await packed.close()
        }
        return data
      },
    }
  } finally {
    await handle.close()
  }
}

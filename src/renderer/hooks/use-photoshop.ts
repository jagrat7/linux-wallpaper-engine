import { useState } from 'react'
import { MAKER_PHOTOSHOP_EXTENSIONS, type MakerPhotoshop } from '@wallpaperx/contracts/maker'
import { pathOf, titleFromFile } from '@/lib/maker'
import { call, rpcCalls, useAtomCall } from '@/lib/rpc'

const readCalls = rpcCalls((path: string) => call('maker.mutate', { kind: 'readPhotoshop', path }))

export const isPhotoshop = ({ name }: File): boolean =>
  MAKER_PHOTOSHOP_EXTENSIONS.some((extension) => name.toLowerCase().endsWith(extension))

/** A picked Photoshop file and what is in it, while it is asked what to add it as. */
export function usePhotoshop(onError: (message: string) => void) {
  const [picked, setPicked] = useState<{
    path: string
    title: string
    content: MakerPhotoshop
  } | null>(null)
  const read = useAtomCall(readCalls)

  const open = async (file: File) => {
    try {
      const path = pathOf(file, 'Photoshop files')
      const result = await read(path)
      if (!result.success) throw new Error(result.error)
      if (!result.photoshop) throw new Error('The Photoshop file could not be read')
      setPicked({ path, title: titleFromFile(file.name), content: result.photoshop })
    } catch (error) {
      onError(error instanceof Error ? error.message : 'The Photoshop file could not be read')
    }
  }
  return { picked, open, close: () => setPicked(null) }
}
export type PhotoshopPicking = ReturnType<typeof usePhotoshop>

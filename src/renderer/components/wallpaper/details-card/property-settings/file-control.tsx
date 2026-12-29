import { useAtom } from '@effect/atom-react'
import { FolderOpen, X } from 'lucide-react'
import type { WallpaperProperty } from '@wallpaperx/contracts/wallpaper'
import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/ui/icon-button'
import { rpcMutation } from '@/lib/rpc'

const choosePathAtom = rpcMutation('window.choosePath')

// What Wallpaper Engine takes for each. A folder has no files to filter
const FILES = {
  scenetexture: {
    name: 'Pictures and videos',
    extensions: ['png', 'jpg', 'jpeg', 'gif', 'mp4', 'webm'],
  },
  image: {
    name: 'Pictures',
    extensions: ['png', 'jpg', 'jpeg', 'jfif', 'bmp', 'gif', 'svg', 'webp'],
  },
  video: { name: 'Videos', extensions: ['webm', 'ogg', 'ogv', 'mp4'] },
}

/** Picks a file or folder of the user's own for a wallpaper's setting, or takes it out again. */
export function FileControl({
  property,
  value,
  onChange,
}: {
  property: Pick<WallpaperProperty, 'type' | 'fileType'>
  /** The absolute path picked, or empty. */
  value: string
  onChange: (value: string) => void
}) {
  const [choosing, choosePath] = useAtom(choosePathAtom, { mode: 'promise' })
  const folder = property.type === 'directory'
  const files =
    FILES[property.type === 'scenetexture' ? 'scenetexture' : (property.fileType ?? 'image')]
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        className="max-w-32 gap-2"
        title={value || undefined}
        disabled={choosing.waiting}
        onClick={async () => {
          const { path } = await choosePath(folder ? {} : { files })
          if (path) onChange(path)
        }}
      >
        <FolderOpen className="size-3.5 shrink-0" aria-hidden />
        <span className="min-w-0 truncate">
          {value ? value.split('/').at(-1) : folder ? 'Choose folder' : 'Choose file'}
        </span>
      </Button>
      {value && (
        <IconButton icon={X} size="sm" aria-label="Remove it" onClick={() => onChange('')} />
      )}
    </>
  )
}

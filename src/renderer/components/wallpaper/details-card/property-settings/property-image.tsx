import type { WallpaperProperty } from '@wallpaperx/contracts/wallpaper'
import { useState } from 'react'
import { useAtomSet } from '@effect/atom-react'
import { mediaUrl } from '@/lib/platform'
import { safePropertyUrl } from '@/lib/property-text'
import { rpcMutation } from '@/lib/rpc'
import { cn } from '@/lib/utils'
import { LinkDialog } from './link-dialog'

const openExternalAtom = rpcMutation('window.openExternal')

/** A picture the wallpaper's author put between its settings. */
export function PropertyImage({ image, fit, url }: WallpaperProperty) {
  const [asking, setAsking] = useState(false)
  const openExternal = useAtomSet(openExternalAtom)
  const link = url && safePropertyUrl(url)
  if (!image) return null
  const picture = (
    <img src={mediaUrl(image)} alt="" className={cn('rounded-md', fit ? 'w-full' : 'max-w-full')} />
  )
  return (
    <div className="flex justify-center px-4 py-2">
      {link ? (
        <button type="button" title={link} aria-label={link} onClick={() => setAsking(true)}>
          {picture}
        </button>
      ) : (
        picture
      )}
      <LinkDialog
        url={asking && link ? link : null}
        onClose={() => setAsking(false)}
        onOpen={(target) => openExternal({ url: target })}
      />
    </div>
  )
}

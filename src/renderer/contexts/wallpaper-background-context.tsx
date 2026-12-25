import { mediaUrl } from '@/lib/platform'
import { useMemo, type ReactNode } from 'react'
import { useAtom } from 'jotai'
import { useAtomValue } from '@effect/atom-react'
import { dataOf, rpcQuery } from '@/lib/rpc'
import { selectedWallpaperBackgroundUrlAtom } from '@/contexts/atoms/wallpaper-background-atoms'

interface WallpaperBackgroundState {
  backgroundUrl: string | null
  setSelectedUrl: (url: string | null) => void
}

export function WallpaperBackgroundProvider({ children }: { children: ReactNode }) {
  return children
}

export function useWallpaperBackground(): WallpaperBackgroundState {
  const [selectedUrl, setSelectedUrl] = useAtom(selectedWallpaperBackgroundUrlAtom)

  const activeWallpapers = useAtomValue(
    rpcQuery('wallpaper.getActiveWallpaper', undefined, { refetchInterval: 5000 }),
    dataOf,
  )

  const activeUrl = useMemo(() => {
    const active = activeWallpapers?.[0]
    return active?.thumbnail ? mediaUrl(active.thumbnail) : null
  }, [activeWallpapers])

  const backgroundUrl = useMemo(() => selectedUrl ?? activeUrl, [selectedUrl, activeUrl])

  return useMemo(
    () => ({
      backgroundUrl,
      setSelectedUrl,
    }),
    [backgroundUrl, setSelectedUrl],
  )
}

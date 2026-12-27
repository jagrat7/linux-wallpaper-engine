import { useState } from 'react'
import { useAtomValue } from '@effect/atom-react'
import { Loader2 } from 'lucide-react'
import type { Wallpaper } from '@wallpaperx/contracts/wallpaper'
import { isSteamProject, wallpaperKey } from '@wallpaperx/wallpaper-key'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { WallpaperThumbnail } from '@/components/wallpaper/wallpaper-thumbnail'
import { useCreateProject } from '@/hooks/use-create-project'
import { mediaUrl } from '@/lib/platform'
import { dataOf, isLoading, rpcQuery } from '@/lib/rpc'
import { canOpenWallpaper } from '@/lib/wallpaper-source'

const libraryQuery = rpcQuery('wallpaper.getWallpapers')

/** Picks an installed wallpaper to open as a new project, which is a copy of it. */
export function OpenWallpaperDialog({
  onClose,
  flush,
}: {
  onClose: () => void
  /** Saves the project that is open; resolves to whether it is on disk. */
  flush?: () => Promise<boolean>
}) {
  const library = useAtomValue(libraryQuery)
  const { start } = useCreateProject()
  const [query, setQuery] = useState('')
  const [opening, setOpening] = useState<Wallpaper | null>(null)
  const [error, setError] = useState<string | null>(null)

  const words = query.trim().toLowerCase()
  const wallpapers = (dataOf(library)?.wallpapers ?? [])
    .filter((item) => canOpenWallpaper(item) && item.title.toLowerCase().includes(words))
    // The user's own projects first, then the newest
    .toSorted(
      (a, b) =>
        Number(isSteamProject(b.path)) - Number(isSteamProject(a.path)) ||
        b.dateAdded - a.dateAdded,
    )

  const open = async (wallpaper: Wallpaper) => {
    setError(null)
    setOpening(wallpaper)
    try {
      if (flush && !(await flush())) throw new Error('Save the current project before continuing')
      await start({ kind: 'create', title: `${wallpaper.title} copy`, open: wallpaper.path })
      onClose()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The wallpaper could not be opened')
      setOpening(null)
    }
  }

  return (
    <Dialog open onOpenChange={(next) => !next && !opening && onClose()}>
      <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Open a wallpaper</DialogTitle>
          <DialogDescription>
            Pick a scene from your library or your Wallpaper Engine projects. It opens as a new
            copy, and the original stays as it is.
          </DialogDescription>
        </DialogHeader>
        <Input
          type="search"
          aria-label="Search wallpapers"
          placeholder="Search wallpapers"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
        <div
          inert={opening !== null}
          className="scrollbar-styled -mx-2 grid min-h-0 flex-1 grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-3 overflow-y-auto p-2"
        >
          {wallpapers.map((wallpaper) => (
            <button
              key={wallpaperKey(wallpaper.provider, wallpaper.id)}
              type="button"
              onClick={() => void open(wallpaper)}
              className="group focus-visible:ring-ring/60 rounded-lg text-left outline-none focus-visible:ring-[3px]"
            >
              <WallpaperThumbnail
                src={mediaUrl(wallpaper.thumbnail)}
                alt=""
                enableHover
                containerClassName="bg-muted rounded-lg"
              >
                {opening === wallpaper && (
                  <span className="bg-background/70 absolute inset-0 flex items-center justify-center">
                    <Loader2 className="size-6 animate-spin" aria-label="Opening" />
                  </span>
                )}
              </WallpaperThumbnail>
              <span className="mt-1 block truncate text-sm" dir="auto" title={wallpaper.title}>
                {wallpaper.title}
              </span>
              <span className="text-muted-foreground block truncate text-xs">
                {isSteamProject(wallpaper.path) ? 'Your project' : 'Workshop'}
              </span>
            </button>
          ))}
          {wallpapers.length === 0 && (
            <p className="text-muted-foreground col-span-full py-8 text-center text-sm">
              {isLoading(library)
                ? 'Loading your library…'
                : words
                  ? 'No matching wallpapers'
                  : 'No installed scenes to open'}
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

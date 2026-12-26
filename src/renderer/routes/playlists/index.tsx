import { useState, useMemo, useRef, useEffect } from 'react'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { Plus, Shuffle, Loader2, Search } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useAtomSet, useAtomValue } from '@effect/atom-react'
import { dataOf, invalidateAtom, isLoading, rpcMutation, rpcQuery } from '@/lib/rpc'
import { cn } from '@/lib/utils'
import { useGlass } from '@/hooks/use-glass'
import type { Playlist } from '@wallpaperx/contracts/playlist'
import { PlaylistRow } from '@/components/playlist/playlist-row'
import { PageHeader } from '@/components/page-header'
import { Input } from '@/components/ui/input'
import { DebugLogDialog } from '@/components/wallpaper/debug-log-dialog'
import { BackendNotInstalledDialog } from '@/components/wallpaper/backend-not-installed-dialog'
import { ErrorMessage } from '@/components/error-message'
import type { WallpaperKind } from '@wallpaperx/contracts/wallpaper'

export const Route = createFileRoute('/playlists/')({
  component: PlaylistsPage,
})

const deleteAtom = rpcMutation('playlist.delete', {
  invalidates: ['playlist.list', 'playlist.active'],
})
const startAtom = rpcMutation('playlist.start')
const stopAtom = rpcMutation('playlist.stop')
const stepAtom = rpcMutation('playlist.step')
const NO_PLAYLISTS: Playlist[] = []

function PlaylistsPage() {
  const navigate = useNavigate()
  const glass = useGlass()
  const [applyingPlaylist, setApplyingPlaylist] = useState<string | null>(null)
  const [debugScreen, setDebugScreen] = useState<string | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [isSearchOpen, setIsSearchOpen] = useState(false)
  const [startError, setStartError] = useState<string | null>(null)
  const [backendDialog, setBackendDialog] = useState<{ open: boolean; kind: WallpaperKind }>({
    open: false,
    kind: 'wallpaper-engine',
  })
  const searchInputRef = useRef<HTMLInputElement>(null)

  const handleSearchOpen = () => {
    setIsSearchOpen(true)
    setTimeout(() => searchInputRef.current?.focus(), 50)
  }

  const handleSearchClose = () => {
    if (searchQuery.trim() === '') {
      setIsSearchOpen(false)
    }
  }

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'f' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault()
        handleSearchOpen()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const settings = useAtomValue(rpcQuery('settings.get'), dataOf)
  const displays = useAtomValue(rpcQuery('display.list'), dataOf)
  const playlistsResult = useAtomValue(rpcQuery('playlist.list'))
  const playlists = dataOf(playlistsResult) ?? NO_PLAYLISTS
  const wallpaperData = useAtomValue(rpcQuery('wallpaper.getWallpapers'), dataOf)
  const wallpapers = wallpaperData?.wallpapers ?? []
  const activePlaylist = useAtomValue(rpcQuery('playlist.active'), dataOf)
  const deletePlaylist = useAtomSet(deleteAtom, { mode: 'promise' })
  const start = useAtomSet(startAtom, { mode: 'promise' })
  const stop = useAtomSet(stopAtom, { mode: 'promise' })
  const step = useAtomSet(stepAtom)
  const invalidate = useAtomSet(invalidateAtom, { mode: 'promise' })

  const handleApply = async (playlistId: string, screen?: string) => {
    setApplyingPlaylist(playlistId)
    setStartError(null)
    try {
      const result = await start({ playlistId, screen })
      if (!result.success) {
        if (result.missingBackend && result.wallpaperKind)
          setBackendDialog({ open: true, kind: result.wallpaperKind })
        else setStartError(result.error ?? 'The playlist could not be started')
        return
      }

      await invalidate(['playlist.active', 'playlist.list'])

      if (settings?.debugMode && result.success) {
        const primary = displays?.find((d) => d.primary) ?? displays?.[0]
        setDebugScreen(screen ?? primary?.name ?? 'default')
      }
    } finally {
      setApplyingPlaylist(null)
    }
  }

  const handleStop = async (playlistId: string, screen?: string | string[]) => {
    if (Array.isArray(screen)) {
      await stop({ playlistId })
    } else if (screen) {
      await stop({ playlistId, screen })
    } else {
      await stop({ playlistId })
    }
    await invalidate(['playlist.active', 'wallpaper.getActiveWallpaper'])
  }

  const handleDelete = async (id: string) => {
    await deletePlaylist({ id })
  }

  const handleEdit = (playlist: Playlist) => {
    void navigate({ to: '/playlists/editor', search: { id: playlist.id } })
  }

  const handleCreate = () => {
    void navigate({ to: '/playlists/editor' })
  }

  const filteredPlaylists = useMemo(() => {
    const query = searchQuery.trim().toLowerCase()
    const filtered = query
      ? playlists.filter((p) => p.name.toLowerCase().includes(query))
      : playlists

    // Sort by updatedAt so selecting/applying a playlist doesn't reorder the list
    return filtered.toSorted((a, b) => {
      const updatedA = a.updatedAt ?? 0
      const updatedB = b.updatedAt ?? 0
      return updatedB - updatedA
    })
  }, [playlists, searchQuery])

  if (isLoading(playlistsResult)) {
    return (
      <div className="flex h-full items-center justify-center">
        <Loader2 className="text-muted-foreground size-8 animate-spin" />
      </div>
    )
  }

  return (
    <div className="p-6">
      <PageHeader
        title="Playlists"
        action={
          <Button
            size="sm"
            className="flex items-center justify-center gap-2"
            onClick={handleCreate}
          >
            <Plus className="size-4" />
            New Playlist
          </Button>
        }
      />

      <ErrorMessage message={startError} setMessage={setStartError} className="bg-destructive/10" />

      {playlists.length > 0 && (
        <div className="mb-4 flex justify-start">
          <div
            className={cn(
              'group relative flex items-center overflow-hidden rounded-xl transition-all duration-300 ease-in-out',
              isSearchOpen
                ? [
                    'ring-foreground/20 focus-within:ring-foreground/40 w-72 ring-1 focus-within:shadow-sm',
                    glass,
                  ]
                : 'w-8',
            )}
          >
            <button
              onClick={isSearchOpen ? undefined : handleSearchOpen}
              className="text-muted-foreground/40 hover:text-muted-foreground absolute left-0 flex size-8 shrink-0 items-center justify-center transition-colors duration-200"
              aria-label="Search playlists"
            >
              <Search className="size-4" />
            </button>
            <Input
              ref={searchInputRef}
              type="text"
              placeholder="Search playlists..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onBlur={handleSearchClose}
              onKeyDown={(e) => e.key === 'Escape' && handleSearchClose()}
              className="text-foreground placeholder:text-muted-foreground/50 h-8 w-full border-0 bg-transparent pr-4 pl-9 text-sm font-medium tracking-wide transition-all duration-200 focus:ring-0"
            />
          </div>
        </div>
      )}

      {filteredPlaylists.length === 0 ? (
        <div className="text-muted-foreground flex flex-col items-center justify-center py-20">
          <Shuffle className="mb-4 size-12 opacity-50" />
          <p className="text-lg font-medium">
            {searchQuery ? 'No matching playlists' : 'No playlists yet'}
          </p>
          <p className="text-sm">
            {searchQuery
              ? 'Try a different search term'
              : 'Create a playlist to rotate wallpapers automatically'}
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          {filteredPlaylists.map((playlist) => {
            const isApplying = applyingPlaylist === playlist.id
            const playing = activePlaylist?.filter((entry) => entry.id === playlist.id) ?? []

            return (
              <PlaylistRow
                key={playlist.id}
                playlist={playlist}
                wallpapers={wallpapers}
                isApplying={isApplying}
                playing={playing}
                onApply={(screen) => handleApply(playlist.id, screen)}
                onStop={(screen) => handleStop(playlist.id, screen)}
                onStep={(direction) =>
                  step({ direction, screens: playing.map(({ screen }) => screen) })
                }
                onEdit={() => handleEdit(playlist)}
                onDelete={() => handleDelete(playlist.id)}
                glassClassName={glass}
              />
            )
          })}
        </div>
      )}

      {debugScreen && (
        <DebugLogDialog
          open={!!debugScreen}
          onClose={() => setDebugScreen(null)}
          screen={debugScreen}
        />
      )}
      <BackendNotInstalledDialog
        open={backendDialog.open}
        onOpenChange={(open) => setBackendDialog((dialog) => ({ ...dialog, open }))}
        kind={backendDialog.kind}
      />
    </div>
  )
}

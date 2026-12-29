import { useState, useMemo, useRef, useEffect } from 'react'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { Plus, Shuffle, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useAtomSet, useAtomValue } from '@effect/atom-react'
import { dataOf, invalidateAtom, isLoading, rpcMutation, rpcQuery } from '@/lib/rpc'
import { wallpapersByKey } from '@/lib/utils'
import type { Playlist } from '@wallpaperx/contracts/playlist'
import { PlaylistRow } from '@/components/playlist/playlist-row'
import { FilterBar } from '@/components/filter-bar'
import { EmptyState } from '@/components/empty-state'
import { DebugLogDialog } from '@/components/wallpaper/debug-log-dialog'
import { BackendNotInstalledDialog } from '@/components/wallpaper/backend-not-installed-dialog'
import { ErrorMessage } from '@/components/error-message'
import type { Wallpaper, WallpaperKind } from '@wallpaperx/contracts/wallpaper'

export const Route = createFileRoute('/playlists/')({
  component: PlaylistsPage,
})

const deleteAtom = rpcMutation('playlist.delete', {
  invalidates: ['playlist.list', 'playlist.active'],
})
const startAtom = rpcMutation('playlist.start')
const stepAtom = rpcMutation('playlist.step')
const NO_PLAYLISTS: Playlist[] = []
const NO_WALLPAPERS: Wallpaper[] = []

/** What `playlist` plays by day, then by night. */
const listsOf = ({ half, wallpapers, resting }: Playlist) => [
  { half: 'day' as const, ids: half === 'day' ? wallpapers : resting },
  { half: 'night' as const, ids: half === 'night' ? wallpapers : resting },
]

function PlaylistsPage() {
  const navigate = useNavigate()
  const [applyingPlaylist, setApplyingPlaylist] = useState<string | null>(null)
  const [debugScreen, setDebugScreen] = useState<string | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [startError, setStartError] = useState<string | null>(null)
  const [backendDialog, setBackendDialog] = useState<{ open: boolean; kind: WallpaperKind }>({
    open: false,
    kind: 'wallpaper-engine',
  })
  const searchInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'f' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault()
        searchInputRef.current?.focus({ preventScroll: true })
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const settings = useAtomValue(rpcQuery('settings.get'), dataOf)
  const displays = useAtomValue(rpcQuery('display.list'), dataOf)
  const activePlaylist = useAtomValue(rpcQuery('playlist.active'), dataOf)
  const playlistsResult = useAtomValue(rpcQuery('playlist.list'))
  const playlists = dataOf(playlistsResult) ?? NO_PLAYLISTS
  const wallpapersResult = useAtomValue(rpcQuery('wallpaper.getWallpapers'))
  const wallpapers = dataOf(wallpapersResult)?.wallpapers ?? NO_WALLPAPERS
  const installed = useMemo(() => wallpapersByKey(wallpapers), [wallpapers])
  const deletePlaylist = useAtomSet(deleteAtom, { mode: 'promise' })
  const start = useAtomSet(startAtom, { mode: 'promise' })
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

  if (isLoading(playlistsResult) || isLoading(wallpapersResult)) {
    return (
      <div className="flex h-full items-center justify-center">
        <Loader2 className="text-muted-foreground size-8 animate-spin" />
      </div>
    )
  }

  return (
    <div className="min-h-full px-4">
      <h1 className="sr-only">Playlists</h1>
      <FilterBar
        ref={searchInputRef}
        leadsPage
        scope="installed"
        placeholder="Search playlists..."
        searchQuery={searchQuery}
        setSearchQuery={setSearchQuery}
        fields={[]}
        selected={{}}
        sort={
          <Button size="sm" variant="ghost" onClick={handleCreate}>
            <Plus className="size-4" />
            New playlist
          </Button>
        }
      />

      <ErrorMessage message={startError} setMessage={setStartError} className="bg-destructive/10" />

      {filteredPlaylists.length === 0 ? (
        <EmptyState
          icon={Shuffle}
          title={searchQuery ? 'No matching playlists' : 'No playlists yet'}
          description={
            searchQuery
              ? 'Try a different search term'
              : 'Create a playlist to rotate wallpapers automatically'
          }
        />
      ) : (
        <div className="-mr-4 flex flex-col gap-1">
          {filteredPlaylists.map((playlist) => {
            const playing = activePlaylist?.filter((entry) => entry.id === playlist.id) ?? []
            return (
              <PlaylistRow
                key={playlist.id}
                playlist={playlist}
                wallpapers={listsOf(playlist).flatMap(({ half, ids }) =>
                  ids.flatMap((id) => {
                    const wallpaper = installed.get(id)
                    return wallpaper ? [{ wallpaper, half }] : []
                  }),
                )}
                isApplying={applyingPlaylist === playlist.id}
                playing={playing}
                onApply={(screen) => handleApply(playlist.id, screen)}
                onStep={(direction) =>
                  step({ direction, screens: playing.map(({ screen }) => screen) })
                }
                onEdit={() => handleEdit(playlist)}
                onDelete={() => handleDelete(playlist.id)}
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

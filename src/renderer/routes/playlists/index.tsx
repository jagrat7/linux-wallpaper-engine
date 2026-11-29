import { useState, useMemo, useRef, useEffect } from 'react'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { Plus, Shuffle, Loader2, Search } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useMutation, useQuery } from '@tanstack/react-query'
import { invalidate, queryClient, rpcMutation, rpcQuery } from '@/lib/rpc'
import { cn } from '@/lib/utils'
import { useGlass } from '@/hooks/use-glass'
import type { Playlist } from '@wallpaperx/contracts/playlist'
import { PlaylistRow } from '@/components/playlist/playlist-row'
import { PageHeader } from '@/components/page-header'
import { Input } from '@/components/ui/input'
import { DebugLogDialog } from '@/components/wallpaper/debug-log-dialog'
import { BackendNotInstalledDialog } from '@/components/wallpaper/backend-not-installed-dialog'
import { BACKEND_NOT_INSTALLED_ERROR_MESSAGE } from '@wallpaperx/contracts/wallpaper'

export const Route = createFileRoute('/playlists/')({
  component: PlaylistsPage,
})

function PlaylistsPage() {
  const navigate = useNavigate()
  const glass = useGlass()
  const [applyingPlaylist, setApplyingPlaylist] = useState<string | null>(null)
  const [debugScreen, setDebugScreen] = useState<string | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [isSearchOpen, setIsSearchOpen] = useState(false)
  const [showBackendDialog, setShowBackendDialog] = useState(false)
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

  const { data: settings } = useQuery(rpcQuery('settings.get'))
  const { data: playlists = [], isLoading, refetch } = useQuery(rpcQuery('playlist.list'))
  const { data: wallpaperData } = useQuery(rpcQuery('wallpaper.getWallpapers'))
  const wallpapers = wallpaperData?.wallpapers ?? []
  const { data: activePlaylist } = useQuery({
    ...rpcQuery('playlist.active'),
    refetchInterval: 5000,
  })
  const deleteMutation = useMutation(rpcMutation('playlist.delete'))
  const applyMutation = useMutation(rpcMutation('playlist.start'))
  const stopMutation = useMutation(rpcMutation('playlist.stop'))
  const stepMutation = useMutation(rpcMutation('playlist.step'))

  const handleApply = async (playlistId: string, screen?: string) => {
    setApplyingPlaylist(playlistId)
    try {
      const result = await applyMutation.mutateAsync({ playlistId, screen })
      if (!result.success) {
        const error = 'error' in result ? result.error : undefined
        if (error === BACKEND_NOT_INSTALLED_ERROR_MESSAGE) {
          setShowBackendDialog(true)
        }
        return
      }

      await Promise.all([invalidate('playlist.active'), invalidate('playlist.list')])

      if (settings?.debugMode && result.success) {
        const displays = queryClient.getQueryData(rpcQuery('display.list').queryKey)
        const primary = displays?.find((d) => d.primary) ?? displays?.[0]
        setDebugScreen(screen ?? primary?.name ?? 'default')
      }
    } finally {
      setApplyingPlaylist(null)
    }
  }

  const handleStop = async (playlistId: string, screen?: string | string[]) => {
    if (Array.isArray(screen)) {
      await stopMutation.mutateAsync({ playlistId })
    } else if (screen) {
      await stopMutation.mutateAsync({ playlistId, screen })
    } else {
      await stopMutation.mutateAsync({ playlistId })
    }
    await invalidate('playlist.active')
    await invalidate('wallpaper.getActiveWallpaper')
  }

  const handleDelete = async (id: string) => {
    await deleteMutation.mutateAsync({ id })
    void refetch()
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

  if (isLoading) {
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
        description="Create wallpaper rotations with custom timing"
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
                  stepMutation.mutate({
                    direction,
                    screens: playing.map((entry) => entry.screen),
                  })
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
      <BackendNotInstalledDialog open={showBackendDialog} onOpenChange={setShowBackendDialog} />
    </div>
  )
}

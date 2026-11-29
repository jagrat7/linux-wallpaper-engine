import { createFileRoute, useSearch } from '@tanstack/react-router'
import { Loader2 } from 'lucide-react'
import { PlaylistEditorGrid } from '@/components/playlist/playlist-editor-grid'
import { useQuery } from '@tanstack/react-query'
import { rpcQuery } from '@/lib/rpc'

interface PlaylistEditorSearch {
  id?: string
}

export const Route = createFileRoute('/playlists/editor')({
  validateSearch: (search: Record<string, unknown>): PlaylistEditorSearch => {
    return {
      id: typeof search.id === 'string' ? search.id : undefined,
    }
  },
  component: PlaylistEditorPage,
})

function PlaylistEditorPage() {
  const { id } = useSearch({ from: '/playlists/editor' })

  const { data: playlist, isLoading } = useQuery({
    ...rpcQuery('playlist.get', { id: id ?? '' }),
    enabled: !!id,
  })

  if (id && isLoading) {
    return (
      <div className="flex h-full items-center justify-center">
        <Loader2 className="text-muted-foreground size-8 animate-spin" />
      </div>
    )
  }

  return (
    <div className="h-full p-6">
      <PlaylistEditorGrid key={id ?? ''} editPlaylist={playlist ?? null} />
    </div>
  )
}

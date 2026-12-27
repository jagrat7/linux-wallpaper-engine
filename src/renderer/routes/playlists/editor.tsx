import { createFileRoute, useSearch } from '@tanstack/react-router'
import { Loader2 } from 'lucide-react'
import { PlaylistEditorGrid } from '@/components/playlist/playlist-editor-grid'
import { useAtomValue } from '@effect/atom-react'
import { dataOf, isLoading, rpcQuery } from '@/lib/rpc'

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

  const result = useAtomValue(rpcQuery('playlist.get', { id: id ?? '' }, { enabled: !!id }))
  const playlist = dataOf(result)

  if (id && isLoading(result)) {
    return (
      <div className="flex h-full items-center justify-center">
        <Loader2 className="text-muted-foreground size-8 animate-spin" />
      </div>
    )
  }

  return (
    <div className="min-h-full px-4">
      <PlaylistEditorGrid key={id ?? ''} editPlaylist={playlist ?? null} />
    </div>
  )
}

import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { WallpaperGrid } from '@/components/wallpaper/wallpaper-grid'
import { ScrollToTopButton } from '@/components/scroll-to-top-button'
import { useQuery } from '@tanstack/react-query'
import { rpcQuery } from '@/lib/rpc'

const installedSearchSchema = z.object({
  wallpaper: z.string().optional(),
})

export const Route = createFileRoute('/')({
  component: InstalledPage,
  validateSearch: installedSearchSchema,
})

function InstalledPage() {
  const { data, error, isLoading } = useQuery(rpcQuery('health'))
  console.log('RPC health query:', { data, error, isLoading })
  return (
    <div className="h-full p-6">
      <WallpaperGrid />
      <ScrollToTopButton />
    </div>
  )
}

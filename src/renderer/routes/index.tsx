import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { WallpaperGrid } from '@/components/wallpaper/wallpaper-grid'
import { ScrollToTopButton } from '@/components/scroll-to-top-button'
import { useAtomValue } from '@effect/atom-react'
import { dataOf, errorOf, isLoading, rpcQuery } from '@/lib/rpc'

const installedSearchSchema = z.object({
  wallpaper: z.string().optional(),
})

export const Route = createFileRoute('/')({
  component: InstalledPage,
  validateSearch: installedSearchSchema,
})

function InstalledPage() {
  const health = useAtomValue(rpcQuery('health'))
  console.log('RPC health query:', {
    data: dataOf(health),
    error: errorOf(health) ?? null,
    isLoading: isLoading(health),
  })
  return (
    <div className="h-full p-6">
      <WallpaperGrid />
      <ScrollToTopButton />
    </div>
  )
}

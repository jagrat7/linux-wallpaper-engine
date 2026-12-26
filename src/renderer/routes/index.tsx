import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { WallpaperGrid } from '@/components/wallpaper/wallpaper-grid'
import { ScrollToTopButton } from '@/components/scroll-to-top-button'

const installedSearchSchema = z.object({
  wallpaper: z.string().optional(),
})

export const Route = createFileRoute('/')({
  component: InstalledPage,
  validateSearch: installedSearchSchema,
})

function InstalledPage() {
  return (
    <div className="min-h-full px-4">
      <WallpaperGrid />
      <ScrollToTopButton />
    </div>
  )
}

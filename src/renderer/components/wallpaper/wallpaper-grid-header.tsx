import { RefreshCw } from 'lucide-react'
import { LibraryFilterBar } from './library-filter-bar'
import { IconButton } from '@/components/ui/icon-button'
import { cn } from '@/lib/utils'

interface GridHeaderProps {
  onRefresh: () => void
  isLoading: boolean
  /** How many wallpapers the filters leave; undefined until the library is read. */
  count?: number
  tagCounts?: Record<string, number>
}

export function GridHeader({ onRefresh, isLoading, count, tagCounts = {} }: GridHeaderProps) {
  return (
    <>
      <h1 className="sr-only">Installed</h1>
      <LibraryFilterBar
        count={count}
        tagCounts={tagCounts}
        leadsPage
        end={
          <IconButton
            icon={RefreshCw}
            aria-label="Refresh"
            title="Refresh"
            disabled={isLoading}
            onClick={onRefresh}
            className={cn(isLoading && '[&>svg]:animate-spin')}
          />
        }
      />
    </>
  )
}

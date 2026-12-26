import { RefreshCw } from 'lucide-react'
import { LibraryFilterBar } from './library-filter-bar'
import { IconButton } from '@/components/ui/icon-button'
import { cn } from '@/lib/utils'

interface GridHeaderProps {
  onRefresh: () => void
  isLoading: boolean
  tagCounts?: Record<string, number>
}

export function GridHeader({ onRefresh, isLoading, tagCounts = {} }: GridHeaderProps) {
  return (
    <>
      <h1 className="sr-only">Installed</h1>
      <LibraryFilterBar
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

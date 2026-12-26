import { LibraryFilterBar } from './library-filter-bar'
import { RefreshButton } from './refresh-button'
import { PageHeader } from '@/components/page-header'

interface GridHeaderProps {
  onRefresh: () => void
  isLoading: boolean
  /** How many wallpapers the filters leave; undefined until the library is read. */
  count?: number
  tagCounts?: Record<string, number>
}

export function GridHeader({ onRefresh, isLoading, count, tagCounts = {} }: GridHeaderProps) {
  return (
    <PageHeader
      title="Installed"
      action={<RefreshButton onClick={onRefresh} isLoading={isLoading} />}
    >
      <LibraryFilterBar count={count} tagCounts={tagCounts} />
    </PageHeader>
  )
}

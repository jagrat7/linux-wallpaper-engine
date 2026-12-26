import { useState } from 'react'

import { FilterBar } from '@/components/filter-bar'
import { SortMenu } from '@/components/sort-menu'
import { WALLPAPER_COLORS } from '@wallpaperx/contracts/color'
import type { FilterField } from '@wallpaperx/contracts/remote'
import { SORT_OPTIONS, type SortBy } from '@wallpaperx/contracts/sort'
import { AGE_RATING_OPTIONS, WALLPAPER_TYPE_OPTIONS } from '@wallpaperx/contracts/wallpaper'

import type { DemoMeta } from '../demo'

export const meta: DemoMeta = {
  title: 'Filter bar',
  components: [],
  custom: { file: 'src/renderer/components/filter-bar.tsx', exports: 'FilterBar' },
}

const FIELDS: FilterField[] = [
  { key: 'type', label: 'Type', multi: true, options: [...WALLPAPER_TYPE_OPTIONS] },
  { key: 'ageRating', label: 'Age rating', multi: true, options: AGE_RATING_OPTIONS },
  { key: 'color', label: 'Colour', options: [...WALLPAPER_COLORS] },
]

export default function FilterBarDemo() {
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState<SortBy>('name')
  const [selected, setSelected] = useState<Record<string, string[]>>({ ageRating: ['g'] })
  return (
    <FilterBar
      scope="installed"
      customColors
      placeholder="Search wallpapers..."
      searchQuery={search}
      setSearchQuery={setSearch}
      fields={FIELDS}
      selected={selected}
      onToggle={({ key, multi }, value) =>
        setSelected((previous) => {
          const current = previous[key] ?? []
          if (current.includes(value))
            return { ...previous, [key]: current.filter((item) => item !== value) }
          return { ...previous, [key]: multi ? [...current, value] : [value] }
        })
      }
      onClear={() => setSelected({})}
      sort={<SortMenu options={SORT_OPTIONS} value={sort} onChange={setSort} />}
    />
  )
}

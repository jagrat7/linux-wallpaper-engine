import type { WallpaperProperty } from '@wallpaperx/contracts/wallpaper'
import { ChevronRight } from 'lucide-react'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { propertySections } from '@/lib/property-list'
import { propertyWords } from '@/lib/property-text'
import { cleanLabel } from '@/lib/utils'
import { PropertyEntry } from './property-entry'

interface PropertyListProps {
  properties: readonly WallpaperProperty[]
  /** What the user set, by property name; the wallpaper's own values are left out. */
  values: Record<string, string> | undefined
  /** Sets a property, or puts the wallpaper's own value back. */
  onChange: (name: string, value: string | undefined) => void
}

/** A wallpaper's settings as its user sees them: grouped, laid out, and only those that apply now. */
export function PropertyList({ properties, values, onChange }: PropertyListProps) {
  return (
    <div className="space-y-1">
      {propertySections(properties, values).map(({ heading, properties: shown }, index) => {
        const entries = shown.map((property) => (
          <PropertyEntry
            key={property.name}
            property={property}
            value={values?.[property.name]}
            onChange={onChange}
          />
        ))
        if (!heading) return <div key={index}>{entries}</div>
        return (
          <Collapsible key={heading.name}>
            <CollapsibleTrigger className="group hover:bg-accent/50 flex w-full items-center gap-2 rounded-md px-4 py-3 text-left text-sm font-medium">
              <ChevronRight className="text-muted-foreground size-4 shrink-0 transition-transform group-data-[state=open]:rotate-90" />
              <span className="min-w-0">
                {propertyWords(cleanLabel(heading.text, heading.name))}
              </span>
            </CollapsibleTrigger>
            <CollapsibleContent className="border-border ml-4 border-l pl-1">
              {entries}
            </CollapsibleContent>
          </Collapsible>
        )
      })}
    </div>
  )
}

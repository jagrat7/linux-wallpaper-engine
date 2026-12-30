import { useAtomSet } from '@effect/atom-react'
import { ExternalLink, PencilOff } from 'lucide-react'
import type { MakerDocument } from '@wallpaperx/contracts/maker'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/components/ui/popover'
import { documentLimits, sourceLine, type LayerPart } from '@/lib/maker'
import { rpcMutation } from '@/lib/rpc'
import { workshopItemUrl } from '@/lib/wallpaper-source'

const openExternalAtom = rpcMutation('window.openExternal')

/** Whose wallpaper a project is a copy of, and all that can't be edited in it. */
export function SourceNotice({
  document,
  pick,
}: {
  document: MakerDocument
  pick: (id: number, part?: LayerPart) => void
}) {
  const openExternal = useAtomSet(openExternalAtom)
  const { source } = document
  if (!source) return null
  const { workshopId } = source
  const items = documentLimits(document)
  const line = sourceLine(source)
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          size="xs"
          variant="ghost"
          className="text-muted-foreground min-w-0 shrink font-normal"
          title={line}
        >
          <span className="truncate">{line}</span>
          {items.length + source.limits.length > 0 && (
            <PencilOff aria-label="Parts can’t be edited" />
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-96 space-y-3 text-sm">
        <div className="space-y-1">
          <PopoverTitle>{line}</PopoverTitle>
          <p className="text-muted-foreground text-xs">
            {workshopId
              ? 'This is someone’s published work. The Workshop item stays as it is, and only this copy changes.'
              : 'The original project stays as it is, and only this copy changes.'}
          </p>
          {workshopId && (
            <Button
              variant="link"
              size="xs"
              className="h-auto p-0 has-[>svg]:px-0"
              onClick={() => openExternal({ url: workshopItemUrl(workshopId) })}
            >
              Open its Workshop page
              <ExternalLink />
            </Button>
          )}
        </div>
        {items.length + source.limits.length === 0 ? (
          <p className="text-muted-foreground text-xs">Everything in it can be edited here.</p>
        ) : (
          <div className="space-y-1.5">
            <p className="text-xs font-medium">Can’t be edited here, and kept as it came</p>
            <ul className="scrollbar-styled -mx-2 max-h-72 space-y-1 overflow-y-auto px-2 text-xs">
              {source.limits.map((limit) => (
                <li key={limit} className="text-muted-foreground">
                  {limit}
                </li>
              ))}
              {items.map(({ id, part, title, limits }) => (
                <li key={`${id}:${part}`}>
                  <button
                    type="button"
                    className="group/part hover:bg-accent/50 focus-visible:ring-ring/50 -mx-1 block w-full rounded-sm px-1 py-0.5 text-left outline-none focus-visible:ring-2"
                    onClick={() => pick(id, part ?? 'settings')}
                  >
                    <span className="block truncate">{title}</span>
                    <span className="text-muted-foreground group-hover/part:text-foreground block">
                      {limits.join(' ')}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}

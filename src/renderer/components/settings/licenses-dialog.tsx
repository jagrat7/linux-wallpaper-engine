import { useState } from 'react'
import { ChevronDown, ExternalLink, Loader2, Scale } from 'lucide-react'
import { useAtomSet, useAtomValue } from '@effect/atom-react'
import { Effect } from 'effect'
import { AsyncResult, Atom } from 'effect/reactivity'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { SettingRowArrow } from '@/components/settings/controls/setting-row-arrow'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { dataOf, rpcMutation } from '@/lib/rpc'
import { cn } from '@/lib/utils'

const openExternalAtom = rpcMutation('window.openExternal')
// Its own chunk, loaded the first time the dialog opens
const licensesAtom = Atom.make(
  Effect.promise(() => import('virtual:licenses').then((module) => module.default)),
).pipe(Atom.keepAlive)
const closedAtom = Atom.make(AsyncResult.initial<Atom.Success<typeof licensesAtom>>())

export function LicensesDialog() {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [expanded, setExpanded] = useState<string | null>(null)
  const openExternal = useAtomSet(openExternalAtom)
  const licenses = useAtomValue(open ? licensesAtom : closedAtom, dataOf)

  const query = search.trim().toLowerCase()
  const shown = licenses?.filter(
    ({ name, license }) =>
      !query || name.toLowerCase().includes(query) || license.toLowerCase().includes(query),
  )

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <SettingRowArrow aria-label="Open source licenses" />
      </DialogTrigger>
      <DialogContent className="flex max-h-[80vh] w-[90vw] max-w-2xl flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Scale className="size-5" />
            Open source licenses
          </DialogTitle>
          <DialogDescription>
            {licenses ? `${licenses.length} packages` : 'Packages'} this app is built with.
            Chromium's licenses ship next to the app in LICENSES.chromium.html.
          </DialogDescription>
        </DialogHeader>

        <Input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search packages or licenses"
          aria-label="Search packages or licenses"
        />

        <div className="border-border scrollbar-styled divide-border min-h-0 flex-1 divide-y overflow-y-auto rounded-md border">
          {!shown ? (
            <div className="text-muted-foreground flex justify-center py-8">
              <Loader2 className="size-5 animate-spin" />
            </div>
          ) : shown.length === 0 ? (
            <p className="text-muted-foreground py-8 text-center text-sm">No matching packages</p>
          ) : (
            shown.map(({ name, version, license, text, url }) => {
              const id = `${name}@${version}`
              const isExpanded = expanded === id
              return (
                <div key={id}>
                  <button
                    type="button"
                    aria-expanded={isExpanded}
                    onClick={() => setExpanded(isExpanded ? null : id)}
                    className="group/package hover:bg-accent/50 flex w-full items-center gap-2 px-3 py-2 text-left text-sm transition-colors"
                  >
                    <span className="min-w-0 flex-1 truncate">
                      {name}{' '}
                      <span className="text-muted-foreground group-hover/package:text-foreground">
                        {version}
                      </span>
                    </span>
                    <span className="text-muted-foreground group-hover/package:text-foreground shrink-0 text-xs">
                      {license}
                    </span>
                    <ChevronDown
                      className={cn(
                        'text-muted-foreground size-3.5 shrink-0 transition-transform',
                        isExpanded && 'rotate-180',
                      )}
                    />
                  </button>
                  {isExpanded && (
                    <div className="bg-muted/30 space-y-2 px-3 py-2">
                      {url && (
                        <Button
                          variant="link"
                          size="xs"
                          onClick={() => openExternal({ url })}
                          className="h-auto px-0"
                        >
                          <ExternalLink />
                          {url}
                        </Button>
                      )}
                      <pre className="text-muted-foreground font-mono text-xs break-words whitespace-pre-wrap">
                        {text ?? `Licensed under ${license}. The package ships no license file.`}
                      </pre>
                    </div>
                  )}
                </div>
              )
            })
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

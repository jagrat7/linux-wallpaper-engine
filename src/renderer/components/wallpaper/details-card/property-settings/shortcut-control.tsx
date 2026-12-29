import { useState } from 'react'
import { useAtomSet } from '@effect/atom-react'
import type { UserShortcut } from '@wallpaperx/contracts/wallpaper'
import { SelectControl } from '@/components/settings/controls/select-control'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { readShortcut } from '@/lib/property-list'
import { rpcMutation } from '@/lib/rpc'

const choosePathAtom = rpcMutation('window.choosePath')
const iconAtom = rpcMutation('wallpaper.getShortcutIcon')

const KINDS = [
  { value: 'file', label: 'File or app' },
  { value: 'directory', label: 'Folder' },
  { value: 'web', label: 'Website' },
  { value: 'cmd', label: 'Command' },
] as const

const PLACEHOLDERS: Record<UserShortcut['type'], string> = {
  file: '/usr/share/applications/steam.desktop',
  directory: '/home/you/Pictures',
  web: 'https://example.com',
  cmd: 'playerctl play-pause',
}

const webAddress = (address: string) =>
  /^(https?|steam):\/\//i.test(address) ? address : `https://${address}`

const EMPTY: UserShortcut = { type: 'file', path: '' }

/**
 * Assigns what a click in the scene opens. Only this dialog does, so a wallpaper cannot say what
 * runs on the user's computer.
 */
export function ShortcutControl({
  name,
  value,
  onChange,
}: {
  name: string
  value: string
  onChange: (value: string) => void
}) {
  const assigned = readShortcut(value)
  // The shortcut being edited while the dialog is open
  const [draft, setDraft] = useState<UserShortcut | null>(null)
  const choosePath = useAtomSet(choosePathAtom, { mode: 'promise' })
  const findIcon = useAtomSet(iconAtom, { mode: 'promise' })
  const { type, path, arguments: args = '' } = draft ?? EMPTY
  const local = type === 'file' || type === 'directory'
  const valid = local ? path.startsWith('/') : path.trim() !== ''

  const assign = async () => {
    const target = type === 'web' ? webAddress(path.trim()) : path.trim()
    const icon = local ? await findIcon({ path: target }).catch(() => null) : null
    const shortcut: UserShortcut = {
      type,
      path: target,
      ...(type === 'file' && args.trim() && { arguments: args.trim() }),
      ...(icon && { icon }),
    }
    onChange(JSON.stringify(shortcut))
    setDraft(null)
  }

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        className="max-w-28"
        title={assigned?.path}
        aria-label={`${name}: ${assigned ? assigned.path : 'assign what it opens'}`}
        onClick={() => setDraft(assigned ?? EMPTY)}
      >
        <span className="min-w-0 truncate">
          {assigned
            ? assigned.type === 'web' || assigned.type === 'cmd'
              ? assigned.path
              : assigned.path.split('/').at(-1)
            : 'Assign'}
        </span>
      </Button>
      <Dialog open={draft !== null} onOpenChange={(open) => !open && setDraft(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{name}</DialogTitle>
            <DialogDescription>
              Opens when you click its place in the wallpaper. Only you can choose what it opens.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <Label id="shortcut-type">Opens</Label>
              <SelectControl
                options={KINDS}
                value={type}
                labelledBy="shortcut-type"
                onChange={(next) => setDraft({ type: next, path: '' })}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="shortcut-path">
                {type === 'web' ? 'Address' : type === 'cmd' ? 'Command' : 'Path'}
              </Label>
              <div className="flex gap-2">
                <Input
                  id="shortcut-path"
                  value={path}
                  placeholder={PLACEHOLDERS[type]}
                  onChange={(event) => setDraft({ ...(draft ?? EMPTY), path: event.target.value })}
                />
                {local && (
                  <Button
                    variant="outline"
                    onClick={async () => {
                      const chosen = await choosePath(
                        type === 'directory'
                          ? {}
                          : { files: { name: 'All files', extensions: ['*'] } },
                      )
                      if (chosen.path) setDraft({ ...(draft ?? EMPTY), path: chosen.path })
                    }}
                  >
                    Browse
                  </Button>
                )}
              </div>
            </div>
            {type === 'file' && (
              <div className="space-y-2">
                <Label htmlFor="shortcut-arguments">Arguments (optional)</Label>
                <Input
                  id="shortcut-arguments"
                  value={args}
                  onChange={(event) =>
                    setDraft({ ...(draft ?? EMPTY), arguments: event.target.value })
                  }
                />
              </div>
            )}
          </div>
          <DialogFooter>
            {assigned && (
              <Button
                variant="ghost"
                className="sm:mr-auto"
                onClick={() => {
                  onChange('')
                  setDraft(null)
                }}
              >
                Remove
              </Button>
            )}
            <Button variant="outline" onClick={() => setDraft(null)}>
              Cancel
            </Button>
            <Button disabled={!valid} onClick={() => void assign()}>
              Assign
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

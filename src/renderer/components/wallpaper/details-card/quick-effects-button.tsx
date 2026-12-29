import { useState } from 'react'
import { useAtomSet, useAtomValue } from '@effect/atom-react'
import { Loader2, WandSparkles } from 'lucide-react'
import type { MakerAction, MakerProject } from '@wallpaperx/contracts/maker'
import type { Wallpaper } from '@/components/wallpaper/wallpaper-card'
import { QuickEffectsDialog } from '@/components/maker/quick-effects-dialog'
import { Button } from '@/components/ui/button'
import { takesQuickEffects } from '@/lib/maker-quick'
import { isElectronRenderer } from '@/lib/platform'
import { call, dataOf, invalidateAtom, rpcCalls, rpcQuery, useAtomCall } from '@/lib/rpc'

type Create = Extract<MakerAction, { kind: 'create' }>
const createCalls = rpcCalls((action: Create) => call('maker.mutate', action))
// The picture the library shows, drawn again with the effects
const drawCalls = rpcCalls((id: string) => call('maker.render', { id }))

/**
 * Puts quick effects on a still picture from the library, as a wallpaper of its own beside it, or
 * changes those of one made that way.
 */
export function QuickEffectsButton({ wallpaper }: { wallpaper: Wallpaper }) {
  const snapshot = useAtomValue(rpcQuery('maker.snapshot'), dataOf)
  const refresh = useAtomSet(invalidateAtom, { mode: 'promise' })
  const create = useAtomCall(createCalls)
  const draw = useAtomCall(drawCalls)
  const [open, setOpen] = useState<{ project: MakerProject; fresh: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (!snapshot?.install) return null
  const own = snapshot.projects.find(({ path }) => path === wallpaper.path)
  const usable = own
    ? takesQuickEffects(own.document)
    : wallpaper.kind === 'image' && /\.(png|jpe?g)$/i.test(wallpaper.path)
  if (!usable) return null

  const start = async () => {
    setError(null)
    if (own) return setOpen({ project: own, fresh: false })
    setBusy(true)
    try {
      const { title, path } = wallpaper
      const result = await create({ kind: 'create', title, picture: path })
      if (!result.success) throw new Error(result.error)
      if (result.project) setOpen({ project: result.project, fresh: true })
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The picture could not be opened')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mt-2">
      <Button variant="outline" className="w-full" disabled={busy} onClick={() => void start()}>
        {busy ? <Loader2 className="animate-spin" /> : <WandSparkles />}
        Quick effects
      </Button>
      {error && (
        <p role="alert" className="text-destructive mt-1 text-xs">
          {error}
        </p>
      )}
      {open && (
        <QuickEffectsDialog
          project={open.project}
          fresh={open.fresh}
          install={snapshot.install}
          canPreview={snapshot.canStream && isElectronRenderer()}
          onClose={async (saved) => {
            setOpen(null)
            if (saved) await draw(open.project.id).catch(() => undefined)
            await refresh(['maker.snapshot', 'wallpaper.getWallpapers'])
          }}
        />
      )}
    </div>
  )
}

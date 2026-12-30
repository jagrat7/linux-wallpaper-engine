import { useCallback, useState } from 'react'
import { type Wallpaper } from '../wallpaper-card'
import { WallpaperSettings } from './wallpaper-settings'
import { useAtomSet } from '@effect/atom-react'
import { ExternalLink, Paintbrush } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { LoadingButton } from '@/components/loading-button'
import { rpcMutation } from '@/lib/rpc'
import { DisplaySetting } from './display-setting'
import { QuickEffectsButton } from './quick-effects-button'
import { CompatibilitySection } from './compatibility-section'
import { wallpaperKey } from '@wallpaperx/wallpaper-key'
import { UnsubscribeButton } from '@/components/workshop/unsubscribe-button'
import { addUnsubscribedWorkshopIdAtom } from '@/contexts/atoms/workshop-atoms'
import { useCreateProject } from '@/hooks/use-create-project'
import { canOpenWallpaper, wallpaperSource } from '@/lib/wallpaper-source'
import { cn, formatFileSize } from '@/lib/utils'
import { WallpaperTags } from './wallpaper-tags'
import type { WallpaperActions } from '@/hooks/use-wallpaper-actions'
import { KIND_CAPABILITIES, WALLPAPER_TYPE_OPTIONS } from '@wallpaperx/contracts/wallpaper'

const removeAtom = rpcMutation('wallpaper.remove')
const removeDownloadAtom = rpcMutation('remote.mutate', { invalidates: ['remote.status'] })
const openExternalAtom = rpcMutation('window.openExternal')

/** The side the panel slides out from, which is where the picture is. */
const SLIDES = {
  left: '[--from:inset(0_100%_0_0)]',
  right: '[--from:inset(0_0_0_100%)]',
  above: '[--from:inset(0_0_100%_0)]',
}

interface WallpaperDetailsProps {
  wallpaper: Wallpaper
  actions: WallpaperActions
  /** It is gone from the library, which is all the page shows. */
  onUnsubscribe?: () => void
  from: keyof typeof SLIDES
}

/** The settings of the open wallpaper, under its name; until it is on disk, only what is known about it. */
export function WallpaperDetails({
  wallpaper,
  actions,
  onUnsubscribe,
  from,
}: WallpaperDetailsProps) {
  const [isUnsubscribing, setIsUnsubscribing] = useState(false)
  const workshopId = wallpaper.workshopId ?? wallpaper.id
  const { remote } = actions
  const { path } = actions.stateOf(wallpaper)
  // A catalog's own entry does not know where the download is
  const onDisk = path ? { ...wallpaper, path } : null
  const canUnsubscribe = remote ? onDisk !== null : !!wallpaper.workshopId
  const addUnsubscribedWorkshopId = useAtomSet(addUnsubscribedWorkshopIdAtom)
  const remove = useAtomSet(removeAtom, { mode: 'promise' })
  const removeDownload = useAtomSet(removeDownloadAtom, { mode: 'promise' })

  const { start, creating } = useCreateProject()

  const capabilities = KIND_CAPABILITIES[wallpaper.kind]
  const openExternal = useAtomSet(openExternalAtom)
  const { detail } = wallpaperSource(wallpaper)
  const { width, height, label } = wallpaper.resolution
  const facts = [
    WALLPAPER_TYPE_OPTIONS.find(({ value }) => value === wallpaper.type)?.label,
    label ?? (width > 0 && height > 0 ? `${width}x${height}` : null),
    wallpaper.fileSize > 0 ? formatFileSize(wallpaper.fileSize) : null,
  ].filter(Boolean)
  const { clearError } = actions
  const dismissError = useCallback(() => clearError(wallpaper), [clearError, wallpaper])

  const removeFailed =
    remote && remote !== 'steam'
      ? 'Failed to delete the download.'
      : 'Steam is not connected. Start Steam and log in, then try again.'

  const handleUnsubscribe = async () => {
    if (!canUnsubscribe) return
    setIsUnsubscribing(true)
    dismissError()
    try {
      const result = await (remote
        ? removeDownload({ remote, action: { kind: 'remove', id: wallpaper.id } })
        : remove({ id: wallpaperKey(wallpaper.provider, wallpaper.id) }))

      if (!result.success) {
        actions.fail(wallpaper, result.error ?? removeFailed)
        return
      }

      addUnsubscribedWorkshopId(workshopId)
      if (!remote) onUnsubscribe?.()
    } catch {
      actions.fail(wallpaper, removeFailed)
    } finally {
      setIsUnsubscribing(false)
    }
  }

  const editCopy = async (open: string) => {
    dismissError()
    try {
      await start({ kind: 'create', title: `${wallpaper.title} copy`, open })
    } catch (reason) {
      actions.fail(
        wallpaper,
        reason instanceof Error ? reason.message : 'The wallpaper could not be opened',
      )
    }
  }

  return (
    <section
      id="wallpaper-details"
      aria-label={`${wallpaper.title} settings`}
      className={cn('wallpaper-settings-panel bg-card flex h-full flex-col', SLIDES[from])}
    >
      <header className="flex items-start gap-1 pt-3 pr-2 pl-4">
        <div className="min-w-0 flex-1">
          <h2 dir="auto" title={wallpaper.title} className="truncate text-[15px] font-semibold">
            {wallpaper.title}
          </h2>
          <p className="text-muted-foreground truncate text-[13px]">{facts.join(' · ')}</p>
        </div>
        {canUnsubscribe && (
          <UnsubscribeButton
            label={remote && remote !== 'steam' ? 'Delete download' : undefined}
            onClick={() => void handleUnsubscribe()}
            disabled={isUnsubscribing}
          />
        )}
        {detail?.kind === 'workshop-item' && (
          <Button
            variant="ghost"
            size="icon"
            aria-label="Open its Workshop page"
            title="Open its Workshop page"
            onClick={() => openExternal({ url: detail.url })}
          >
            <ExternalLink />
          </Button>
        )}
      </header>
      <div className="scrollbar-styled min-h-0 flex-1 overflow-y-auto pt-1 pr-1 pb-3 [&_[data-slot=setting-row]]:py-2">
        {onDisk && <DisplaySetting path={onDisk.path} />}
        {onDisk && capabilities.overrides.length > 0 && (
          <WallpaperSettings wallpaper={onDisk} bare />
        )}
        <div className="px-4">
          {onDisk && capabilities.compatibility && (
            <CompatibilitySection wallpaperId={wallpaperKey(wallpaper.provider, wallpaper.id)} />
          )}
          {onDisk && canOpenWallpaper(onDisk) && (
            <LoadingButton
              variant="outline"
              size="sm"
              className="mt-4 w-full"
              isLoading={creating}
              loadingText="Opening…"
              onClick={() => void editCopy(onDisk.path)}
            >
              <Paintbrush />
              Edit a copy in Create
            </LoadingButton>
          )}
          {onDisk && <QuickEffectsButton key={onDisk.path} wallpaper={onDisk} />}
          {wallpaper.author !== 'Unknown' && (
            <p className="text-muted-foreground mt-4 text-sm">by {wallpaper.author}</p>
          )}
          <WallpaperTags tags={wallpaper.tags} />
        </div>
      </div>
    </section>
  )
}

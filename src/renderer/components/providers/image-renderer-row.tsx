import { useMutation } from '@tanstack/react-query'
import { Brush } from 'lucide-react'
import {
  IMAGE_RENDERER_IDS,
  type KindRenderers,
  type RendererOption,
} from '@wallpaperx/contracts/provider'
import { rendererProblem, rendererSetup } from '@wallpaperx/contracts/utils/renderer-setup'
import { SettingRow } from '@/components/settings/controls/setting-row-overlay'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { invalidate, rpcMutation } from '@/lib/rpc'
import { cn } from '@/lib/utils'
import { ProviderSetupAction } from './provider-setup-action'

const AUTOMATIC = 'auto'

/** A word on why an option in the menu cannot draw, if it cannot. */
const optionNote = (option: RendererOption) => {
  if (option.works) return undefined
  if (option.blocked) return "can't run here"
  return option.installed ? 'broken' : 'not installed'
}

/**
 * The last row of Settings → Providers: which renderer draws the image providers'
 * wallpapers (Automatic, swaybg or awww), what is wrong with it, and Install,
 * Reinstall or Cancel while its backend needs work. See docs/adr/0013-pick-the-image-renderer.md.
 */
export function ImageRendererRow({ renderers }: { renderers: KindRenderers }) {
  const { options, chosen, active, fallback } = renderers
  const choose = useMutation({
    ...rpcMutation('settings.update'),
    onSettled: () => {
      void invalidate('settings.get')
      void invalidate('wallpaper.getWallpapers')
    },
  })
  // Any image provider installs a renderer's backend; local is always there
  const install = useMutation({
    ...rpcMutation('provider.mutate'),
    onSettled: () => void invalidate('wallpaper.getWallpapers'),
  })

  const label = (id: string) => options.find((option) => option.id === id)?.backend.label ?? id
  const shown = options.find((option) => option.id === (chosen ?? active))
  const setup = shown && rendererSetup(shown)
  const refused = install.data && !install.data.success ? install.data.error : undefined
  const problem =
    refused ?? (setup?.kind === 'installing' ? undefined : shown && rendererProblem(shown))
  const line = fallback ?? problem ?? shown?.warning
  const reason = setup?.kind === 'manual' ? setup.reason : undefined

  return (
    <SettingRow
      className="gap-4 py-1.5"
      label={
        <span className="flex min-w-0 items-center gap-2">
          <Brush className="text-muted-foreground size-4 shrink-0" aria-hidden />
          <span className="shrink-0">Image renderer</span>
          {line && (
            <span
              className={cn(
                'min-w-0 truncate text-xs',
                line === problem ? 'text-destructive' : 'text-warning',
              )}
              title={reason ? `${line} · ${reason}` : line}
            >
              {line}
              {reason && <span className="text-muted-foreground"> · {reason}</span>}
            </span>
          )}
        </span>
      }
    >
      {shown && setup && setup.kind !== 'ready' && setup.kind !== 'blocked' && (
        <ProviderSetupAction
          setup={setup}
          pending={install.isPending}
          onAction={(kind) =>
            install.mutate({ provider: 'local', action: { kind, renderer: shown.id } })
          }
        />
      )}
      <Select
        value={chosen ?? AUTOMATIC}
        disabled={choose.isPending}
        onValueChange={(value) =>
          choose.mutate({ imageRenderer: IMAGE_RENDERER_IDS.find((id) => id === value) ?? null })
        }
      >
        <SelectTrigger size="sm" aria-label="Image renderer" className="max-w-48">
          <span className="min-w-0 truncate">
            <SelectValue>{chosen ? label(chosen) : `Automatic · ${label(active)}`}</SelectValue>
          </span>
        </SelectTrigger>
        <SelectContent position="popper" align="end">
          <SelectItem value={AUTOMATIC}>Automatic</SelectItem>
          {options.map((option) => {
            const note = optionNote(option)
            return (
              <SelectItem key={option.id} value={option.id}>
                <span>
                  {option.backend.label}
                  {note && <span className="text-muted-foreground"> · {note}</span>}
                </span>
              </SelectItem>
            )
          })}
        </SelectContent>
      </Select>
    </SettingRow>
  )
}

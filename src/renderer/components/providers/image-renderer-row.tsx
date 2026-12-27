import { useAtom } from '@effect/atom-react'
import { AsyncResult } from 'effect/reactivity'
import {
  IMAGE_RENDERER_IDS,
  type KindRenderers,
  type RendererOption,
} from '@wallpaperx/contracts/provider'
import { hostProgramOrigin } from '@wallpaperx/provider-setup/provider-state'
import { rendererProblem, rendererSetup } from '@wallpaperx/provider-setup/renderer-setup'
import { SettingRow } from '@/components/settings/controls/setting-row-overlay'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { rpcMutation } from '@/lib/rpc'
import { cn } from '@/lib/utils'
import { ProviderSetupAction } from './provider-setup-action'

const AUTOMATIC = 'auto'

/** Where each option in the menu stands: its version and source when it works, else a word on why not. */
const optionState = (option: RendererOption) => {
  if (option.works) return hostProgramOrigin(option)
  if (option.blocked) return "can't run here"
  if (option.installed && option.broken) return 'broken'
  if (option.installed && option.unusable) return 'too old'
  return 'not installed'
}

const chooseAtom = rpcMutation('settings.update', {
  invalidates: ['settings.get', 'wallpaper.getWallpapers'],
})
// Any image provider installs a renderer's host program; local is always there
const installAtom = rpcMutation('provider.mutate', { invalidates: ['wallpaper.getWallpapers'] })

/**
 * The renderer row in the Configure dialog of Wallhaven, dharmx, bjarneo and Local
 * folders, which share it: which renderer draws their wallpapers (Automatic, swaybg
 * or awww), each one's version and source, what is wrong, what else draws the
 * background, and Install, Reinstall, Update or Cancel while its host program needs work. See docs/adr/0013-pick-the-image-renderer.md.
 */
export function ImageRendererRow({ renderers }: { renderers: KindRenderers }) {
  const { options, chosen, active, fallback } = renderers
  const [choice, choose] = useAtom(chooseAtom)
  const [install, startInstall] = useAtom(installAtom)

  const label = (id: string) => options.find((option) => option.id === id)?.hostProgram.label ?? id
  const shown = options.find((option) => option.id === (chosen ?? active))
  const setup = shown && rendererSetup(shown)
  const refused =
    AsyncResult.isSuccess(install) && !install.waiting && !install.value.success
      ? install.value.error
      : undefined
  const problem =
    refused ?? (setup?.kind === 'installing' ? undefined : shown && rendererProblem(shown))
  const line = fallback ?? problem
  const warning = options.find((option) => option.id === active)?.warning
  const reason = setup?.kind === 'manual' ? setup.reason : undefined

  return (
    <SettingRow
      className="gap-4"
      label={
        <span className="flex min-w-0 flex-col gap-0.5">
          <span>Renderer</span>
          {line && (
            <span className={cn('text-xs', line === problem ? 'text-destructive' : 'text-warning')}>
              {line}
              {reason && <span className="text-muted-foreground"> · {reason}</span>}
            </span>
          )}
          {warning && <span className="text-warning text-xs">{warning}</span>}
        </span>
      }
    >
      {shown && setup && setup.kind !== 'ready' && setup.kind !== 'blocked' && (
        <ProviderSetupAction
          setup={setup}
          pending={install.waiting}
          onAction={(kind) =>
            startInstall({ provider: 'local', action: { kind, renderer: shown.id } })
          }
        />
      )}
      <Select
        value={chosen ?? AUTOMATIC}
        disabled={choice.waiting}
        onValueChange={(value) =>
          choose({ imageRenderer: IMAGE_RENDERER_IDS.find((id) => id === value) ?? null })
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
            const note = optionState(option)
            return (
              <SelectItem key={option.id} value={option.id}>
                <span>
                  {option.hostProgram.label}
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

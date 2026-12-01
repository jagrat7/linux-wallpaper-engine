import type { BackendAction, RendererOption } from '@wallpaperx/contracts/provider'
import { rendererProblem, rendererSetup } from '@wallpaperx/contracts/utils/renderer-setup'
import { ProviderSetupAction } from '@/components/providers/provider-setup-action'
import { SettingRow } from '@/components/settings/controls/setting-row-overlay'
import { Badge } from '@/components/ui/badge'
import { Label } from '@/components/ui/label'
import { RadioGroupItem } from '@/components/ui/radio-group'
import { cn } from '@/lib/utils'

/**
 * One image renderer to pick: its radio, whether it draws now, why it cannot,
 * and Install, Reinstall or its docs when its backend needs work.
 */
export function ImageRendererOption({
  option,
  active,
  fallback,
  pending,
  onAction,
}: {
  option: RendererOption
  /** It draws images now. */
  active: boolean
  /** Why the chosen renderer is not the one drawing, shown on the chosen one. */
  fallback?: string
  pending: boolean
  onAction: (kind: BackendAction['kind']) => void
}) {
  const setup = rendererSetup(option)
  const problem = fallback ?? rendererProblem(option)
  const id = `image-renderer-${option.id}`

  return (
    <SettingRow
      label={
        <span className="flex flex-col gap-0.5">
          <span className="flex items-center gap-2">
            <RadioGroupItem value={option.id} id={id} />
            <Label htmlFor={id} className="font-normal">
              {option.backend.label}
            </Label>
            {active && <Badge variant="secondary">In use</Badge>}
          </span>
          {problem && (
            <span className={cn('pl-6 text-xs', fallback ? 'text-warning' : 'text-destructive')}>
              {problem}
            </span>
          )}
          {option.warning && <span className="text-warning pl-6 text-xs">{option.warning}</span>}
        </span>
      }
    >
      {setup.kind !== 'ready' && setup.kind !== 'blocked' && (
        <ProviderSetupAction setup={setup} pending={pending} onAction={onAction} />
      )}
    </SettingRow>
  )
}

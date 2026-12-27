import { useAtom } from '@effect/atom-react'
import { AsyncResult, Atom } from 'effect/reactivity'
import {
  providerDescriptor,
  type ProviderId,
  type ProviderSnapshot,
} from '@wallpaperx/contracts/provider'
import { providerProblem, providerSetup } from '@wallpaperx/provider-setup/provider-state'
import { SettingRow } from '@/components/settings/controls/setting-row-overlay'
import { Badge } from '@/components/ui/badge'
import { rpcMutation } from '@/lib/rpc'
import { cn } from '@/lib/utils'
import { ProviderConfigureDialog } from './provider-configure-dialog'
import { ProviderIcon } from './provider-icon'
import { ProviderInstallProgress } from './provider-install-progress'
import { ProviderSetupAction } from './provider-setup-action'

// Each row's own install, so one row's pending install leaves the others' buttons alone
const providerMutationAtom = Atom.family((_provider: ProviderId) =>
  rpcMutation('provider.mutate', { invalidates: ['wallpaper.getWallpapers'] }),
)

/**
 * One provider in Settings → Providers: its wallpaper count, what is broken, and its
 * one button: the arrow to Configure, or Install / Reinstall / Cancel while its host program needs work.
 */
export function ProviderRow({ snapshot }: { snapshot: ProviderSnapshot }) {
  const { label } = providerDescriptor(snapshot.id)
  const setup = providerSetup(snapshot)
  const ready = setup?.kind === 'configure'
  const [mutation, mutate] = useAtom(providerMutationAtom(snapshot.id))

  const refused =
    AsyncResult.isSuccess(mutation) && !mutation.waiting && !mutation.value.success
      ? mutation.value.error
      : undefined
  // A failed attempt at what the button offers now; a broken host program after a failed install says why it is broken instead
  const failed =
    (setup?.kind === 'install' || setup?.kind === 'reinstall') &&
    setup.last?.state === 'failed' &&
    setup.last.kind === setup.kind
      ? setup.last.error
      : undefined
  const problem =
    refused ?? (setup?.kind === 'installing' ? undefined : (failed ?? providerProblem(snapshot)))
  const reason = setup?.kind === 'manual' ? setup.reason : undefined

  return (
    <SettingRow
      disabled={!setup}
      className="gap-4"
      label={
        <span className={cn('flex items-center gap-2.5', !ready && 'py-1.5')}>
          <ProviderIcon id={snapshot.id} className="text-muted-foreground size-4 shrink-0" />
          <span className="min-w-0">
            {label}
            {setup?.kind === 'installing' && <ProviderInstallProgress install={setup.install} />}
            {problem && (
              <span
                className={cn(
                  'line-clamp-2 text-xs break-words',
                  ready ? 'text-muted-foreground' : 'text-destructive',
                )}
                title={reason ? `${problem} · ${reason}` : problem}
              >
                {problem}
                {reason && <span className="text-muted-foreground"> · {reason}</span>}
              </span>
            )}
          </span>
        </span>
      }
    >
      {ready && !!snapshot.built?.wallpaperCount && (
        <span
          className="text-muted-foreground text-sm tabular-nums"
          title={`${snapshot.built.wallpaperCount} wallpapers`}
        >
          {snapshot.built.wallpaperCount}
        </span>
      )}
      {!setup && <Badge variant="secondary">Coming soon</Badge>}
      {ready && <ProviderConfigureDialog snapshot={snapshot} />}
      {setup && setup.kind !== 'configure' && (
        <ProviderSetupAction
          setup={setup}
          showProgress={false}
          pending={mutation.waiting}
          onAction={(kind) => mutate({ provider: snapshot.id, action: { kind } })}
        />
      )}
    </SettingRow>
  )
}

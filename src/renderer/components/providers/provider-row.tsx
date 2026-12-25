import { useAtom } from '@effect/atom-react'
import { AsyncResult, Atom } from 'effect/reactivity'
import { Layers } from 'lucide-react'
import {
  providerDescriptor,
  type ProviderId,
  type ProviderSnapshot,
} from '@wallpaperx/contracts/provider'
import { providerProblem, providerSetup } from '@wallpaperx/contracts/utils/provider-state'
import { SettingRow } from '@/components/settings/controls/setting-row-overlay'
import { Badge } from '@/components/ui/badge'
import { rpcMutation } from '@/lib/rpc'
import { ProviderConfigureDialog } from './provider-configure-dialog'
import { ProviderIcon } from './provider-icon'
import { ProviderSetupAction } from './provider-setup-action'

// Each row's own install, so one row's pending install leaves the others' buttons alone
const providerMutationAtom = Atom.family((_provider: ProviderId) =>
  rpcMutation('provider.mutate', { invalidates: ['wallpaper.getWallpapers'] }),
)

/**
 * One provider in Settings → Providers: its wallpaper count, what is broken, and
 * its one button: Configure, or Install / Reinstall / Cancel while its backend needs work.
 */
export function ProviderRow({ snapshot }: { snapshot: ProviderSnapshot }) {
  const { label } = providerDescriptor(snapshot.id)
  const setup = providerSetup(snapshot)
  const [mutation, mutate] = useAtom(providerMutationAtom(snapshot.id))

  const refused =
    AsyncResult.isSuccess(mutation) && !mutation.waiting && !mutation.value.success
      ? mutation.value.error
      : undefined
  // A failed attempt at what the button offers now; a broken backend after a failed install says why it is broken instead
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
      className="gap-4 py-1.5"
      label={
        <span className="flex min-w-0 items-center gap-2">
          <ProviderIcon id={snapshot.id} className="text-muted-foreground size-4 shrink-0" />
          <span className="shrink-0">{label}</span>
          {snapshot.built && (
            <span
              className="text-muted-foreground flex shrink-0 items-center gap-1 text-xs tabular-nums"
              title={`${snapshot.built.wallpaperCount} wallpapers`}
            >
              <Layers className="size-3.5" />
              {snapshot.built.wallpaperCount}
            </span>
          )}
          {problem && (
            <span
              className="text-destructive min-w-0 truncate text-xs"
              title={reason ? `${problem} · ${reason}` : problem}
            >
              {problem}
              {reason && <span className="text-muted-foreground"> · {reason}</span>}
            </span>
          )}
        </span>
      }
    >
      {!setup && <Badge variant="secondary">Coming soon</Badge>}
      {setup?.kind === 'configure' && <ProviderConfigureDialog snapshot={snapshot} />}
      {setup && setup.kind !== 'configure' && (
        <ProviderSetupAction
          setup={setup}
          pending={mutation.waiting}
          onAction={(kind) => mutate({ provider: snapshot.id, action: { kind } })}
        />
      )}
    </SettingRow>
  )
}

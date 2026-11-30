import { useMutation } from '@tanstack/react-query'
import { AlertTriangle, Check, ExternalLink } from 'lucide-react'
import { providerDescriptor, type ProviderSnapshot } from '@wallpaperx/contracts/provider'
import { SettingRow } from '@/components/settings/controls/setting-row-overlay'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { rpcMutation } from '@/lib/rpc'
import { ProviderIcon } from './provider-icon'

/** Configure opens what a built provider needs on this machine and whether it has it. */
export function ProviderConfigureDialog({ snapshot }: { snapshot: ProviderSnapshot }) {
  const openExternal = useMutation(rpcMutation('window.openExternal'))
  const descriptor = providerDescriptor(snapshot.id)
  const unavailable = snapshot.built?.status.state === 'unavailable'

  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" className="bg-transparent">
          Configure
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ProviderIcon id={snapshot.id} className="size-5" />
            {descriptor.label}
          </DialogTitle>
          <DialogDescription>{descriptor.description}</DialogDescription>
        </DialogHeader>

        {unavailable && snapshot.built?.status.message && (
          <Alert variant="destructive">
            <AlertTriangle />
            <AlertDescription>{snapshot.built.status.message}</AlertDescription>
          </Alert>
        )}

        <div className="border-border divide-border divide-y rounded-lg border">
          {snapshot.backends.map(({ kind, backend, installed }) =>
            backend ? (
              <SettingRow
                key={kind}
                label={<code className="font-mono text-xs">{backend.label}</code>}
              >
                {installed ? (
                  <Check className="text-success size-4" aria-label="Installed" />
                ) : (
                  <Button
                    variant="outline"
                    size="sm"
                    className="bg-transparent"
                    onClick={() => openExternal.mutate({ url: backend.docsUrl })}
                  >
                    Install
                    <ExternalLink />
                  </Button>
                )}
              </SettingRow>
            ) : null,
          )}
          <SettingRow label="Wallpapers">
            <span className="text-muted-foreground text-sm tabular-nums">
              {snapshot.built?.wallpaperCount ?? 0}
            </span>
          </SettingRow>
        </div>
      </DialogContent>
    </Dialog>
  )
}

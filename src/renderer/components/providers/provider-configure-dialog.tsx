import { AlertTriangle, Check } from 'lucide-react'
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
import { ProviderIcon } from './provider-icon'

/** Configure, for a provider whose backends are set up: what it needs, its wallpaper count, and why it is unavailable. */
export function ProviderConfigureDialog({ snapshot }: { snapshot: ProviderSnapshot }) {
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
          {snapshot.backends.map(({ kind, backend }) =>
            backend ? (
              <SettingRow
                key={kind}
                label={<code className="font-mono text-xs">{backend.label}</code>}
              >
                <Check className="text-success size-4" aria-label="Installed" />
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

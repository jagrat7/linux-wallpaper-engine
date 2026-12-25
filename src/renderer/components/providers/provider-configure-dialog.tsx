import { useAtomValue } from '@effect/atom-react'
import { useNavigate, useSearch } from '@tanstack/react-router'
import { AlertTriangle, Check, Settings2 } from 'lucide-react'
import { providerDescriptor, type ProviderSnapshot } from '@wallpaperx/contracts/provider'
import { backendOrigin } from '@wallpaperx/contracts/utils/provider-state'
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
import { dataOf, rpcQuery } from '@/lib/rpc'
import { ImageRendererRow } from './image-renderer-row'
import { LocalFolderList } from './local-folder-list'
import { ProviderIcon } from './provider-icon'

/**
 * Configure, for a provider whose backends are set up: what it needs, its
 * wallpaper count, why it is unavailable, the folders Local folders reads, and for image providers the renderer they share. Open while Settings' `?configure=` names the provider, so other pages can link to it.
 */
export function ProviderConfigureDialog({ snapshot }: { snapshot: ProviderSnapshot }) {
  const { configure } = useSearch({ from: '/settings' })
  const navigate = useNavigate({ from: '/settings' })
  const data = useAtomValue(rpcQuery('wallpaper.getWallpapers'), dataOf)
  const image = data?.renderers.find((renderers) => renderers.kind === 'image')
  const descriptor = providerDescriptor(snapshot.id)
  const status = snapshot.built?.status
  const problem = status?.state === 'unavailable' ? status.message : undefined
  const hasList = snapshot.id === 'local'

  return (
    <Dialog
      open={configure === snapshot.id}
      onOpenChange={(open) =>
        void navigate({
          search: (search) => ({ ...search, configure: open ? snapshot.id : undefined }),
          replace: true,
        })
      }
    >
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" className="bg-transparent">
          <Settings2 />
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

        {problem && !hasList && (
          <Alert variant="destructive">
            <AlertTriangle />
            <AlertDescription>{problem}</AlertDescription>
          </Alert>
        )}

        {snapshot.id === 'local' && <LocalFolderList problem={problem} />}

        <div className="border-border divide-border divide-y rounded-lg border">
          {snapshot.backends.map((entry) =>
            entry.kind === 'image' && image ? (
              <ImageRendererRow key={entry.kind} renderers={image} />
            ) : entry.backend ? (
              <SettingRow
                key={entry.kind}
                label={<code className="font-mono text-xs">{entry.backend.label}</code>}
              >
                <span className="text-muted-foreground text-xs">{backendOrigin(entry)}</span>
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

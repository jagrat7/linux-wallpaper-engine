import { useNavigate, useSearch } from '@tanstack/react-router'
import { AlertTriangle } from 'lucide-react'
import { providerDescriptor, type ProviderSnapshot } from '@wallpaperx/contracts/provider'
import { SettingRow } from '@/components/settings/controls/setting-row-overlay'
import { SettingRowArrow } from '@/components/settings/controls/setting-row-arrow'
import { Alert, AlertDescription } from '@/components/ui/alert'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { providerProblem } from '@/lib/provider-state'
import { LocalFolderList } from './local-folder-list'
import { ProviderIcon } from './provider-icon'

/**
 * Configure, for one provider: its wallpaper count, why it is unavailable, and
 * the folders Local folders reads. Open while Settings' `?configure=` names the provider, so other pages can link to it.
 */
export function ProviderConfigureDialog({ snapshot }: { snapshot: ProviderSnapshot }) {
  const { configure } = useSearch({ from: '/settings' })
  const navigate = useNavigate({ from: '/settings' })
  const descriptor = providerDescriptor(snapshot.id)
  const problem = providerProblem(snapshot)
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
        <SettingRowArrow aria-label={`Configure ${descriptor.label}`} />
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

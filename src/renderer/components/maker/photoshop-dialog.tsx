import { Image as ImageIcon, Layers, PersonStanding, type LucideIcon } from 'lucide-react'
import type { MakerPhotoshop, MakerPhotoshopMode } from '@wallpaperx/contracts/maker'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import type { PhotoshopPicking } from '@/hooks/use-photoshop'

const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`

const MODES: Record<
  MakerPhotoshopMode,
  { icon: LucideIcon; label: string; detail: (content: MakerPhotoshop) => string }
> = {
  puppet: {
    icon: PersonStanding,
    label: 'Puppet',
    detail: ({ rig }) => `${plural(rig?.joints ?? 0, 'joint')} from the Rig group`,
  },
  layers: {
    icon: Layers,
    label: 'Layers',
    detail: ({ layers }) => plural(layers, 'picture'),
  },
  picture: { icon: ImageIcon, label: 'One picture', detail: () => 'As Photoshop shows it' },
}

interface PhotoshopDialogProps {
  photoshop: PhotoshopPicking
  onPick: (path: string, as: MakerPhotoshopMode, title: string) => void
}

/** Asks what a Photoshop file becomes. */
export function PhotoshopDialog({ photoshop, onPick }: PhotoshopDialogProps) {
  const { picked, close } = photoshop
  const content = picked?.content
  const rig = content?.rig
  const modes: MakerPhotoshopMode[] = [
    ...(rig ? (['puppet'] as const) : []),
    ...(content?.layers ? (['layers'] as const) : []),
    'picture',
  ]
  return (
    <Dialog open={picked !== null} onOpenChange={(open) => !open && close()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add Photoshop file</DialogTitle>
          <DialogDescription>
            {picked?.title}
            {content && `, ${content.width} × ${content.height}`}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-2">
          {content &&
            modes.map((mode) => {
              const { icon: Icon, label, detail } = MODES[mode]
              return (
                <Button
                  key={mode}
                  variant="outline"
                  className="h-auto justify-start gap-3 py-3 text-left"
                  disabled={mode === 'puppet' && Boolean(rig?.blocking.length)}
                  onClick={() => {
                    close()
                    onPick(picked.path, mode, picked.title)
                  }}
                >
                  <Icon className="size-5" />
                  <span className="flex flex-col">
                    {label}
                    <span className="text-muted-foreground text-xs font-normal">
                      {detail(content)}
                    </span>
                  </span>
                </Button>
              )
            })}
        </div>
        {rig && rig.blocking.length > 0 && (
          <ul role="alert" className="text-destructive list-disc space-y-1 pl-4 text-sm">
            {rig.blocking.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        )}
        {rig && rig.warnings.length > 0 && (
          <ul className="text-muted-foreground list-disc space-y-1 pl-4 text-sm">
            {rig.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  )
}

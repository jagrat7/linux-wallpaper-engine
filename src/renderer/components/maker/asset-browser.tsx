import { PresetPreview } from './preset-preview'
import { useState, type ComponentType } from 'react'
import { Clock, Disc3, Grid2X2, List, Music2, Search } from 'lucide-react'
import { type MakerProject } from '@wallpaperx/contracts/maker'
import { CUSTOM_PARTICLES } from '@wallpaperx/contracts/maker-particles'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { IconButton } from '@/components/ui/icon-button'
import { Input } from '@/components/ui/input'
import { MAKER_PARTICLE_OPTIONS, particleNote, type NewLayerKind } from '@/lib/maker'
import { cn } from '@/lib/utils'
import { LAYER_ICONS } from './layer-icons'

export type AddAsset = (kind: NewLayerKind, preset?: string) => void

interface Asset {
  name: string
  category: string
  kind: NewLayerKind
  preset?: string
  description: string
  icon?: ComponentType<{ className?: string }>
}

const assets: Asset[] = [
  {
    category: 'Import',
    name: 'Image',
    kind: 'image',
    description: 'Choose a picture to add at its original size.',
  },
  {
    category: 'Import',
    name: 'Video',
    kind: 'video',
    description: 'Choose an MP4 to play as a picture, which effects then work on.',
  },
  {
    category: 'Import',
    name: 'Puppet or 3D model',
    kind: 'model',
    description: 'Choose a model, scene package or puppet project.',
  },
  {
    category: 'Import',
    name: 'Sound',
    kind: 'sound',
    description: 'Choose an MP3, OGG, WAV or FLAC file.',
  },
  {
    category: 'Utilities',
    name: 'Text',
    kind: 'text',
    description: 'Type a caption and style its font, spacing and outline.',
  },
  {
    category: 'Utilities',
    name: 'Solid color',
    kind: 'solid',
    description: 'Fill a rectangle with a color.',
  },
  {
    category: 'Utilities',
    name: 'Group',
    kind: 'group',
    description: 'Move and animate several layers together.',
  },
  {
    category: 'Utilities',
    name: 'Composition',
    kind: 'composition',
    description: 'Apply effects to a group of layers as one image.',
  },
  {
    category: 'Utilities',
    name: 'Post-processing',
    kind: 'screen',
    description:
      'Apply effects to everything below it, across the screen. Best quality on any screen size.',
  },
  {
    category: 'Utilities',
    name: 'Full composition',
    kind: 'canvas',
    description:
      'Apply effects to everything below it, lined up with the wallpaper. Best for painted masks.',
  },
  {
    category: 'Utilities',
    name: 'Path',
    kind: 'path',
    description: 'Draw a curve and animate layers along it.',
  },
  {
    category: 'Utilities',
    name: 'Light',
    kind: 'light',
    description: 'Light 3D models and lit pictures with a point, spot, directional or tube light.',
  },
  {
    category: 'Utilities',
    name: 'Particle system',
    kind: 'particle',
    preset: CUSTOM_PARTICLES,
    description: 'Build a particle system of your own from a simple one.',
  },
  {
    category: 'Utilities',
    name: 'Camera',
    kind: 'camera',
    description: 'Show the scene from another place, or fly through it along paths.',
  },
  {
    category: 'Presets',
    name: 'Clock',
    kind: 'text',
    icon: Clock,
    preset: 'clock',
    description: 'A local clock with an editable SceneScript on its text.',
  },
  {
    category: 'Presets',
    name: 'Album cover',
    kind: 'solid',
    icon: Disc3,
    preset: 'album',
    description: 'The cover of the music playing, and a plain color without any.',
  },
  {
    category: 'Presets',
    name: 'Song',
    kind: 'text',
    icon: Music2,
    preset: 'song',
    description: 'The title and artist of the music playing, from an editable SceneScript.',
  },
  ...MAKER_PARTICLE_OPTIONS.map((preset): Asset => {
    const [group, name] = preset.label.split(': ')
    return {
      name: name ?? group,
      category: group,
      kind: 'particle',
      preset: preset.id,
      description:
        particleNote(preset.id) ?? 'Add a particle system and adjust its color, speed and size.',
    }
  }),
]

// What is drawn on or over a canvas, which a 3D scene has none of
const FLAT: readonly NewLayerKind[] = ['path', 'screen', 'canvas']

/** Search the same asset catalog in a gallery or compact list. */
export function AssetBrowser({
  cameras,
  project,
  live,
  onAdd,
  onClose,
}: {
  /** The renderer sees a scene through camera layers. */
  cameras: boolean
  project: MakerProject
  live: boolean
  onAdd: AddAsset
  onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const [chosen, setChosen] = useState<Asset>()
  const [list, setList] = useState(false)
  const matches = assets
    .filter(({ kind }) => cameras || kind !== 'camera')
    .filter(({ kind }) => !project.document.space || !FLAT.includes(kind))
    .filter((item) =>
      query
        .trim()
        .toLowerCase()
        .split(/\s+/)
        .every((word) =>
          [item.category, item.name, item.kind, item.description]
            .join(' ')
            .toLowerCase()
            .includes(word),
        ),
    )
  const selected = chosen && matches.includes(chosen) ? chosen : matches[0]
  const icon = (asset: Asset) => asset.icon ?? LAYER_ICONS[asset.kind]
  const Icon = selected && (selected.icon ?? LAYER_ICONS[selected.kind])
  const add = (item: Asset) => {
    onClose()
    onAdd(item.kind, item.preset)
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent
        className="flex h-[min(42rem,90vh)] max-w-[min(58rem,94vw)] flex-col gap-3 p-5"
        onCloseAutoFocus={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>Add asset</DialogTitle>
          <DialogDescription className="sr-only">
            Import a file or select a layer or particle preset.
          </DialogDescription>
        </DialogHeader>
        <div className="flex items-center gap-1">
          <div className="relative mr-2 flex-1">
            <Search className="text-muted-foreground absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
            <Input
              autoFocus
              type="search"
              className="h-8 pl-9"
              placeholder="Search assets"
              aria-label="Search assets"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value)
                setChosen(undefined)
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && selected) add(selected)
              }}
            />
          </div>
          <IconButton
            icon={Grid2X2}
            aria-label="Gallery"
            title="Gallery"
            pressed={!list}
            onClick={() => setList(false)}
          />
          <IconButton
            icon={List}
            aria-label="List"
            title="List"
            pressed={list}
            onClick={() => setList(true)}
          />
        </div>
        <div className="grid min-h-0 flex-1 grid-cols-[1.55fr_1fr] gap-5">
          <div className="scrollbar-styled space-y-4 overflow-y-auto pr-2 pb-2" key={query}>
            {Object.entries(Object.groupBy(matches, (item) => item.category)).map(
              ([category, group]) => (
                <section key={category}>
                  <h3 className="text-muted-foreground mb-2 text-xs font-medium">{category}</h3>
                  <div
                    className={cn(
                      'grid gap-1',
                      !list && 'grid-cols-[repeat(auto-fill,minmax(7rem,1fr))] gap-2',
                    )}
                  >
                    {group?.map((item) => {
                      const TileIcon = icon(item)
                      return (
                        <button
                          key={item.preset ?? item.kind}
                          type="button"
                          aria-pressed={item === selected}
                          onClick={() => setChosen(item)}
                          onDoubleClick={() => add(item)}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                              event.preventDefault()
                              add(item)
                            }
                          }}
                          className={cn(
                            'hover:bg-accent focus-visible:ring-ring/50 aria-pressed:bg-primary/10 aria-pressed:border-primary/60 flex items-center gap-2 rounded-md border text-xs outline-none focus-visible:ring-2',
                            list
                              ? 'border-transparent px-2 py-1.5 text-left'
                              : 'bg-muted/30 min-h-20 flex-col justify-center px-2 py-3',
                          )}
                        >
                          <TileIcon
                            className={cn('text-muted-foreground', list ? 'size-4' : 'size-5')}
                          />
                          {item.name}
                        </button>
                      )
                    })}
                  </div>
                </section>
              ),
            )}
            {!matches.length && (
              <p className="text-muted-foreground py-8 text-center text-sm">
                No assets match this search.
              </p>
            )}
          </div>
          {selected && Icon && (
            <div className="space-y-3">
              {live &&
              selected.kind === 'particle' &&
              selected.preset &&
              selected.preset !== CUSTOM_PARTICLES ? (
                <PresetPreview key={selected.preset} id={project.id} preset={selected.preset} />
              ) : (
                <div className="bg-muted/60 text-muted-foreground flex aspect-video items-center justify-center rounded-md">
                  <Icon className="size-10" />
                </div>
              )}
              <div>
                <h3 className="text-sm font-semibold">{selected.name}</h3>
                <p className="text-muted-foreground mt-1 text-sm">{selected.description}</p>
              </div>
            </div>
          )}
        </div>
        <DialogFooter>
          <Button size="sm" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button size="sm" disabled={!selected} onClick={() => selected && add(selected)}>
            {selected?.category === 'Import' ? 'Choose file…' : 'Add to scene'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

import { use, useState } from 'react'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import {
  PARTICLE_CHILD_FIELDS,
  PARTICLE_MAX_DEPTH,
  type MakerParticleSystem,
} from '@wallpaperx/contracts/maker-particles'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { IconButton } from '@/components/ui/icon-button'
import { MAKER_PARTICLE_OPTIONS } from '@/lib/maker'
import { addChild, newParticleSystem, trimChildren } from '@/lib/maker-particles'
import { InspectorSection } from './inspector-section'
import { ParticleFields } from './particle-fields'
import { ParticlePresetContext, type EditSystem } from './particle-context'
import { ParticleFold } from './particle-fold'

/** The systems that come along with this one or start on its particles' events. */
export function ParticleChildren({
  system,
  depth,
  edit,
  enter,
}: {
  system: MakerParticleSystem
  depth: number
  edit: EditSystem
  enter: (id: number) => void
}) {
  const readPreset = use(ParticlePresetContext)
  const [open, setOpen] = useState<number | null>(null)
  const add = (name: string, child: MakerParticleSystem) =>
    edit((current) => {
      const next = addChild(current, name, trimChildren(child, PARTICLE_MAX_DEPTH - depth - 1))
      setOpen(next.children.at(-1)?.id ?? null)
      return next
    })
  return (
    <InspectorSection
      title="Children"
      action={
        depth < PARTICLE_MAX_DEPTH && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="xs" variant="ghost" aria-label="Add child">
                <Plus />
                Add
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="max-h-80 w-56">
              <DropdownMenuItem onClick={() => add('New system', newParticleSystem())}>
                New system
              </DropdownMenuItem>
              {MAKER_PARTICLE_OPTIONS.map((preset) => (
                <DropdownMenuItem
                  key={preset.id}
                  onClick={() =>
                    void readPreset(preset.id).then((child) => child && add(preset.name, child))
                  }
                >
                  {preset.label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )
      }
    >
      {system.children.map((child) => (
        <ParticleFold
          key={child.id}
          label={child.name}
          open={open === child.id}
          onOpen={(shown) => setOpen(shown ? child.id : null)}
          actions={
            <IconButton
              icon={Trash2}
              size="sm"
              className="hover:text-destructive"
              aria-label={`Remove ${child.name}`}
              title="Remove"
              onClick={() =>
                edit((current) => ({
                  ...current,
                  children: current.children.filter(({ id }) => id !== child.id),
                }))
              }
            />
          }
        >
          <Button
            size="xs"
            variant="outline"
            className="mb-1 w-full"
            onClick={() => enter(child.id)}
          >
            <Pencil />
            Edit this system
          </Button>
          <ParticleFields
            fields={PARTICLE_CHILD_FIELDS}
            values={child.values}
            onChange={(values, key) =>
              edit(
                (current) => ({
                  ...current,
                  children: current.children.map((own) =>
                    own.id === child.id ? { ...own, values } : own,
                  ),
                }),
                `child:${child.id}:${key}`,
              )
            }
          />
        </ParticleFold>
      ))}
    </InspectorSection>
  )
}

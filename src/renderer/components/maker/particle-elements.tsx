import { useState } from 'react'
import { ArrowDown, ArrowUp, Copy, Plus, Trash2 } from 'lucide-react'
import type {
  MakerParticleSystem,
  ParticleGroup,
  ParticleValue,
} from '@wallpaperx/contracts/maker-particles'
import { findElementType } from '@wallpaperx/maker-particles'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { IconButton } from '@/components/ui/icon-button'
import {
  addElement,
  changeElement,
  duplicateElement,
  elementLabel,
  elementNote,
  moveElement,
  offeredElements,
  removeElement,
} from '@/lib/maker-particles'
import { InspectorSection } from './inspector-section'
import { ParticleFields } from './particle-fields'
import type { EditSystem } from './particle-context'
import { ParticleFold } from './particle-fold'

const GROUP_LABELS: Record<ParticleGroup, { title: string; one: string }> = {
  renderer: { title: 'Renderer', one: 'renderer' },
  emitter: { title: 'Emitters', one: 'emitter' },
  initializer: { title: 'Initializers', one: 'initializer' },
  operator: { title: 'Operators', one: 'operator' },
}

/** One group of a system's elements, such as its operators, with its Add menu. */
export function ParticleElements({
  group,
  system,
  childType,
  canDraw,
  edit,
}: {
  group: ParticleGroup
  system: MakerParticleSystem
  /** How the system starts, when it is another one's child. */
  childType: ParticleValue | undefined
  canDraw: boolean
  edit: EditSystem
}) {
  const [open, setOpen] = useState<number | null>(null)
  const { title, one } = GROUP_LABELS[group]
  const elements = system[group]
  return (
    <InspectorSection
      title={title}
      action={
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="xs" variant="ghost" aria-label={`Add ${one}`}>
              <Plus />
              {group === 'renderer' ? 'Change' : 'Add'}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="max-h-80 w-64">
            {offeredElements(group, canDraw, childType !== undefined).map((type) => (
              <DropdownMenuItem
                key={type.name}
                onClick={() =>
                  edit((current) => {
                    const next = addElement(current, group, type.name)
                    setOpen(next[group].at(-1)?.id ?? null)
                    return next
                  })
                }
              >
                <div>
                  <div>{type.label}</div>
                  <div className="text-muted-foreground text-xs">{type.description}</div>
                </div>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      }
    >
      {elements.map((element, index) => {
        const type = findElementType(group, element.name)
        const label = elementLabel(group, element.name)
        return (
          <ParticleFold
            key={element.id}
            label={label}
            note={elementNote(system, group, element, childType)}
            open={open === element.id}
            onOpen={(shown) => setOpen(shown ? element.id : null)}
            actions={
              group !== 'renderer' && (
                <>
                  <IconButton
                    icon={ArrowUp}
                    size="sm"
                    aria-label={`Move ${label} up`}
                    title="Move up"
                    disabled={index === 0}
                    onClick={() => edit((current) => moveElement(current, group, element.id, -1))}
                  />
                  <IconButton
                    icon={ArrowDown}
                    size="sm"
                    aria-label={`Move ${label} down`}
                    title="Move down"
                    disabled={index === elements.length - 1}
                    onClick={() => edit((current) => moveElement(current, group, element.id, 1))}
                  />
                  <IconButton
                    icon={Copy}
                    size="sm"
                    aria-label={`Duplicate ${label}`}
                    title="Duplicate"
                    onClick={() => edit((current) => duplicateElement(current, group, element.id))}
                  />
                  <IconButton
                    icon={Trash2}
                    size="sm"
                    className="hover:text-destructive"
                    aria-label={`Remove ${label}`}
                    title="Remove"
                    onClick={() => edit((current) => removeElement(current, group, element.id))}
                  />
                </>
              )
            }
          >
            <ParticleFields
              fields={type?.fields ?? []}
              values={element.values}
              onChange={(values, key) =>
                edit(
                  (current) =>
                    changeElement(current, group, element.id, (own) => ({ ...own, values })),
                  `${element.id}:${key}`,
                )
              }
            />
          </ParticleFold>
        )
      })}
      {elements.length === 0 && (
        <p className="text-muted-foreground px-1 text-xs">
          {group === 'emitter' ? 'Without an emitter no particles appear.' : `No ${one}s`}
        </p>
      )}
    </InspectorSection>
  )
}

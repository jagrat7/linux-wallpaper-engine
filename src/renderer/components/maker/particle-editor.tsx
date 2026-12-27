import { createContext, use, useRef, useState, type ReactNode } from 'react'
import { useAtomValue } from '@effect/atom-react'
import {
  ArrowDown,
  ArrowUp,
  ChevronRight,
  Copy,
  Image as ImageIcon,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react'
import { MAKER_CATALOG } from '@wallpaperx/contracts/maker-catalog.gen'
import { MAKER_IMAGE_TYPES, isMakerGroup, type MakerDocument } from '@wallpaperx/contracts/maker'
import {
  CUSTOM_PARTICLES,
  PARTICLE_CHILD_FIELDS,
  PARTICLE_CHILD_POINT_FIELDS,
  PARTICLE_CONTROL_POINT_FIELDS,
  PARTICLE_GROUPS,
  PARTICLE_MATERIAL_FIELDS,
  PARTICLE_MAX_DEPTH,
  PARTICLE_SYSTEM_FIELDS,
  type MakerParticleSheet,
  type MakerParticleSystem,
  type ParticleGroup,
} from '@wallpaperx/contracts/maker-particles'
import { SelectControl } from '@/components/settings/controls/select-control'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { IconButton } from '@/components/ui/icon-button'
import type { MakerChange } from '@/hooks/use-maker-editor'
import { TextureContext } from '@/hooks/use-mask-painting'
import { MAKER_PARTICLE_OPTIONS, changeLayer, layerLabel } from '@/lib/maker'
import {
  addChild,
  addElement,
  changeElement,
  changeSystemAt,
  duplicateElement,
  elementLabel,
  elementNote,
  findElementType,
  moveElement,
  neededLinks,
  newParticleSystem,
  offeredElements,
  removeElement,
  setParticleSystem,
  systemAt,
  type ParticleLayer,
} from '@/lib/maker-particles'
import { dataOf, rpcQuery } from '@/lib/rpc'
import { cn } from '@/lib/utils'
import { InspectorRow } from './inspector-row'
import { InspectorSection } from './inspector-section'
import { NumberField, PANEL_FIELD } from './number-field'
import { ParticleFields } from './particle-fields'

/** Reads a shipped preset as a system the editor can change; null when it cannot be read. */
export const ParticlePresetContext = createContext<
  (preset: string) => Promise<MakerParticleSystem | null>
>(async () => null)

const GROUP_LABELS: Record<ParticleGroup, { title: string; one: string }> = {
  renderer: { title: 'Renderer', one: 'renderer' },
  emitter: { title: 'Emitters', one: 'emitter' },
  initializer: { title: 'Initializers', one: 'initializer' },
  operator: { title: 'Operators', one: 'operator' },
}
const SELECT = cn(PANEL_FIELD, 'h-7 w-full max-w-none text-xs')
const NO_LAYER = 'none'

type EditSystem = (
  edit: (system: MakerParticleSystem) => MakerParticleSystem,
  /** Quick edits to the same thing are one undo step. */
  group?: string,
) => void

/** A row that opens to show what it holds, with its actions at the end. */
function Fold({
  label,
  note,
  open,
  onOpen,
  actions,
  children,
}: {
  label: string
  note?: string
  open: boolean
  onOpen: (open: boolean) => void
  actions?: ReactNode
  children: ReactNode
}) {
  return (
    <Collapsible open={open} onOpenChange={onOpen} className="bg-muted/30 rounded-md">
      <div className="flex items-center gap-0.5 pr-1">
        <CollapsibleTrigger className="focus-visible:ring-ring/50 flex min-h-8 min-w-0 flex-1 items-center gap-1 rounded-md px-1 text-left text-xs outline-none focus-visible:ring-2">
          <ChevronRight
            aria-hidden
            className={cn('size-3.5 shrink-0 transition-transform', open && 'rotate-90')}
          />
          <span className="truncate">{label}</span>
        </CollapsibleTrigger>
        {open && actions}
      </div>
      {note && <p className="text-muted-foreground px-2 pb-1 text-xs">{note}</p>}
      <CollapsibleContent className="px-1 pb-1">{children}</CollapsibleContent>
    </Collapsible>
  )
}

function ElementGroup({
  group,
  system,
  isChild,
  canDraw,
  edit,
}: {
  group: ParticleGroup
  system: MakerParticleSystem
  isChild: boolean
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
            {offeredElements(group, canDraw, isChild).map((type) => (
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
          <Fold
            key={element.id}
            label={label}
            note={elementNote(system, group, element)}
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
          </Fold>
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

const textureName = (texture: string) => texture.replace(/^particle\//, '').replaceAll('_', ' ')
const SHIPPED_TEXTURES = MAKER_CATALOG.particleTextures.map((value) => ({
  value,
  label: textureName(value),
}))
const NO_TEXTURE = { value: 'none', label: 'None' }

/** Picks one of Wallpaper Engine's particle pictures, or imports one's own. */
function TexturePicker({
  value,
  onChange,
  labelledBy,
  optional,
}: {
  value: string | undefined
  onChange: (texture: string | undefined) => void
  labelledBy: string
  optional?: boolean
}) {
  const { importTexture } = use(TextureContext)
  const input = useRef<HTMLInputElement>(null)
  const known = SHIPPED_TEXTURES.some((option) => option.value === value)
  return (
    <div className="flex min-w-0 flex-1 items-center gap-1">
      <SelectControl
        options={[
          ...(optional ? [NO_TEXTURE] : []),
          ...(value && !known ? [{ value, label: textureName(value) }] : []),
          ...SHIPPED_TEXTURES,
        ]}
        value={value ?? NO_TEXTURE.value}
        labelledBy={labelledBy}
        onChange={(next) => onChange(next === NO_TEXTURE.value ? undefined : next)}
        triggerClassName={SELECT}
      />
      <IconButton
        icon={ImageIcon}
        size="sm"
        aria-label="Use your own picture"
        title="Use your own picture"
        onClick={() => input.current?.click()}
      />
      <input
        ref={input}
        type="file"
        accept={MAKER_IMAGE_TYPES.join(',')}
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) void importTexture(file).then((texture) => texture && onChange(texture))
        }}
      />
    </div>
  )
}

const WHOLE_PICTURE: MakerParticleSheet = { columns: 1, rows: 1, frames: 1 }

function MaterialSection({ system, edit }: { system: MakerParticleSystem; edit: EditSystem }) {
  const { material } = system
  const change = (changes: Partial<MakerParticleSystem['material']>, group?: string) =>
    edit((current) => ({ ...current, material: { ...current.material, ...changes } }), group)
  const sheet = material.sheet ?? WHOLE_PICTURE
  const cut = (changes: Partial<MakerParticleSheet>) => {
    const next = { ...sheet, ...changes }
    const cells = next.columns * next.rows
    // A new grid is full until its number of frames is lowered
    const frames = 'frames' in changes ? Math.min(cells, next.frames) : cells
    change({ sheet: cells > 1 ? { ...next, frames } : undefined }, 'sheet')
  }
  return (
    <InspectorSection title="Material">
      <InspectorRow label="Picture">
        {(labelId) => (
          <TexturePicker
            value={material.texture}
            labelledBy={labelId}
            onChange={(texture) => texture && change({ texture, sheet: undefined })}
          />
        )}
      </InspectorRow>
      {/* Wallpaper Engine's own pictures bring their frames */}
      {!material.texture.includes('/') && (
        <InspectorRow label="Sprite sheet (columns, rows, frames)" stacked>
          {(labelId) => (
            <div role="group" aria-labelledby={labelId} className="flex gap-1">
              {(['columns', 'rows', 'frames'] as const).map((field) => (
                <NumberField
                  key={field}
                  value={sheet[field]}
                  label={`Sprite sheet ${field}`}
                  step={1}
                  min={1}
                  max={field === 'frames' ? sheet.columns * sheet.rows : 64}
                  className="flex-1"
                  onChange={(value) => cut({ [field]: Math.round(value) })}
                />
              ))}
            </div>
          )}
        </InspectorRow>
      )}
      <ParticleFields
        fields={PARTICLE_MATERIAL_FIELDS}
        values={material.values}
        onChange={(values, key) => change({ values }, `material:${key}`)}
      />
      {Boolean(material.values.REFRACT || material.values.LIGHTING) && (
        <InspectorRow label="Normal map">
          {(labelId) => (
            <TexturePicker
              optional
              value={material.normal}
              labelledBy={labelId}
              onChange={(normal) => change({ normal })}
            />
          )}
        </InspectorRow>
      )}
    </InspectorSection>
  )
}

function ControlPoints({
  system,
  isChild,
  edit,
}: {
  system: MakerParticleSystem
  isChild: boolean
  edit: EditSystem
}) {
  const [open, setOpen] = useState<number | null>(null)
  const fields = isChild
    ? [...PARTICLE_CONTROL_POINT_FIELDS, ...PARTICLE_CHILD_POINT_FIELDS]
    : PARTICLE_CONTROL_POINT_FIELDS
  return (
    <InspectorSection title="Control points">
      {[0, 1, 2, 3, 4, 5, 6, 7].map((id) => (
        <Fold
          key={id}
          label={id === 0 ? 'Origin (0)' : `Control point ${id}`}
          open={open === id}
          onOpen={(shown) => setOpen(shown ? id : null)}
        >
          <ParticleFields
            fields={fields}
            values={system.points[id] ?? {}}
            onChange={(values, key) =>
              edit(
                (current) => ({ ...current, points: { ...current.points, [id]: values } }),
                `point:${id}:${key}`,
              )
            }
          />
        </Fold>
      ))}
    </InspectorSection>
  )
}

function Children({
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
      const next = addChild(current, name, child)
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
        <Fold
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
        </Fold>
      ))}
    </InspectorSection>
  )
}

/** Picks the path or picture layer that elements such as Layer path work with. */
function LayerLinks({
  document,
  layer,
  system,
  change,
}: {
  document: MakerDocument
  layer: ParticleLayer
  system: MakerParticleSystem
  change: MakerChange
}) {
  const needed = neededLinks(system)
  return (['path', 'image'] as const).map((kind) => {
    if (!needed.has(kind)) return null
    const choices = document.layers.filter(
      (candidate) => candidate.kind === kind && !isMakerGroup(candidate),
    )
    const picked = layer.links?.[kind]
    const label = kind === 'path' ? 'Particle path' : 'Picture layer'
    return (
      <div key={kind}>
        <InspectorRow label={label}>
          {(labelId) => (
            <SelectControl
              options={[
                { label: 'None', value: NO_LAYER },
                ...choices.map((choice) => ({
                  label: layerLabel(choice),
                  value: String(choice.id),
                })),
              ]}
              value={choices.some(({ id }) => id === picked) ? String(picked) : NO_LAYER}
              labelledBy={labelId}
              onChange={(value) =>
                change((current) =>
                  changeLayer(current, layer.id, (own) =>
                    own.kind === 'particle'
                      ? {
                          ...own,
                          links: {
                            ...own.links,
                            [kind]: value === NO_LAYER ? undefined : Number(value),
                          },
                        }
                      : own,
                  ),
                )
              }
              triggerClassName={SELECT}
            />
          )}
        </InspectorRow>
        {choices.length === 0 && (
          <p className="text-muted-foreground px-1 text-xs">
            Add a {kind === 'path' ? 'path' : 'picture'} layer for this system to use.
          </p>
        )}
      </div>
    )
  })
}

/**
 * The whole definition of a particle layer's system. A preset becomes the layer's own the moment
 * it is opened for editing; the shipped files stay as they are.
 */
export function ParticleEditor({
  document,
  layer,
  change,
}: {
  document: MakerDocument
  layer: ParticleLayer
  change: MakerChange
}) {
  const readPreset = use(ParticlePresetContext)
  const canDraw = useAtomValue(rpcQuery('maker.snapshot'), dataOf)?.canDrawParticles ?? false
  // The child system being edited, by the ids that lead to it
  const [path, setPath] = useState<readonly number[]>([])
  const [reading, setReading] = useState(false)

  if (!layer.system) {
    return (
      <Button
        size="sm"
        variant="outline"
        className="my-1 w-full"
        disabled={reading}
        onClick={() => {
          setReading(true)
          void readPreset(layer.preset)
            .then(
              (system) =>
                system && change((current) => setParticleSystem(current, layer.id, system)),
            )
            .finally(() => setReading(false))
        }}
      >
        <Pencil />
        Edit particle system
      </Button>
    )
  }

  const nested = systemAt(layer.system, path)
  const at = nested ? path : []
  const system = nested ?? layer.system
  const edit: EditSystem = (apply, group) =>
    change(
      (current) =>
        changeLayer(current, layer.id, (own) =>
          own.kind === 'particle' && own.system
            ? { ...own, system: changeSystemAt(own.system, at, apply) }
            : own,
        ),
      group ? { group: `${layer.id}:${at.join('.')}:${group}` } : undefined,
    )
  const names = at.map(
    (id, depth) =>
      systemAt(layer.system!, at.slice(0, depth))?.children.find((child) => child.id === id)
        ?.name ?? '',
  )

  return (
    <div className="border-border/60 mt-2 space-y-3 border-t pt-2">
      {at.length > 0 && (
        <nav
          key={`nav ${at.join('.')}`}
          // The button that opened a child is far below where the child starts
          ref={(nav) => nav?.scrollIntoView({ block: 'nearest' })}
          aria-label="Particle systems"
          className="flex flex-wrap items-center gap-1 text-xs"
        >
          {[layerLabel(layer), ...names].map((name, depth) => (
            <span key={depth} className="flex items-center gap-1">
              {depth > 0 && <ChevronRight aria-hidden className="size-3" />}
              {depth === at.length ? (
                <span aria-current="page">{name}</span>
              ) : (
                <button
                  type="button"
                  className="text-muted-foreground hover:text-foreground underline-offset-2 hover:underline"
                  onClick={() => setPath(at.slice(0, depth))}
                >
                  {name}
                </button>
              )}
            </span>
          ))}
        </nav>
      )}
      {at.length === 0 && (
        <LayerLinks document={document} layer={layer} system={layer.system} change={change} />
      )}
      {/* Each system opens with its own rows folded */}
      <div key={at.join('.')} className="space-y-3">
        <MaterialSection system={system} edit={edit} />
        <InspectorSection title="System">
          <ParticleFields
            fields={PARTICLE_SYSTEM_FIELDS}
            values={system.values}
            onChange={(values, key) => edit((current) => ({ ...current, values }), `system:${key}`)}
          />
        </InspectorSection>
        {PARTICLE_GROUPS.map((group) => (
          <ElementGroup
            key={group}
            group={group}
            system={system}
            isChild={at.length > 0}
            canDraw={canDraw}
            edit={edit}
          />
        ))}
        <ControlPoints system={system} isChild={at.length > 0} edit={edit} />
        <Children
          system={system}
          depth={at.length}
          edit={edit}
          enter={(id) => setPath([...at, id])}
        />
      </div>
      {!canDraw && (
        <p className="text-muted-foreground px-1 text-xs">
          Your version of linux-wallpaperengine draws only some elements, so Add leaves the rest
          out. Update it to use them all.
        </p>
      )}
      {at.length === 0 && layer.preset !== CUSTOM_PARTICLES && (
        <Button
          size="xs"
          variant="ghost"
          className="w-full"
          onClick={() =>
            change(
              (current) =>
                changeLayer(current, layer.id, (own) =>
                  own.kind === 'particle' ? { ...own, system: undefined } : own,
                ),
              { removed: 'Particle system edits' },
            )
          }
        >
          Back to the preset
        </Button>
      )}
    </div>
  )
}

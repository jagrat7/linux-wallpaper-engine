import { use, useState } from 'react'
import { useAtomValue } from '@effect/atom-react'
import { ChevronRight, Pencil } from 'lucide-react'
import type { MakerDocument } from '@wallpaperx/contracts/maker'
import {
  CUSTOM_PARTICLES,
  PARTICLE_GROUPS,
  PARTICLE_SYSTEM_FIELDS,
} from '@wallpaperx/contracts/maker-particles'
import { Button } from '@/components/ui/button'
import type { MakerChange } from '@/hooks/use-maker-editor'
import { changeLayer, layerLabel } from '@/lib/maker'
import {
  changeSystemAt,
  setParticleSystem,
  systemAt,
  type ParticleLayer,
} from '@/lib/maker-particles'
import { dataOf, rpcQuery } from '@/lib/rpc'
import { InspectorSection } from './inspector-section'
import { ParticleFields } from './particle-fields'
import { ParticlePresetContext, type EditSystem } from './particle-context'
import { ParticleElements } from './particle-elements'
import { ParticleMaterial } from './particle-material'
import { ParticleControlPoints } from './particle-control-points'
import { ParticleChildren } from './particle-children'
import { ParticleLinks } from './particle-links'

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
    // One that came with an opened wallpaper is kept as it is
    if (layer.file) return null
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
  // Files leave out a child's type while it is the first one
  const childType =
    at.length > 0
      ? (systemAt(layer.system, at.slice(0, -1))?.children.find(({ id }) => id === at.at(-1))
          ?.values.type ?? 'static')
      : undefined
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
        <ParticleLinks document={document} layer={layer} system={layer.system} change={change} />
      )}
      {/* Each system opens with its own rows folded */}
      <div key={at.join('.')} className="space-y-3">
        <ParticleMaterial system={system} edit={edit} />
        <InspectorSection title="System">
          <ParticleFields
            fields={PARTICLE_SYSTEM_FIELDS}
            values={system.values}
            onChange={(values, key) => edit((current) => ({ ...current, values }), `system:${key}`)}
          />
        </InspectorSection>
        {PARTICLE_GROUPS.map((group) => (
          <ParticleElements
            key={group}
            group={group}
            system={system}
            childType={childType}
            canDraw={canDraw}
            edit={edit}
          />
        ))}
        <ParticleControlPoints system={system} isChild={at.length > 0} edit={edit} />
        <ParticleChildren
          system={system}
          depth={at.length}
          edit={edit}
          enter={(id) => setPath([...at, id])}
        />
      </div>
      {!canDraw && (
        <p className="text-muted-foreground px-1 text-xs">
          Your version of linux-wallpaperengine draws only some elements, so Add leaves the rest
          out, and it ignores some settings. Update it to use them all.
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

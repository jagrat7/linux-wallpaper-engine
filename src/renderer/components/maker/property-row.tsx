import type { ReactNode } from 'react'
import {
  makerEffectValue,
  type MakerDocument,
  type MakerEffectInstance,
  type MakerEffectProperty,
  type MakerValue,
} from '@wallpaperx/contracts/maker'
import type { MakerChange } from '@/hooks/use-maker-editor'
import { keyed, isBindable } from '@/lib/maker'
import { EffectPropertyControl } from './effect-property-control'
import { ExposeToggle } from './expose-toggle'
import { InspectorRow } from './inspector-row'

interface PropertyRowProps {
  property: MakerEffectProperty
  /** Where the value and its binding live: an effect, or the scene. */
  settings: Pick<MakerEffectInstance, 'values' | 'bindings' | 'tracks'>
  change: MakerChange
  /** The document with this setting at a value. */
  set: (document: MakerDocument, value: MakerValue) => MakerDocument
  /** The document with this setting exposed as a user property, or no longer exposed. */
  expose: (document: MakerDocument) => MakerDocument
  /** Steps of one drag or typed value undo together under this key. */
  group: string
  /** Keeps the expose toggle's slot when this row has none, so controls line up with rows that do. */
  /** Whether the renderer can change HDR and its bloom while the wallpaper runs. */
  followsHdr?: boolean
  padTrailing: boolean
  /** Shown in place of the expose toggle, for a value the wallpaper's settings cannot hold. */
  trailing?: ReactNode
}

/** One setting of an effect or the scene: its control, a reset once changed, and the expose toggle. */
export function PropertyRow({
  property,
  settings,
  change,
  set,
  expose,
  group,
  padTrailing,
  trailing,
  followsHdr,
}: PropertyRowProps) {
  const changed = Object.hasOwn(settings.values, property.key)
  return (
    <InspectorRow
      label={property.label}
      animated={keyed(settings, property.key)}
      // A pair sits beside its label, as Position's does; longer vectors need the full width
      stacked={property.control === 'vector' && property.size > 2}
      onReset={changed ? () => change((document) => set(document, property.default)) : undefined}
      trailing={
        isBindable(property, followsHdr) ? (
          <ExposeToggle
            label={property.label}
            exposed={Boolean(settings.bindings?.[property.key])}
            onToggle={() => change(expose)}
          />
        ) : (
          (trailing ?? (padTrailing && <span className="size-6" aria-hidden />))
        )
      }
    >
      {(labelId) => (
        <EffectPropertyControl
          property={property}
          value={makerEffectValue(settings, property)}
          labelledBy={labelId}
          onChange={(value) => change((document) => set(document, value), { group })}
        />
      )}
    </InspectorRow>
  )
}

import { useState } from 'react'
import {
  PARTICLE_CHILD_POINT_FIELDS,
  PARTICLE_CONTROL_POINT_FIELDS,
  type MakerParticleSystem,
} from '@wallpaperx/contracts/maker-particles'
import { InspectorSection } from './inspector-section'
import { ParticleFields } from './particle-fields'
import type { EditSystem } from './particle-context'
import { ParticleFold } from './particle-fold'

/** The eight points a system's elements work around. */
export function ParticleControlPoints({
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
        <ParticleFold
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
        </ParticleFold>
      ))}
    </InspectorSection>
  )
}

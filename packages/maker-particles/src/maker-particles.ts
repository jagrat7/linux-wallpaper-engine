import type { MakerParticleSystem } from '@wallpaperx/contracts/maker-particles'

/**
 * The control points a timeline or script can move: those set up in the system, but not the ones
 * that follow the pointer. Each is `controlpoint1` and so on in the layer's `instanceoverride`.
 */
export const movableParticlePoints = (system: MakerParticleSystem | undefined) =>
  Object.entries(system?.points ?? {}).flatMap(([id, values]) =>
    id === '0' || (Number(values.flags ?? 0) & 1) !== 0
      ? []
      : [
          {
            id,
            key: `controlpoint${id}`,
            offset: String(values.offset ?? '0 0 0'),
            /** Placed on the canvas from where the layer starts, instead of moving with it. */
            worldspace: (Number(values.flags ?? 0) & 2) !== 0,
          },
        ],
  )

import type { MakerLayer } from '@wallpaperx/contracts/maker'
import {
  MAKER_CASCADES,
  MAKER_FALLOFF,
  MAKER_LIGHT_CAN,
  MAKER_VOLUMETRICS,
} from '@wallpaperx/contracts/maker-light'

type LightLayer = Extract<MakerLayer, { kind: 'light' }>

const can = (feature: keyof typeof MAKER_LIGHT_CAN, { shape }: LightLayer) =>
  (MAKER_LIGHT_CAN[feature] as readonly string[]).includes(shape)

/** Whether a light throws shadows, projects a picture, or shows in the air. */
export const lightUses = (layer: LightLayer) => ({
  shadow: layer.castShadow === true && can('shadow', layer),
  cookie: layer.cookie !== undefined && can('cookie', layer),
  volumetrics: layer.volumetrics !== undefined && can('volumetrics', layer),
})

/** The scene fields of a light's shadows, projected picture and beam. */
export function lightFields(layer: LightLayer): Record<string, unknown> {
  const uses = lightUses(layer)
  const [near, middle, far] = layer.cascades ?? MAKER_CASCADES
  const { thickness, brightness, falloff, distance } = layer.volumetrics ?? MAKER_VOLUMETRICS
  return {
    ...((layer.falloff ?? MAKER_FALLOFF) !== MAKER_FALLOFF && { exponent: layer.falloff }),
    ...(uses.shadow && { castshadow: true }),
    ...(uses.shadow &&
      layer.shape === 'directional' && {
        cascadedistance0: near,
        cascadedistance1: middle,
        cascadedistance2: far,
      }),
    ...(uses.shadow &&
      layer.shape === 'point' &&
      layer.sourceSize !== undefined && { lightsourcesize: layer.sourceSize }),
    ...(uses.cookie && { usecookie: true, cookie: layer.cookie }),
    ...(uses.volumetrics && {
      castvolumetrics: true,
      density: thickness,
      volumetricsscattering: brightness,
      ...(layer.shape === 'directional' ? { distance } : { volumetricsexponent: falloff }),
    }),
  }
}

/** How many lights of each kind a scene has, which Wallpaper Engine picks its shaders by. */
export function lightCounts(layers: readonly MakerLayer[]): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const layer of layers) {
    if (layer.kind !== 'light') continue
    // `pointshadow` is in installed scenes (docs/re/scene-format.md); the rest go by the same names
    for (const key of [layer.shape, ...(lightUses(layer).shadow ? [`${layer.shape}shadow`] : [])])
      counts[key] = (counts[key] ?? 0) + 1
  }
  return counts
}

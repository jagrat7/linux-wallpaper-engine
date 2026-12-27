import {
  nextMakerId,
  type MakerDocument,
  type MakerEffectInstance,
  type MakerLayer,
  type MakerQuick,
  type MakerUserProperty,
  type MakerValue,
} from '@wallpaperx/contracts/maker'
import type { PictureMap } from './picture-maps/picture-maps'
import { addEffectLayer, addParticleLayer, changeLayer } from './maker'

// Wallpaper Engine 2.9's Quick Effects (assets/quickeffects/quickeffects.json): presets put on a
// still picture from the library, each with a few settings. The values and ranges are its own.
// Its Reactive fog is left out: it is a fluid simulation Create has no layer for. Cloud motion moves
// the sky with the effect of that name, where Wallpaper Engine paints a new sky to scroll.

export type QuickControl = {
  key: string
  label: string
} & (
  | { control: 'slider'; default: number; min: number; max: number; step: number }
  | { control: 'color'; default: string }
)

export interface QuickPreset {
  id: string
  label: string
  /** What has to be worked out from the picture first. */
  map?: PictureMap
  /** An effect of Wallpaper Engine's outside its editor's list, by its folder in `quickeffects`. */
  ownEffect?: string
  controls: QuickControl[]
}

const slider = (
  key: string,
  label: string,
  initial: number,
  min: number,
  max: number,
  step: number,
): QuickControl => ({ key, label, control: 'slider', default: initial, min, max, step })
const color = (key: string, label: string, initial = '1 1 1'): QuickControl => ({
  key,
  label,
  control: 'color',
  default: initial,
})

export const QUICK_PRESETS = [
  {
    id: 'depthparallax',
    label: 'Depth parallax',
    map: 'depth',
    controls: [
      slider('parallaxstrength', 'Parallax strength', 0.5, -1, 1, 0.05),
      slider('parallaxperspective', 'Parallax perspective', 1, -1, 1, 0.05),
      slider('parallaxzoom', 'Parallax zoom', 1, 0.5, 1.5, 0.05),
    ],
  },
  {
    id: 'heathaze',
    label: 'Heat haze',
    map: 'depth',
    ownEffect: 'heathaze',
    controls: [
      slider('heathazedepthstart', 'Depth start', 0.7, 0, 1, 0.01),
      slider('heathazedepthend', 'Depth end', 1, 0, 1, 0.01),
      slider('heathazeripplestrength', 'Strength', 0.07, 0.01, 0.2, 0.01),
      slider('heathazeripplescale', 'Scale', 0.2, 0.01, 0.4, 0.01),
      slider('heathazeanimationspeed', 'Speed', 1, 0, 1, 0.01),
    ],
  },
  {
    id: 'waterripple',
    label: 'Water ripple',
    map: 'water',
    ownEffect: 'waterripple',
    controls: [
      slider('waterripplestrength', 'Ripple strength', 0.05, 0.01, 0.1, 0.01),
      slider('waterripplespeed', 'Ripple speed', 1, 0, 2, 0.01),
    ],
  },
  {
    id: 'cloudmotion',
    label: 'Cloud motion',
    map: 'sky',
    controls: [
      slider('cloudmotionspeed', 'Speed', 0.02, 0.01, 0.1, 0.01),
      slider('cloudmotiondistortion', 'Distortion', 0.1, 0, 0.2, 0.01),
    ],
  },
  {
    id: 'lightshafts',
    label: 'Light shafts',
    controls: [
      slider('lightintensity', 'Intensity', 1, 0, 3, 0.1),
      slider('lightdensity', 'Density', 1, 0, 2, 0.1),
    ],
  },
  {
    id: 'snow',
    label: 'Snow',
    controls: [
      slider('snowamount', 'Amount', 1, 0.1, 2, 0.1),
      color('snowcolor', 'Color'),
      slider('snowsize', 'Size', 1, 0, 2, 0.1),
    ],
  },
  {
    id: 'rain',
    label: 'Rain',
    controls: [
      slider('rainamount', 'Amount', 1, 0.1, 2, 0.1),
      slider('rainsize', 'Size', 1, 0, 3, 0.1),
      color('raincolor', 'Color'),
    ],
  },
  {
    id: 'screendrops',
    label: 'Screen drops',
    controls: [
      slider('screendropscount', 'Amount', 1, 0, 2, 0.1),
      color('screendropscolor', 'Color'),
      // linux-wallpaperengine plays particles no faster than their own rate
      slider('screendropsspeed', 'Speed', 1, 0, 1, 0.1),
    ],
  },
  {
    id: 'dustmotes',
    label: 'Dust motes',
    controls: [
      slider('dustmotescount', 'Amount', 1, 0, 2, 0.1),
      slider('dustmotessize', 'Size', 1, 0, 2, 0.1),
      color('dustmotescolor', 'Color', '0.99216 0.97647 0.69804'),
    ],
  },
  {
    id: 'sparkle',
    label: 'Light sparkle',
    controls: [
      color('sparklecolor', 'Color', '0.78039 0.70196 1'),
      slider('sparklesize', 'Size', 1, 0, 2, 0.1),
      slider('sparklecount', 'Amount', 1, 0, 2, 0.1),
    ],
  },
  {
    id: 'underwater',
    label: 'Underwater',
    controls: [
      slider('underwatercausticsstrength', 'Caustics strength', 0.5, 0, 2, 0.1),
      slider('underwatercausticsdistortion', 'Distortion', 0.3, 0, 2, 0.1),
      slider('underwatereffectspeed', 'Speed', 0.5, 0, 2, 0.1),
    ],
  },
] as const satisfies readonly QuickPreset[]

export type QuickId = (typeof QUICK_PRESETS)[number]['id']

/** A preset's folder of effect files in Wallpaper Engine's install, and the effect it becomes. */
export const quickEffectPath = (assetsDir: string, folder: string) =>
  `${assetsDir}/quickeffects/${folder}/effect.json`

/** The project's own effect that a quick effect was imported as. */
export const findQuickEffect = (document: MakerDocument, folder: string) =>
  document.effects?.find(({ id }) => new RegExp(`^${folder}(-own)?(-\\d+)?$`).test(id))

/** The picture quick effects go on, which is all the wallpaper has without them. */
export const quickPicture = (document: MakerDocument) => {
  const [layer] = document.layers
  return layer?.kind === 'image' && layer.texture !== undefined ? layer : undefined
}

// The same for the same content, whatever the order of the keys and those without a value
const sameAs = (value: unknown): string =>
  JSON.stringify(value, (_key, entry: unknown) =>
    typeof entry === 'object' && entry !== null && !Array.isArray(entry)
      ? Object.fromEntries(Object.entries(entry).toSorted(([a], [b]) => (a < b ? -1 : 1)))
      : entry,
  )

/**
 * Whether quick effects can go on a document: they make its layers, settings and scene options anew
 * from the picture, so there must be nothing in it but the picture and what they put there.
 */
export const takesQuickEffects = (document: MakerDocument): boolean => {
  if (!quickPicture(document)) return false
  const quick = document.quick ?? { picks: {}, maps: {} }
  return sameAs({ ...document, quick }) === sameAs(withQuickEffects(document, quick))
}

const particles = (
  document: MakerDocument,
  preset: string,
  name: string,
  overrides: Extract<MakerLayer, { kind: 'particle' }>['overrides'],
): MakerDocument => {
  const next = addParticleLayer(document, preset)
  const added = next.layers.at(-1)
  return added
    ? changeLayer(next, added.id, (layer) =>
        layer.kind === 'particle' ? { ...layer, name, overrides } : layer,
      )
    : next
}

/** The corners of Wallpaper Engine's quick light shafts, moved in as the picture gets wider. */
const SHAFT_ASPECT = 1.780415
const shaftPoint = (x: number, y: number, aspect: number) =>
  `${(0.5 + ((x - 0.5) * SHAFT_ASPECT) / aspect).toFixed(5)} ${y}`

/**
 * A picture with quick effects on it: the document's picture and nothing else of its layers, with
 * the picked presets as layers and effects like any other. Their settings are the wallpaper's own
 * too, wherever a user property can drive them, so the library can change them without this.
 */
export function withQuickEffects(document: MakerDocument, quick: MakerQuick): MakerDocument {
  const picture = quickPicture(document)
  if (!picture) return document
  const { picks, maps } = quick
  const properties: MakerUserProperty[] = []
  const valueOf = (control: QuickControl) =>
    Object.values(picks).find((values) => Object.hasOwn(values, control.key))?.[control.key] ??
    control.default
  const controls = new Map<string, QuickControl>(
    QUICK_PRESETS.flatMap((preset) => preset.controls.map((control) => [control.key, control])),
  )
  const read = (key: string) => valueOf(controls.get(key)!)
  const number = (key: string) => Number(read(key))
  // Names the user property that drives a value, making it the first time
  const expose = (key: string) => {
    const control = controls.get(key)!
    if (!properties.some(({ name }) => name === key)) {
      const preset = QUICK_PRESETS.find((candidate) =>
        candidate.controls.some((other) => other.key === key),
      )
      properties.push({
        name: key,
        text: `${preset?.label}: ${control.label}`,
        value: String(valueOf(control)),
        ...(control.control === 'slider'
          ? { type: 'slider', min: control.min, max: control.max, step: control.step }
          : { type: 'color' }),
      })
    }
    return key
  }

  let next: MakerDocument = {
    ...document,
    quick,
    layers: [{ ...picture, effects: [], parallaxDepth: undefined }],
    properties,
    scene: undefined,
  }
  /** Puts an effect on a layer. `bound` are its values that a control drives as they are. */
  const effect = (
    layerId: number,
    id: string,
    values: Record<string, MakerValue>,
    bound: Record<string, string> = {},
  ) => {
    const driven = Object.entries(bound)
    const instance: MakerEffectInstance = {
      id: nextMakerId(next),
      effect: id,
      visible: true,
      values: { ...values, ...Object.fromEntries(driven.map(([to, key]) => [to, read(key)])) },
      bindings: Object.fromEntries(driven.map(([to, key]) => [to, expose(key)])),
    }
    next = changeLayer(next, layerId, (layer) =>
      layer.kind === 'image' ? { ...layer, effects: [...layer.effects, instance] } : layer,
    )
  }
  const picked = (id: QuickId) => Object.hasOwn(picks, id)
  /** A layer over everything so far, for effects on all of it. */
  const cover = (kind: 'screen' | 'canvas', name: string) => {
    next = addEffectLayer(next, kind)
    const id = next.layers.at(-1)?.id ?? picture.id
    next = changeLayer(next, id, (layer) => ({ ...layer, name }))
    return id
  }

  // In Wallpaper Engine's order: what moves the picture itself, then what goes over it
  if (picked('cloudmotion') && maps.sky) {
    effect(
      picture.id,
      'cloudmotion',
      { texture_1: maps.sky },
      {
        ui_editor_properties_speed: 'cloudmotionspeed',
        ui_editor_properties_amount: 'cloudmotiondistortion',
      },
    )
  }
  const ripple = findQuickEffect(document, 'waterripple')
  if (picked('waterripple') && maps.water && ripple) {
    effect(
      picture.id,
      ripple.id,
      { texture_1: maps.water },
      { ripplestrength: 'waterripplestrength', speedmultiplier: 'waterripplespeed' },
    )
  }
  const haze = findQuickEffect(document, 'heathaze')
  if (picked('heathaze') && maps.depth && haze) {
    effect(
      picture.id,
      haze.id,
      { texture_1: maps.depth },
      {
        depthstart: 'heathazedepthstart',
        depthend: 'heathazedepthend',
        ripplestrength: 'heathazeripplestrength',
        scale: 'heathazeripplescale',
        speedmultiplier: 'heathazeanimationspeed',
      },
    )
  }
  if (picked('depthparallax') && maps.depth) {
    effect(
      picture.id,
      'depthparallax',
      { texture_1: maps.depth, center: 0.5 },
      { sens: 'parallaxperspective', zoom: 'parallaxzoom' },
    )
    // The pointer moves what is near, not the picture as a whole
    next = changeLayer(next, picture.id, (layer) =>
      layer.kind === 'image' ? { ...layer, parallaxDepth: [0, 0] } : layer,
    )
    next = {
      ...next,
      scene: {
        values: { cameraparallax: true, cameraparallaxmouseinfluence: number('parallaxstrength') },
        bindings: { cameraparallaxmouseinfluence: expose('parallaxstrength') },
      },
    }
  }
  if (picked('snow')) {
    next = particles(next, 'snow-2', 'Snow', {
      count: number('snowamount'),
      size: number('snowsize'),
      color: String(read('snowcolor')),
    })
  }
  if (picked('rain')) {
    next = particles(next, 'rain-0', 'Rain', {
      count: number('rainamount'),
      size: number('rainsize'),
      color: String(read('raincolor')),
    })
  }
  if (picked('dustmotes')) {
    next = particles(next, 'lightshafts-3', 'Dust motes', {
      count: number('dustmotescount'),
      size: number('dustmotessize'),
      color: String(read('dustmotescolor')),
    })
  }
  if (picked('sparkle')) {
    next = particles(next, 'magic-13', 'Light sparkle', {
      count: number('sparklecount'),
      size: number('sparklesize'),
      color: String(read('sparklecolor')),
    })
  }
  if (picked('lightshafts')) {
    const aspect = document.width / document.height
    effect(
      cover('canvas', 'Light shafts'),
      'lightshafts',
      {
        RAYMODE: 2,
        RAYCORNER: true,
        RENDERING: 1,
        colorastart: '1 1 1',
        colorend: '0.43529 0.88627 1',
        noiseamount: 0.33,
        noisescale: 0.85,
        rayfeather: '0.22 0.1',
        rayradius: 0.15,
        rayscale: '0.4 1.01',
        raysmoothness: 0.54,
        rayspeed: 0.39,
        point0: shaftPoint(-0.09088, -0.13213, aspect),
        point1: shaftPoint(1.36319, 0.01961, aspect),
        point2: shaftPoint(1.51436, 1.03683, aspect),
        point3: shaftPoint(-0.61308, 1.20379, aspect),
        colorwexponent: 1 + (1 - number('lightdensity')) * 0.5,
      },
      { colorwintensity: 'lightintensity' },
    )
  }
  if (picked('underwater')) {
    const layer = cover('screen', 'Underwater')
    effect(
      layer,
      'wateroverlay',
      { scale: 0.666 },
      { animationspeed: 'underwatereffectspeed', strength: 'underwatercausticsdistortion' },
    )
    effect(
      layer,
      'watercaustics',
      {
        ui_editor_properties_blur: 0.08,
        ui_editor_properties_chromatic_aberration: 1,
        ui_editor_properties_color_end: '0.4 0.6 1',
        ui_editor_properties_color_start: '0.7 0.9 1',
        ui_editor_properties_distortion: 1,
        ui_editor_properties_glow: 0.24,
        ui_editor_properties_granularity: 1.43,
      },
      {
        ui_editor_properties_brightness: 'underwatercausticsstrength',
        ui_editor_properties_speed: 'underwatereffectspeed',
      },
    )
  }
  if (picked('screendrops')) {
    next = particles(next, 'rain-4', 'Screen drops', {
      count: number('screendropscount'),
      rate: number('screendropsspeed'),
      color: String(read('screendropscolor')),
    })
  }
  return next
}

/** What the quick effects of a document cannot show yet: maps to work out and effects to import. */
export function missingForQuick(document: MakerDocument, quick: MakerQuick) {
  const picked = QUICK_PRESETS.filter(({ id }) => Object.hasOwn(quick.picks, id))
  const maps = picked.flatMap((preset) =>
    'map' in preset && !quick.maps[preset.map] ? [preset.map] : [],
  )
  const effects = picked.flatMap((preset) =>
    'ownEffect' in preset && !findQuickEffect(document, preset.ownEffect) ? [preset.ownEffect] : [],
  )
  return { maps: [...new Set(maps)], effects }
}

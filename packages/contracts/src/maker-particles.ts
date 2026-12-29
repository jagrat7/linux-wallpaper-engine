import { Schema } from 'effect'

// ── What a particle system is made of ──────────────────────────────────────
//
// Names, defaults, flag bits and conditions follow Wallpaper Engine 2.9.74: its loader fills the
// defaults in (wallpaper64.exe 0x1401cb910 to 0x1401d5e30) and its editor's table has the rest.

/** Shows a field only while another holds one of some values, or while a bit of its flags is set. */
export interface ParticleCondition {
  key: string
  /** Any of these values. Without it, any value but 0, false and nothing. */
  is?: readonly (string | number)[]
  bit?: number
  /** The other way around. */
  not?: boolean
}

export type ParticleField = {
  /** The key in the particle file. Fields with a `bit` share the key `flags`. */
  key: string
  label: string
  when?: readonly ParticleCondition[]
} & (
  | {
      control: 'number'
      default: number
      min?: number
      max?: number
      step?: number
      /** Drawn with a slider between `min` and `max`. */
      slider?: boolean
      /** A range from 0 to 1 shown as 0 to 100%. */
      percent?: boolean
    }
  | { control: 'bool'; default: boolean; bit?: number }
  | {
      control: 'select'
      default: string | number
      options: readonly { label: string; value: string | number }[]
    }
  /** Space-separated RGB, counted to 1, or to 255 when `bytes`. */
  | { control: 'color'; default: string; bytes?: boolean }
  /** Up to ten colors, each as `color`. */
  | { control: 'colors'; default: readonly string[] }
  /** Space-separated numbers; `degrees` shows the radians in the file as degrees. */
  | { control: 'vector'; default: string; axes: readonly string[]; degrees?: boolean }
)

export const PARTICLE_GROUPS = ['renderer', 'emitter', 'initializer', 'operator'] as const
export type ParticleGroup = (typeof PARTICLE_GROUPS)[number]

/** One kind of renderer, emitter, initializer or operator. */
export interface ParticleElementType {
  name: string
  label: string
  description: string
  fields: readonly ParticleField[]
  /** The layer it works with, picked on the particle layer. */
  link?: 'path' | 'image'
  /** Does nothing without one of these operators. */
  needs?: readonly string[]
  /** Only for a system that another one's particles set off, in one of these ways. */
  child?: readonly string[]
  /** linux-wallpaperengine draws it from the version that lists `particle-elements`. */
  recent?: boolean
}

type NumberOptions = {
  min?: number
  max?: number
  step?: number
  slider?: boolean
  percent?: boolean
  when?: readonly ParticleCondition[]
}
type When = readonly ParticleCondition[] | undefined

const number = (key: string, label: string, value: number, options: NumberOptions = {}) =>
  ({ key, label, control: 'number', default: value, ...options }) as const
const positive = (key: string, label: string, value: number, options: NumberOptions = {}) =>
  number(key, label, value, { min: 0, ...options })
const unit = (key: string, label: string, value: number, when?: When) =>
  number(key, label, value, { min: 0, max: 1, step: 0.01, slider: true, when })
const percent = (key: string, label: string, value: number, when?: When) =>
  number(key, label, value, { min: 0, max: 1, step: 0.01, slider: true, percent: true, when })
const whole = (key: string, label: string, value: number, options: NumberOptions = {}) =>
  number(key, label, value, { min: 0, step: 1, ...options })
const bool = (key: string, label: string, value: boolean, when?: When) =>
  ({ key, label, control: 'bool', default: value, when }) as const
const flag = (bit: number, label: string, when?: When, value = false) =>
  ({ key: 'flags', bit, label, control: 'bool', default: value, when }) as const
const vector = (
  key: string,
  label: string,
  value: string,
  when?: When,
  axes: readonly string[] = ['X', 'Y', 'Z'],
) => ({ key, label, control: 'vector', default: value, axes, when }) as const
const color = (key: string, label: string, value: string, bytes = false) =>
  ({ key, label, control: 'color', default: value, bytes }) as const
const select = (
  key: string,
  label: string,
  value: string | number,
  options: readonly (readonly [string | number, string])[],
  when?: When,
) =>
  ({
    key,
    label,
    control: 'select',
    default: value,
    options: options.map(([value, label]) => ({ value, label })),
    when,
  }) as const

const hasBit = (bit: number): When => [{ key: 'flags', bit }]
const lacksBit = (bit: number): When => [{ key: 'flags', bit, not: true }]
const controlPoint = (key = 'controlpoint', label = 'Control point', value = 0, when?: When) =>
  select(
    key,
    label,
    value,
    [0, 1, 2, 3, 4, 5, 6, 7].map((id) => [id, id ? `Control point ${id}` : 'Origin (0)'] as const),
    when,
  )
const exponent = positive('exponent', 'Exponent', 1, { step: 0.1 })

const LISTENS: When = [{ key: 'audioprocessingmode' }]
const audio: readonly ParticleField[] = [
  select('audioprocessingmode', 'Audio response', 0, [
    [0, 'None'],
    [1, 'Left'],
    [2, 'Right'],
    [3, 'Center'],
  ]),
  positive('audioprocessingexponent', 'Audio exponent', 2, { step: 0.1, when: LISTENS }),
  vector('audioprocessingbounds', 'Audio bounds', '0.8 1.0', LISTENS, ['Low', 'High']),
  whole('audioprocessingfrequencystart', 'Frequency min', 0, { max: 15, when: LISTENS }),
  whole('audioprocessingfrequencyend', 'Frequency max', 1, { max: 15, when: LISTENS }),
]

const emission: readonly ParticleField[] = [
  positive('rate', 'Rate', 10, { step: 1 }),
  whole('instantaneous', 'Instantaneous', 0),
  positive('duration', 'Duration', 0, { step: 0.1 }),
  positive('delay', 'Delay', 0, { step: 0.1 }),
  flag(2, 'Limit to one per frame'),
  flag(4, 'Random periodic emission'),
  positive('minperiodicduration', 'Min period', 2, { step: 0.1, when: hasBit(4) }),
  positive('maxperiodicduration', 'Max period', 3, { step: 0.1, when: hasBit(4) }),
  positive('minperiodicdelay', 'Min pause', 1, { step: 0.1, when: hasBit(4) }),
  positive('maxperiodicdelay', 'Max pause', 2, { step: 0.1, when: hasBit(4) }),
  whole('maxtoemitperperiod', 'Most per period', 0, { when: hasBit(4) }),
]
const speeds = (min: number, max: number): readonly ParticleField[] => [
  number('speedmin', 'Speed min', min),
  number('speedmax', 'Speed max', max),
]

const blending: readonly ParticleField[] = [
  unit('blendinstart', 'Blend-in start', 0),
  unit('blendinend', 'Blend-in end', 0),
  unit('blendoutstart', 'Blend-out start', 1),
  unit('blendoutend', 'Blend-out end', 1),
]
const timed = (first: ParticleField, last: ParticleField): readonly ParticleField[] => [
  first,
  last,
  unit('starttime', 'Start time', 0),
  unit('endtime', 'End time', 1),
]
const oscillation = (
  frequency: number,
  low: number,
  high: number,
  step: number,
): readonly ParticleField[] => [
  positive('frequencymin', 'Frequency min', 1, { step: 0.1 }),
  positive('frequencymax', 'Frequency max', frequency, { step: 0.1 }),
  number('scalemin', 'Scale min', low, { step }),
  number('scalemax', 'Scale max', high, { step }),
  number('phasemin', 'Phase min', 0, { step: 0.1 }),
  number('phasemax', 'Phase max', 6.28319, { step: 0.1 }),
]
const sequence = (bits: { scales: number; restarts: number }): readonly ParticleField[] => [
  whole('count', 'Count', 32, { min: 1 }),
  flag(bits.scales, 'Scale count with the layer'),
  flag(bits.restarts, 'Restart with periodic emission'),
  vector('bounds', 'Bounds', '0 1', undefined, ['Start', 'End']),
]
const behavior = select('limitbehavior', 'Behavior', 'repeat', [
  ['repeat', 'Repeat'],
  ['mirror', 'Mirror'],
])
const collision: readonly ParticleField[] = [
  select('collisionbehavior', 'Behavior', 'bounce', [
    ['bounce', 'Bounce'],
    ['slide', 'Slide'],
    ['stop', 'Stop'],
    ['delete', 'Delete'],
  ]),
  number('bouncefactor', 'Bounce factor', 0.5, {
    min: 0,
    step: 0.05,
    when: [{ key: 'collisionbehavior', is: ['bounce'] }],
  }),
  flag(4, 'Use particle radius'),
  flag(2, 'Stop rotation on collision'),
]
const locked: readonly ParticleField[] = [
  flag(1, 'Lock to control point'),
  controlPoint('controlpoint', 'Control point', 0, hasBit(1)),
]

const SCALARS = [
  ['lifetimefraction', 'Lifetime fraction'],
  ['maxlifetime', 'Maximum lifetime'],
  ['size', 'Size'],
  ['opacity', 'Opacity'],
  ['speed', 'Speed'],
  ['rotation', 'Rotation'],
  ['angularspeed', 'Angular speed'],
  ['distancetocontrolpoint', 'Distance to control point'],
  ['distancetocamera', 'Distance to camera'],
  ['positionbetweentwocontrolpoints', 'Position between two control points'],
  ['runtime', 'Runtime'],
  ['timeofday', 'Time of day'],
  ['particlesystemtime', 'Particle system time'],
] as const
const VECTORS = [
  ['color', 'Color'],
  ['position', 'Position'],
  ['velocity', 'Velocity'],
  ['controlpoint', 'Control point'],
  ['deltatocontrolpoint', 'Delta to control point'],
  ['directiontocontrolpoint', 'Direction to control point'],
] as const
/** What can only be read, so a remap offers it as an input but not as an output. */
const READ_ONLY = [
  'lifetimefraction',
  'distancetocamera',
  'runtime',
  'timeofday',
  'particlesystemtime',
]
const names = (values: readonly (readonly [string, string])[]) => values.map(([name]) => name)
const POINTED = [
  'distancetocontrolpoint',
  'positionbetweentwocontrolpoints',
  'controlpoint',
  'deltatocontrolpoint',
  'directiontocontrolpoint',
]
const between = ['positionbetweentwocontrolpoints']
const isVector = (key: string): ParticleCondition => ({
  key,
  is: [...names(VECTORS), 'layerorigin'],
})
const isScalar = (key: string): ParticleCondition => ({ ...isVector(key), not: true })
const AXES = [
  ['all', 'All'],
  ['x', 'X'],
  ['y', 'Y'],
  ['z', 'Z'],
] as const
const COMBINED = [
  ['sum', 'Sum'],
  ['average', 'Average'],
  ['max', 'Max'],
  ['min', 'Min'],
] as const

const remap = (input: string): readonly ParticleField[] => [
  select('input', 'Input', input, [...SCALARS, ...VECTORS, ['layerorigin', 'Layer origin']]),
  controlPoint('inputcontrolpoint0', 'Input point', 0, [{ key: 'input', is: POINTED }]),
  controlPoint('inputcontrolpoint1', 'Second input point', 1, [{ key: 'input', is: between }]),
  select('inputcomponent', 'Input component', 'all', [...AXES, ...COMBINED], [isVector('input')]),
  // One key in the file, a number or three as the input has
  number('inputrangemin', 'Input min', 0, { step: 0.1, when: [isScalar('input')] }),
  number('inputrangemax', 'Input max', 1, { step: 0.1, when: [isScalar('input')] }),
  vector('inputrangemin', 'Input min', '0 0 0', [isVector('input')]),
  vector('inputrangemax', 'Input max', '1 1 1', [isVector('input')]),
  flag(1, 'Clamp input value'),
  select('transformfunction', 'Transform', 'none', [
    ['none', 'None'],
    ['sine', 'Sine wave'],
    ['square', 'Square wave'],
    ['saw', 'Saw wave'],
    ['triangle', 'Triangle wave'],
    ['simplexnoise', 'Simplex noise'],
    ['fbmnoise', 'Organic FBM noise'],
  ]),
  number('transforminputscale', 'Transform scale', 2, {
    step: 0.1,
    when: [{ key: 'transformfunction', is: ['none'], not: true }],
  }),
  whole('transformoctaves', 'Octaves', 3, {
    min: 1,
    max: 8,
    when: [{ key: 'transformfunction', is: ['fbmnoise'] }],
  }),
  select('operation', 'Operation', 'multiply', [
    ['remap', 'Assign'],
    ['multiply', 'Multiply'],
    ['add', 'Add'],
    ['subtract', 'Subtract'],
  ]),
  select(
    'output',
    'Output',
    'size',
    [...SCALARS, ...VECTORS].filter(([name]) => !READ_ONLY.includes(name)),
  ),
  controlPoint('outputcontrolpoint0', 'Output point', 0, [{ key: 'output', is: POINTED }]),
  controlPoint('outputcontrolpoint1', 'Second output point', 1, [{ key: 'output', is: between }]),
  select('outputcomponent', 'Output component', 'all', AXES, [isVector('output')]),
  number('outputrangemin', 'Output min', 0, { step: 0.1, when: [isScalar('output')] }),
  number('outputrangemax', 'Output max', 1, { step: 0.1, when: [isScalar('output')] }),
  vector('outputrangemin', 'Output min', '0 0 0', [isVector('output')]),
  vector('outputrangemax', 'Output max', '1 1 1', [isVector('output')]),
  flag(2, 'Limit output to 0–1'),
]

const inherited = (value: string) =>
  select('input', 'Value', value, [
    ['setcolor', 'Set color'],
    ['multiplycolor', 'Multiply color'],
    ['setopacity', 'Set opacity'],
    ['multiplyopacity', 'Multiply opacity'],
    ['setcoloropacity', 'Set color and opacity'],
    ['multiplycoloropacity', 'Multiply color and opacity'],
    ['setvelocity', 'Set velocity'],
    ['addvelocity', 'Add velocity'],
    ['setsize', 'Set size'],
    ['multiplysize', 'Multiply size'],
    ['setrotation', 'Set rotation'],
    ['addrotation', 'Add rotation'],
    ['setangularvelocity', 'Set angular velocity'],
    ['addangularvelocity', 'Add angular velocity'],
  ])

const MOVES = ['movement', 'movementpath']
const SPINS = ['angularmovement']
const orientation: readonly ParticleField[] = [
  select('orientation', 'Orientation', 'screen', [
    ['screen', 'Screen'],
    ['fixed', 'Fixed'],
  ]),
  vector('axis', 'Axis', '0 0 1', [{ key: 'orientation', is: ['fixed'] }]),
]
const ropeUvs: readonly ParticleField[] = [
  number('uvscale', 'UV scale', 1, { min: 0.1, max: 3, step: 0.05, slider: true }),
  bool('uvscrolling', 'UV scrolling', false),
]

/**
 * Every element the editor offers, in Wallpaper Engine's order. Left out are the ones a 2D scene
 * cannot use: colliding with a 3D model's hitboxes or triangles.
 */
export const PARTICLE_ELEMENTS: Record<ParticleGroup, readonly ParticleElementType[]> = {
  renderer: [
    {
      name: 'sprite',
      label: 'Sprite',
      description: 'Draws every particle as a flat picture.',
      fields: orientation,
    },
    {
      name: 'spritetrail',
      label: 'Sprite trail',
      description: 'Stretches particles in the direction they move.',
      fields: [
        positive('length', 'Length', 0.05, { step: 0.01 }),
        positive('maxlength', 'Max length', 10, { step: 0.1 }),
        positive('minlength', 'Min length', 0, { step: 0.1 }),
      ],
    },
    {
      name: 'rope',
      label: 'Rope',
      description: 'Joins all particles into one line, in the order they appear.',
      fields: [
        whole('subdivision', 'Subdivision', 4, { max: 16, slider: true }),
        ...ropeUvs,
        bool('uvsmoothing', 'UV smoothing', true, [{ key: 'uvscrolling', not: true }]),
      ],
    },
    {
      name: 'ropetrail',
      label: 'Rope trail',
      description: 'Draws a line along the way each particle went.',
      fields: [
        positive('length', 'Length', 1, { step: 0.1 }),
        whole('segments', 'Segments', 4, { min: 2, max: 16, slider: true }),
        whole('subdivision', 'Subdivision', 1, { max: 16, slider: true }),
        ...ropeUvs,
        bool('fadealpha', 'Fade alpha', false, [{ key: 'uvscrolling' }]),
        bool('fadesize', 'Fade size', false, [{ key: 'uvscrolling' }]),
      ],
    },
  ],
  emitter: [
    {
      name: 'sphererandom',
      label: 'Sphere',
      description: 'New particles anywhere in a circle or sphere.',
      fields: [
        vector('origin', 'Offset', '0 0 0'),
        vector('directions', 'Directions', '1 1 0'),
        vector('sign', 'Sign', '0 0 0'),
        unit('cone', 'Cone', 0),
        positive('distancemin', 'Distance min', 0, { step: 1 }),
        positive('distancemax', 'Distance max', 256, { step: 1 }),
        controlPoint(),
        ...emission,
        ...speeds(0, 0),
        ...audio,
      ],
    },
    {
      name: 'boxrandom',
      label: 'Box',
      description: 'New particles anywhere in a rectangle.',
      fields: [
        vector('origin', 'Offset', '0 0 0'),
        vector('directions', 'Directions', '1 1 0'),
        vector('distancemin', 'Distance min', '0 0 0'),
        vector('distancemax', 'Distance max', '256 256 0'),
        controlPoint(),
        ...emission,
        ...speeds(0, 0),
        ...audio,
      ],
    },
    {
      name: 'layerpath',
      label: 'Layer path',
      description: 'New particles along a path, at random or one after another.',
      link: 'path',
      recent: true,
      fields: [
        select('sequential', 'Placement', 0, [
          [0, 'Random'],
          [1, 'Sequential'],
        ]),
        whole('sequencecount', 'Sequence count', 32, { min: 1, when: [{ key: 'sequential' }] }),
        { ...behavior, label: 'Sequence end', when: [{ key: 'sequential' }] },
        { ...exponent, when: [{ key: 'sequential', not: true }] },
        percent('start', 'Start', 0),
        percent('end', 'End', 1),
        ...emission,
        ...speeds(0, 0),
        vector('direction', 'Direction', '1 0 0', undefined, ['Along', 'Side', 'Depth']),
        ...audio,
      ],
    },
    {
      name: 'layerimage',
      label: 'Layer image',
      description: 'New particles all over a picture layer, where it can be seen.',
      link: 'image',
      recent: true,
      fields: [
        flag(0x10000, 'Copy layer color', undefined, true),
        flag(0x40000, 'Inherit layer motion'),
        number('speedmin', 'Motion min', 0.1, { step: 0.1, when: hasBit(0x40000) }),
        number('speedmax', 'Motion max', 0.2, { step: 0.1, when: hasBit(0x40000) }),
        flag(0x80000, 'Random offset'),
        vector('offsetmin', 'Offset min', '-5 -5 0', hasBit(0x80000)),
        vector('offsetmax', 'Offset max', '5 5 0', hasBit(0x80000)),
        ...emission,
        ...audio,
      ],
    },
  ],
  initializer: [
    {
      name: 'lifetimerandom',
      label: 'Lifetime',
      description: 'How many seconds each particle lasts.',
      fields: [
        positive('min', 'Min', 0, { step: 0.1 }),
        positive('max', 'Max', 1, { step: 0.1 }),
        exponent,
      ],
    },
    {
      name: 'sizerandom',
      label: 'Size',
      description: 'How large each particle is.',
      fields: [
        positive('min', 'Min', 5, { step: 1 }),
        positive('max', 'Max', 50, { step: 1 }),
        exponent,
      ],
    },
    {
      name: 'colorrandom',
      label: 'Color',
      description: 'A color between two others.',
      fields: [
        color('min', 'First color', '0 0 0', true),
        color('max', 'Second color', '255 255 255', true),
        exponent,
      ],
    },
    {
      name: 'hsvcolorrandom',
      label: 'HSV color',
      description: 'A color from a range of hues.',
      recent: true,
      fields: [
        unit('huemin', 'Hue min', 0),
        unit('huemax', 'Hue max', 1),
        whole('huesteps', 'Hue steps', 6, { min: 1, max: 30, slider: true }),
        unit('saturationmin', 'Saturation min', 0.5),
        unit('saturationmax', 'Saturation max', 1),
        unit('valuemin', 'Value min', 0.5),
        unit('valuemax', 'Value max', 1),
      ],
    },
    {
      name: 'colorlist',
      label: 'Color list',
      description: 'One of up to ten colors.',
      recent: true,
      fields: [
        { key: 'colors', label: 'Colors', control: 'colors', default: ['1 1 1'] },
        unit('huenoise', 'Hue noise', 0),
        unit('saturationnoise', 'Saturation noise', 0),
        unit('valuenoise', 'Value noise', 0),
      ],
    },
    {
      name: 'alpharandom',
      label: 'Opacity',
      description: 'How opaque each particle is.',
      fields: [unit('min', 'Min', 0.05), unit('max', 'Max', 1), exponent],
    },
    {
      name: 'velocityrandom',
      label: 'Velocity',
      description: 'The speed each particle starts with.',
      needs: MOVES,
      fields: [
        vector('min', 'Speed min', '-32 -32 0'),
        vector('max', 'Speed max', '32 32 0'),
        exponent,
      ],
    },
    {
      name: 'inheritcontrolpointvelocity',
      label: 'Inherit control point velocity',
      description: 'Part of the speed a control point moves at.',
      needs: MOVES,
      recent: true,
      fields: [
        number('min', 'Share min', 0.1, { step: 0.05 }),
        number('max', 'Share max', 0.2, { step: 0.05 }),
        controlPoint(),
      ],
    },
    {
      name: 'turbulentvelocityrandom',
      label: 'Turbulent velocity',
      description: 'A starting direction that winds around like smoke.',
      needs: MOVES,
      fields: [
        number('scale', 'Scale', 1, { min: 0, max: 2, step: 0.01, slider: true }),
        number('timescale', 'Noise speed', 1, { step: 0.1 }),
        number('offset', 'Offset', 0, { step: 0.1 }),
        ...speeds(100, 250),
        number('phasemin', 'Phase min', 0, { step: 0.1 }),
        number('phasemax', 'Phase max', 0.1, { step: 0.1 }),
        vector('forward', 'Forward', '0 1 0'),
        vector('right', 'Normal', '0 0 1'),
      ],
    },
    {
      name: 'rotationrandom',
      label: 'Rotation',
      description: 'The angle each particle starts at.',
      fields: [
        { ...vector('min', 'Min', '0 0 0'), degrees: true },
        { ...vector('max', 'Max', '0 0 6.28319'), degrees: true },
        exponent,
      ],
    },
    {
      name: 'positionoffsetrandom',
      label: 'Position offset',
      description: 'Moves new particles in an organic noise pattern.',
      recent: true,
      fields: [
        vector('directions', 'Directions', '1 1 0'),
        vector('sign', 'Sign', '0 0 0'),
        number('distance', 'Distance', 100, { step: 1 }),
        whole('octaves', 'Octaves', 6, { min: 1, max: 8, slider: true }),
        number('scale', 'Noise scale', 0.001, { step: 0.001 }),
        number('timescale', 'Noise speed', 1, { step: 0.1 }),
      ],
    },
    {
      name: 'angularvelocityrandom',
      label: 'Angular velocity',
      description: 'How fast each particle starts to spin.',
      needs: SPINS,
      fields: [vector('min', 'Speed min', '0 0 -5'), vector('max', 'Speed max', '0 0 5'), exponent],
    },
    {
      name: 'mapsequencearoundcontrolpoint',
      label: 'Position around control point',
      description: 'Places particles one after another on a circle.',
      recent: true,
      fields: [
        ...sequence({ scales: 1, restarts: 2 }),
        vector('axis', 'Axis', '0 0 1'),
        vector('speedmin', 'Speed min', '0 0 0', undefined, ['Along', 'Out', 'Axis']),
        vector('speedmax', 'Speed max', '0 0 0', undefined, ['Along', 'Out', 'Axis']),
        behavior,
        controlPoint(),
      ],
    },
    {
      name: 'mapsequencebetweencontrolpoints',
      label: 'Position between control points',
      description: 'Places particles one after another on a line or an arc.',
      recent: true,
      fields: [
        ...sequence({ scales: 16, restarts: 32 }),
        behavior,
        controlPoint('controlpointstart', 'From'),
        controlPoint('controlpointend', 'To', 1),
        flag(1, 'Reduce outer positions'),
        flag(2, 'Reduce outer velocities'),
        flag(4, 'Reduce outer sizes'),
        unit('sizereductionamount', 'Size reduction', 0.9, hasBit(4)),
        flag(8, 'Arc'),
        number('arcamount', 'Arc amount', 0.3, {
          min: -1,
          max: 1,
          step: 0.01,
          slider: true,
          when: hasBit(8),
        }),
        vector('arcdirection', 'Arc direction', '0 1 0', hasBit(8)),
      ],
    },
    {
      name: 'remapinitialvalue',
      label: 'Remap initial value',
      description: 'Turns one value into another when a particle is made.',
      recent: true,
      fields: remap('maxlifetime'),
    },
    {
      name: 'inheritinitialvaluefromevent',
      label: 'Inherit initial value from event',
      description: 'Copies a value of the parent particle that set this system off.',
      child: ['eventfollow', 'eventspawn', 'eventdeath'],
      recent: true,
      fields: [inherited('setcolor')],
    },
  ],
  operator: [
    {
      name: 'movement',
      label: 'Movement',
      description: 'Lets particles move, with gravity and drag.',
      fields: [
        vector('gravity', 'Gravity', '0 0 0'),
        flag(1, 'Worldspace'),
        number('drag', 'Drag', 0, { step: 0.1 }),
        positive('gravityspeedlimit', 'Gravity speed limit', 0, { step: 1 }),
        flag(2, 'Gravity only while moving'),
      ],
    },
    {
      name: 'movementpath',
      label: 'Move along path',
      description: 'Moves particles along a path. Takes the place of Movement.',
      link: 'path',
      recent: true,
      fields: [
        select('mode', 'Mode', 0, [
          [0, 'Exact'],
          [1, 'Additive'],
        ]),
        select('travelmode', 'Travel', 0, [
          [0, 'Distance speed'],
          [1, 'Progress speed (%/s)'],
          [2, 'Over lifetime'],
        ]),
        ...speeds(100, 100).map((field) => ({
          ...field,
          when: [{ key: 'travelmode', is: [2], not: true }],
        })),
        number('laps', 'Laps', 1, {
          min: 0,
          step: 0.5,
          when: [{ key: 'travelmode', is: [2] }],
        }),
        percent('start', 'Start', 0),
        percent('end', 'End', 1),
        select('endbehavior', 'End behavior', 0, [
          [0, 'Automatic'],
          [1, 'Stop'],
          [2, 'Repeat'],
          [3, 'Mirror'],
          [4, 'Delete'],
          [5, 'Release'],
        ]),
        vector('gravity', 'Gravity', '0 0 0'),
        flag(1, 'Worldspace'),
        number('drag', 'Drag', 0, { step: 0.1 }),
      ],
    },
    {
      name: 'forcepath',
      label: 'Force along path',
      description: 'Pushes particles along a path and pulls them to it.',
      link: 'path',
      needs: MOVES,
      recent: true,
      fields: [
        percent('start', 'Start', 0),
        percent('end', 'End', 1),
        number('strength', 'Tangent strength', 10, { step: 1 }),
        number('attraction', 'Attraction', 10, { step: 1 }),
        positive('damping', 'Damping', 0, { step: 0.1 }),
        positive('radius', 'Radius', 0, { step: 1 }),
      ],
    },
    {
      name: 'angularmovement',
      label: 'Angular movement',
      description: 'Lets particles spin.',
      fields: [vector('force', 'Force', '0 0 0'), number('drag', 'Drag', 0, { step: 0.1 })],
    },
    {
      name: 'alphafade',
      label: 'Alpha fade',
      description: 'Fades particles in and out.',
      fields: [unit('fadeintime', 'Fade-in time', 0.5), unit('fadeouttime', 'Fade-out time', 0.5)],
    },
    {
      name: 'sizechange',
      label: 'Size change',
      description: 'Grows or shrinks particles over their life.',
      fields: timed(
        number('startvalue', 'Start value', 1, { step: 0.1 }),
        number('endvalue', 'End value', 0, { step: 0.1 }),
      ),
    },
    {
      name: 'colorchange',
      label: 'Color change',
      description: 'Tints particles from one color to another.',
      fields: timed(
        color('startvalue', 'Start color', '1 1 1'),
        color('endvalue', 'End color', '0 0 0'),
      ),
    },
    {
      name: 'alphachange',
      label: 'Alpha change',
      description: 'Changes how opaque particles are over their life.',
      fields: timed(unit('startvalue', 'Start value', 1), unit('endvalue', 'End value', 0)),
    },
    {
      name: 'oscillateposition',
      label: 'Oscillate position',
      description: 'Sways particles back and forth.',
      fields: [vector('mask', 'Mask', '1 1 0'), ...oscillation(5, 0, 10, 1), ...blending],
    },
    {
      name: 'oscillatealpha',
      label: 'Oscillate alpha',
      description: 'Makes particles blink or shimmer.',
      fields: [...oscillation(10, 0, 1, 0.05), ...blending],
    },
    {
      name: 'oscillatesize',
      label: 'Oscillate size',
      description: 'Makes particles pulse.',
      fields: [...oscillation(10, 0.8, 1.2, 0.05), ...blending],
    },
    {
      name: 'controlpointattract',
      label: 'Control point force',
      description: 'Pulls particles to a control point, or pushes them away.',
      needs: MOVES,
      fields: [
        number('scale', 'Scale', 512, { step: 10 }),
        positive('threshold', 'Distance', 512, { step: 10 }),
        { ...controlPoint(), when: lacksBit(4) },
        flag(2, 'Reduce velocity near center', undefined, true),
        flag(1, 'Delete particles in center'),
        positive('deletethreshold', 'Deletion threshold', 15, { step: 1, when: hasBit(1) }),
        flag(4, 'Use the cursor'),
        number('lift', 'Lift', 0, { step: 10, when: hasBit(4) }),
        positive('maxdownwardspeed', 'Max downward speed', 0, { step: 10, when: hasBit(4) }),
      ],
    },
    {
      name: 'maintaindistancetocontrolpoint',
      label: 'Maintain distance to control point',
      description: 'Keeps particles on a circle around a control point.',
      recent: true,
      fields: [
        controlPoint(),
        positive('distance', 'Distance', 200, { step: 10 }),
        positive('variablestrength', 'Variable strength', 0, { step: 0.5 }),
        ...blending,
      ],
    },
    {
      name: 'maintaindistancebetweencontrolpoints',
      label: 'Maintain distance between control points',
      description: 'Moves and stretches particles with two control points.',
      recent: true,
      fields: [
        controlPoint('controlpointstart', 'From'),
        controlPoint('controlpointend', 'To', 1),
        ...blending,
      ],
    },
    {
      name: 'reducemovementnearcontrolpoint',
      label: 'Reduce movement near control point',
      description: 'Slows particles down near a control point.',
      needs: MOVES,
      recent: true,
      fields: [
        controlPoint(),
        positive('distanceinner', 'Distance inner', 100, { step: 10 }),
        positive('distanceouter', 'Distance outer', 350, { step: 10 }),
        positive('reductioninner', 'Reduction inner', 100, { step: 1 }),
        positive('reductionouter', 'Reduction outer', 0, { step: 1 }),
        ...blending,
      ],
    },
    {
      name: 'turbulence',
      label: 'Turbulence',
      description: 'Pushes particles around in swirls.',
      needs: MOVES,
      fields: [
        number('timescale', 'Noise speed', 20, { step: 1 }),
        number('scale', 'Noise scale', 0.01, { step: 0.001 }),
        vector('mask', 'Mask', '1 1 0'),
        ...speeds(500, 1000),
        number('phasemin', 'Phase min', 0, { step: 0.1 }),
        number('phasemax', 'Phase max', 0, { step: 0.1 }),
        ...audio,
        ...blending,
      ],
    },
    {
      name: 'vortex_v2',
      label: 'Vortex',
      description: 'Whirls particles around a control point.',
      needs: MOVES,
      fields: [
        vector('axis', 'Axis', '0 0 1'),
        flag(4, 'Ring shape'),
        positive('distanceinner', 'Distance inner', 500, { step: 10, when: lacksBit(4) }),
        positive('distanceouter', 'Distance outer', 650, { step: 10, when: lacksBit(4) }),
        positive('ringradius', 'Ring radius', 300, { step: 10, when: hasBit(4) }),
        positive('ringwidth', 'Ring width', 50, { step: 10, when: hasBit(4) }),
        positive('ringpulldistance', 'Ring pull distance', 50, { step: 10, when: hasBit(4) }),
        number('ringpullforce', 'Ring pull force', 10, { step: 1, when: hasBit(4) }),
        number('speedinner', 'Speed inner', 2500, { step: 100 }),
        number('speedouter', 'Speed outer', 0, { step: 100 }),
        flag(1, 'Infinite axis'),
        controlPoint(),
        flag(2, 'Maintain distance to center'),
        unit('centerforce', 'Center force', 1, hasBit(2)),
        ...audio,
        ...blending,
      ],
    },
    {
      name: 'boids',
      label: 'Boids',
      description: 'Groups particles into flocks.',
      needs: MOVES,
      recent: true,
      fields: [
        positive('neighborthreshold', 'Neighbor threshold', 50, { step: 5 }),
        positive('separationthreshold', 'Separation threshold', 20, { step: 5 }),
        number('separationfactor', 'Separation factor', 0, { step: 1 }),
        number('cohesionfactor', 'Cohesion factor', 2, { step: 0.5 }),
        number('alignmentfactor', 'Alignment factor', 1, { step: 0.5 }),
        flag(1, 'Clamp speed', undefined, true),
        positive('maxspeed', 'Max speed', 500, { step: 10, when: hasBit(1) }),
      ],
    },
    {
      name: 'capvelocity',
      label: 'Cap velocity',
      description: 'Keeps particles under a speed.',
      needs: MOVES,
      recent: true,
      fields: [positive('maxspeed', 'Max speed', 100, { step: 10 }), ...blending],
    },
    {
      name: 'remapvalue',
      label: 'Remap value',
      description: 'Turns one value into another on every frame.',
      recent: true,
      fields: [...remap('lifetimefraction'), ...blending],
    },
    {
      name: 'inheritvaluefromevent',
      label: 'Inherit value from event',
      description: 'Keeps copying a value of the parent particle this system follows.',
      child: ['eventfollow', 'eventspawn'],
      recent: true,
      fields: [inherited('setcoloropacity'), ...blending],
    },
    {
      name: 'collisionplane',
      label: 'Collision plane',
      description: 'An endless wall particles cannot pass.',
      recent: true,
      needs: MOVES,
      fields: [
        vector('plane', 'Plane', '0 1 0'),
        number('distance', 'Distance', -150, { step: 10 }),
        ...collision,
        ...locked,
      ],
    },
    {
      name: 'collisionquad',
      label: 'Collision rectangle',
      description: 'A wall of limited size that stops particles from one side.',
      needs: MOVES,
      recent: true,
      fields: [
        vector('origin', 'Origin', '0 -150 0', lacksBit(1)),
        vector('plane', 'Plane', '0 1 0'),
        vector('forward', 'Forward', '0 0 1'),
        vector('size', 'Size', '200 200', undefined, ['Width', 'Depth']),
        ...collision,
        ...locked,
      ],
    },
    {
      name: 'collisionsphere',
      label: 'Collision sphere',
      description: 'A ball particles cannot enter.',
      needs: MOVES,
      recent: true,
      fields: [
        vector('origin', 'Origin', '0 -150 0', lacksBit(1)),
        positive('radius', 'Radius', 50, { step: 10 }),
        ...collision,
        ...locked,
      ],
    },
    {
      name: 'collisionbounds',
      label: 'Collision bounds',
      description: 'Keeps particles inside the canvas.',
      needs: MOVES,
      recent: true,
      fields: collision,
    },
  ],
}

// ── Settings of the whole system ───────────────────────────────────────────

const LIT: When = [{ key: 'LIGHTING' }]
/** The material's switches, which go in its `combos`, and its numbers in `constantshadervalues`. */
export const PARTICLE_MATERIAL_FIELDS: readonly ParticleField[] = [
  select('blending', 'Blending', 'additive', [
    ['additive', 'Additive'],
    ['translucent', 'Translucent'],
    ['normal', 'Normal'],
  ]),
  positive('ui_editor_properties_overbright', 'Overbright', 1, {
    max: 5,
    step: 0.05,
    slider: true,
  }),
  bool('REFRACT', 'Refract', false),
  number('ui_editor_properties_refract_amount', 'Refract amount', 0.05, {
    min: -1,
    max: 1,
    step: 0.01,
    slider: true,
    when: [{ key: 'REFRACT' }],
  }),
  bool('CUTOUT', 'Cutout', false),
  unit('ui_editor_properties_cutout_start', 'Cutout start', 0.1, [{ key: 'CUTOUT' }]),
  unit('ui_editor_properties_cutout_end', 'Cutout end', 0.2, [{ key: 'CUTOUT' }]),
  unit('ui_editor_properties_cutout_opacity', 'Cutout opacity', 1, [{ key: 'CUTOUT' }]),
  bool('LIGHTING', 'Lighting', false),
  bool('AMBIENTLIGHTING', 'Ambient light', true, LIT),
  bool('DOUBLESIDEDLIGHTING', 'Double-sided lighting', false, LIT),
]

/** The bit of a system's `flags` that draws its near particles larger. */
export const PARTICLE_PERSPECTIVE = 4

export const PARTICLE_SYSTEM_FIELDS: readonly ParticleField[] = [
  whole('maxcount', 'Max count', 500, { min: 1, max: 20000 }),
  whole('starttime', 'Start time (s)', 0, { max: 120 }),
  flag(1, 'Worldspace'),
  flag(PARTICLE_PERSPECTIVE, 'Perspective rendering'),
  select('animationmode', 'Sprite sheet', 'sequence', [
    ['sequence', 'Sequence'],
    ['randomframe', 'Random frame'],
  ]),
  positive('sequencemultiplier', 'Sequence multiplier', 1, {
    step: 0.1,
    when: [{ key: 'animationmode', is: ['sequence'] }],
  }),
  flag(2, 'No frame blending', [{ key: 'animationmode', is: ['sequence'] }]),
  flag(8, 'Ignore layer color'),
  flag(32, 'Ignore layer count'),
  flag(64, 'Ignore layer lifetime'),
  flag(128, 'Ignore layer size'),
  flag(16, 'Ignore layer speed'),
]

export const PARTICLE_CONTROL_POINT_FIELDS: readonly ParticleField[] = [
  vector('offset', 'Offset', '0 0 0'),
  { ...vector('angles', 'Angles', '0 0 0'), degrees: true },
  flag(1, 'Lock to pointer'),
  flag(2, 'Worldspace'),
]
/** What a child system's control points have besides. */
export const PARTICLE_CHILD_POINT_FIELDS: readonly ParticleField[] = [
  flag(4, 'Copy from parent'),
  controlPoint('parentcontrolpoint', 'Parent control point', 0, hasBit(4)),
]

const COPIES: When = [{ key: 'type', is: ['static'], not: true }]
export const PARTICLE_CHILD_FIELDS: readonly ParticleField[] = [
  select('type', 'Type', 'static', [
    ['static', 'Static'],
    ['eventfollow', 'Event follow'],
    ['eventspawn', 'Event spawn'],
    ['eventdeath', 'Event death'],
  ]),
  vector('origin', 'Offset', '0 0 0'),
  number('scale', 'Scale', 1, { min: 0, step: 0.1 }),
  whole('maxcount', 'Max count', 10, { min: 1, when: COPIES }),
  unit('probability', 'Probability', 1, COPIES),
  flag(1, 'Control points from particles'),
  whole('controlpointstartindex', 'First control point', 0, { max: 7, when: hasBit(1) }),
  flag(2, 'Restart with periodic emission', [{ key: 'type', is: ['static'] }]),
]

// ── A system as a project saves it ─────────────────────────────────────────

/** A field's value, as the particle file holds it. */
export const ParticleValue = Schema.Union([
  Schema.Finite,
  Schema.Boolean,
  Schema.String,
  Schema.Array(Schema.String),
])
export type ParticleValue = typeof ParticleValue.Type
/** Fields by their key in the particle file. What a preset has and the editor does not know is kept. */
export const ParticleValues = Schema.Record(Schema.String, ParticleValue)
export type ParticleValues = typeof ParticleValues.Type

const ElementId = Schema.Int.check(Schema.isGreaterThan(0))
export const MakerParticleElement = Schema.Struct({
  /** Unique within its system. */
  id: ElementId,
  name: Schema.String.check(Schema.isPattern(/^[a-z0-9_]+$/)),
  values: ParticleValues,
})
export type MakerParticleElement = typeof MakerParticleElement.Type
const Elements = Schema.Array(MakerParticleElement)

/** A picture imported in the project, or one of Wallpaper Engine's own as `particle/…`. */
const ParticleTexture = Schema.String.check(
  Schema.isPattern(/^(?!.*\.\.)[A-Za-z0-9_-]+(\/[A-Za-z0-9_ .-]+)*$/),
)
/** How a still picture is cut into frames, left to right and top to bottom. */
export const MakerParticleSheet = Schema.Struct({
  columns: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 64 })),
  rows: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 64 })),
  frames: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 4096 })),
})
export type MakerParticleSheet = typeof MakerParticleSheet.Type

export interface MakerParticleChild {
  readonly id: number
  readonly name: string
  readonly values: ParticleValues
  readonly system: MakerParticleSystem
}

/** Everything a particle file and its material hold, with its child systems inside. */
export type MakerParticleSystem = {
  readonly material: {
    readonly texture: string
    /** Bends the light, or what is behind, as Refract or Lighting use it. */
    readonly normal?: string
    readonly sheet?: MakerParticleSheet
    readonly values: ParticleValues
  }
  /** `PARTICLE_SYSTEM_FIELDS` */
  readonly values: ParticleValues
  readonly renderer: readonly MakerParticleElement[]
  readonly emitter: readonly MakerParticleElement[]
  readonly initializer: readonly MakerParticleElement[]
  readonly operator: readonly MakerParticleElement[]
  /** By their number, 0 to 7. */
  readonly points: { readonly [id: string]: ParticleValues }
  readonly children: readonly MakerParticleChild[]
}

/** The renderer reads children no deeper than this. */
export const PARTICLE_MAX_DEPTH = 4

export const MakerParticleSystem: Schema.Codec<MakerParticleSystem> = Schema.Struct({
  material: Schema.Struct({
    texture: ParticleTexture,
    normal: Schema.optional(ParticleTexture),
    sheet: Schema.optional(MakerParticleSheet),
    values: ParticleValues,
  }),
  values: ParticleValues,
  renderer: Elements,
  emitter: Elements,
  initializer: Elements,
  operator: Elements,
  points: Schema.Record(Schema.String.check(Schema.isPattern(/^[0-7]$/)), ParticleValues),
  children: Schema.Array(
    Schema.Struct({
      id: ElementId,
      name: Schema.String,
      values: ParticleValues,
      system: Schema.suspend((): Schema.Codec<MakerParticleSystem> => MakerParticleSystem),
    }),
  ),
})

/** The layers a particle layer's elements take a path or a picture from, by id. */
export const MakerParticleLinks = Schema.Struct({
  path: Schema.optional(ElementId),
  image: Schema.optional(ElementId),
})
export type MakerParticleLinks = typeof MakerParticleLinks.Type

/** The preset id of a system that did not start from one. */
export const CUSTOM_PARTICLES = 'custom'

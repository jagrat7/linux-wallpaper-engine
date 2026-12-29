// What the Insert menu puts in a shader: Wallpaper Engine's own snippets for uniforms and combos
// that show up as settings (its shader editor's Add Variable, Add Texture and Add Include).

interface Snippet {
  label: string
  /** The line, given a number no other setting of the shader has. */
  text: (number: number) => string
}

const uniform = (type: string, name: string, annotation: Record<string, unknown>) => {
  const { label, material = label } = annotation
  return (number: number) =>
    `uniform ${type} ${name}${number}; // ${JSON.stringify({
      ...annotation,
      material: `${String(material).toLowerCase().replaceAll(' ', '_')}${number}`,
    })}\n`
}

const texture = (annotation: Record<string, unknown>) => (number: number) =>
  `uniform sampler2D g_Texture${number}; // ${JSON.stringify(annotation)}\n`

const combo = (options?: Record<string, number>) => (number: number) =>
  `// [COMBO] ${JSON.stringify({
    material: options ? 'My options' : 'My checkbox',
    combo: `MYCOMBO${number}`,
    type: 'options',
    default: 0,
    ...(options && { options }),
  })}\n`

const include = (file: string): Snippet => ({
  label: file,
  text: () => `#include "${file}"\n`,
})

export const SHADER_SNIPPETS: Array<{ title: string; textures?: boolean; items: Snippet[] }> = [
  {
    title: 'Setting',
    items: [
      {
        label: 'Slider',
        text: uniform('float', 'u_Slider', { label: 'My slider', default: 1, range: [0, 1] }),
      },
      {
        label: 'Whole number slider',
        text: uniform('float', 'u_Count', {
          label: 'My count',
          int: true,
          default: 1,
          range: [0, 10],
        }),
      },
      {
        label: 'Color',
        text: uniform('vec3', 'u_Color', { label: 'My color', type: 'color', default: '1 1 1' }),
      },
      {
        label: 'Vector',
        text: uniform('vec2', 'u_Offset', { label: 'My offset', default: '0 0' }),
      },
      { label: 'Checkbox', text: combo() },
      { label: 'Options', text: combo({ 'Option A': 0, 'Option B': 1, 'Option C': 2 }) },
    ],
  },
  {
    title: 'Texture',
    textures: true,
    items: [
      { label: 'Picture', text: texture({ label: 'Picture', default: 'util/white' }) },
      {
        label: 'Painted mask',
        text: texture({
          label: 'Opacity mask',
          mode: 'opacitymask',
          default: 'util/white',
          paintdefaultcolor: '0 0 0 1',
        }),
      },
      {
        label: 'Flow map',
        text: texture({ label: 'Flow map', mode: 'flowmask', default: 'util/noflow' }),
      },
      { label: 'Uniform noise', text: texture({ label: 'Noise', default: 'util/uniform_256' }) },
      { label: 'Perlin noise', text: texture({ label: 'Noise', default: 'util/perlin_256' }) },
    ],
  },
  {
    title: 'Include',
    items: ['common.h', 'common_blending.h', 'common_fragment.h', 'common_vertex.h'].map(include),
  },
]

/** The next free number for a snippet's name: past every texture slot, or every name ending in one. */
export function snippetNumber(source: string, textures = false): number {
  const used = textures
    ? source.matchAll(/\bg_Texture(\d+)\b/g)
    : source.matchAll(/\b(?:u_[A-Za-z]+|MYCOMBO)(\d+)\b/g)
  return Math.max(0, ...[...used].map(([, number]) => Number(number))) + 1
}

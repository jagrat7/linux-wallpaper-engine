import type { ModelMesh } from '@wallpaperx/puppet/model'
import type { PuppetPose } from '@wallpaperx/puppet/pose'

// Draws a puppet's mesh with its picture on a canvas, as the renderer does.

const VERTEX = `#version 300 es
in vec2 place;
in vec2 uv;
in vec4 tint;
uniform vec4 view;
out vec2 at;
out vec4 shade;
void main () {
  at = uv;
  shade = tint;
  gl_Position = vec4 (place * view.xy + view.zw, 0.0, 1.0);
}`
const FRAGMENT = `#version 300 es
precision highp float;
in vec2 at;
in vec4 shade;
uniform sampler2D picture;
uniform float colored;
out vec4 color;
void main () {
  vec4 shown = texture (picture, at);
  // Weights lie over the picture as a color each; the picture's own light and dark stay visible
  float light = dot (shown.rgb, vec3 (0.3, 0.59, 0.11));
  shown.rgb = mix (shown.rgb, shade.rgb * (0.45 + light * 0.55), colored);
  color = vec4 (shown.rgb, 1.0) * shown.a * shade.a;
}`

export interface MeshView {
  draw(this: void, scene: MeshScene): void
  dispose(this: void): void
}
export interface MeshScene {
  mesh: ModelMesh
  pose: PuppetPose
  /** A color for each vertex, three numbers from 0 to 1, shown over the picture. */
  colors?: Float32Array | null
  /** Parts drawn faintly, by their place in the mesh. */
  faint?: ReadonlySet<number>
  /** Canvas pixels per picture pixel, and where the picture's middle is on the canvas. */
  scale: number
  middle: readonly [number, number]
}

/** Null where the browser has no WebGL 2. */
export function createMeshView(
  canvas: HTMLCanvasElement,
  picture: TexImageSource,
): MeshView | null {
  const gl = canvas.getContext('webgl2', { premultipliedAlpha: true, antialias: true })
  if (!gl) return null
  const program = gl.createProgram()
  for (const [type, code] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, FRAGMENT],
  ] as const) {
    const shader = gl.createShader(type)
    if (!shader) return null
    gl.shaderSource(shader, code)
    gl.compileShader(shader)
    gl.attachShader(program, shader)
  }
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null
  gl.useProgram(program)

  const texture = gl.createTexture()
  gl.bindTexture(gl.TEXTURE_2D, texture)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, picture)
  gl.generateMipmap(gl.TEXTURE_2D)
  for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) {
    gl.texParameteri(gl.TEXTURE_2D, side, gl.CLAMP_TO_EDGE)
  }
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)

  const vertices = gl.createBuffer()
  const triangles = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, vertices)
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, triangles)
  // Place, spot on the picture, and color with opacity
  const attributes = [
    ['place', 2, 0],
    ['uv', 2, 2],
    ['tint', 4, 4],
  ] as const
  for (const [name, size, from] of attributes) {
    const at = gl.getAttribLocation(program, name)
    gl.enableVertexAttribArray(at)
    gl.vertexAttribPointer(at, size, gl.FLOAT, false, 32, from * 4)
  }
  const view = gl.getUniformLocation(program, 'view')
  const colored = gl.getUniformLocation(program, 'colored')
  gl.enable(gl.BLEND)
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)

  return {
    draw: ({ mesh, pose, colors, faint, scale, middle }) => {
      const count = pose.positions.length / 3
      const parts = mesh.parts ?? []
      const data = new Float32Array(count * 8)
      for (let vertex = 0; vertex < count; vertex++) {
        data[vertex * 8] = pose.positions[vertex * 3]
        data[vertex * 8 + 1] = pose.positions[vertex * 3 + 1]
        data[vertex * 8 + 2] = mesh.uvs[vertex * 2]
        data[vertex * 8 + 3] = mesh.uvs[vertex * 2 + 1]
        for (let part = 0; part < 3; part++) {
          data[vertex * 8 + 4 + part] = colors ? colors[vertex * 3 + part] : 1
        }
        data[vertex * 8 + 7] = pose.alphas[vertex]
      }
      for (const part of faint ?? []) {
        const { first, count: size } = parts[part]
        for (const vertex of new Set(Array.from(mesh.indices).slice(first, first + size))) {
          data[vertex * 8 + 7] *= 0.35
        }
      }
      gl.viewport(0, 0, canvas.width, canvas.height)
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW)
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, Uint16Array.from(mesh.indices), gl.DYNAMIC_DRAW)
      gl.uniform1f(colored, colors ? 0.75 : 0)
      gl.uniform4f(
        view,
        (2 * scale) / canvas.width,
        (2 * scale) / canvas.height,
        (2 * middle[0]) / canvas.width - 1,
        1 - (2 * middle[1]) / canvas.height,
      )
      for (const part of pose.order) {
        const { first, count: size } = parts[part]
        gl.drawElements(gl.TRIANGLES, size, gl.UNSIGNED_SHORT, first * 2)
      }
    },
    dispose: () => {
      gl.deleteTexture(texture)
      gl.deleteBuffer(vertices)
      gl.deleteBuffer(triangles)
      gl.deleteProgram(program)
    },
  }
}

/** A color for each bone, told apart by turning around the wheel. */
export const boneColor = (bone: number) => {
  const hue = (bone * 0.381966 + 0.02) % 1
  const part = (shift: number) => {
    const at = (hue + shift) % 1
    return Math.min(1, Math.max(0, Math.abs(at * 6 - 3) - 1)) * 0.75 + 0.2
  }
  return [part(0), part(2 / 3), part(1 / 3)] as const
}
export const boneCss = (bone: number) =>
  `rgb(${boneColor(bone)
    .map((part) => Math.round(part * 255))
    .join(' ')})`

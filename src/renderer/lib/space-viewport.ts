import {
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  Color,
  DoubleSide,
  EdgesGeometry,
  Euler,
  Float32BufferAttribute,
  GridHelper,
  Group,
  LineBasicMaterial,
  LineSegments,
  MathUtils,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  PerspectiveCamera,
  PlaneGeometry,
  Raycaster,
  Scene,
  Sprite,
  SpriteMaterial,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three'
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js'
import {
  MAKER_LIGHT_DEFAULTS,
  type MakerDocument,
  type MakerLayer,
} from '@wallpaperx/contracts/maker'
import type { MakerCameraPose, MakerPlace } from '@wallpaperx/contracts/maker-space'
import { layerBox } from './maker'
import type { CanvasTool } from './maker-layers'
import { cameraPose, groupMatrix, matrixPlace, placeAt, toVector, worldMatrix } from './maker-space'

/** What the viewport draws over the preview. */
export interface SpaceState {
  document: MakerDocument
  selected: number | null
  pose: MakerCameraPose
  tool: CanvasTool
  /** Turns the handles with the layer rather than with the scene. */
  local: boolean
  grid: boolean
  boxes: boolean
  /** Where the timeline is, in seconds. */
  seconds: number
  /** The camera layer it is looked through, which is not drawn. */
  through: number | null
  path: number | null
  /** The part of the picked layer's place that can be moved. */
  locked: boolean
}

interface Handlers {
  onPick: (id: number | null) => void
  onPlace: (id: number, place: MakerPlace) => void
  onView: (pose: MakerCameraPose, done: boolean) => void
}

const HANDLES = { move: 'translate', rotate: 'rotate', scale: 'scale' } as const
const PARTS = { translate: 'origin', rotate: 'rotation', scale: 'scale' } as const
const WHITE = new Color('#ffffff')
const LOOK_SPEED = 0.0035
const MOVE_KEYS: Record<string, [number, number, number]> = {
  KeyW: [0, 0, -1],
  KeyS: [0, 0, 1],
  KeyA: [-1, 0, 0],
  KeyD: [1, 0, 0],
  KeyE: [0, 1, 0],
  KeyQ: [0, -1, 0],
}

const segments = (points: readonly (readonly number[])[]) => {
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(points.flat(), 3))
  return geometry
}

/** Line pairs of a circle around an axis, 0 for X. */
const circle = (axis: number, radius: number, at = 0) => {
  const point = (step: number) => {
    const angle = (step / 48) * Math.PI * 2
    const values = [0, 0, 0]
    values[axis] = at
    values[(axis + 1) % 3] = Math.cos(angle) * radius
    values[(axis + 2) % 3] = Math.sin(angle) * radius
    return values
  }
  return Array.from({ length: 48 }, (_, step) => [point(step), point(step + 1)]).flat()
}

/** A round marker for a layer without a size of its own. */
function dot() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 64
  const context = canvas.getContext('2d')
  if (context) {
    context.arc(32, 32, 22, 0, Math.PI * 2)
    context.fillStyle = '#fff'
    context.fill()
    context.lineWidth = 6
    context.strokeStyle = '#000a'
    context.stroke()
  }
  return new CanvasTexture(canvas)
}

const lightShape = (layer: Extract<MakerLayer, { kind: 'light' }>, picked: boolean) => {
  if (layer.shape === 'tube') {
    return [
      [0, 0, 0],
      [layer.length ?? 2, 0, 0],
    ]
  }
  if (layer.shape === 'directional') {
    // A bundle of rays along the light's own X
    return [
      [0, 0],
      [0.2, 0],
      [-0.2, 0],
      [0, 0.2],
      [0, -0.2],
    ].flatMap(([y, z]) => [
      [0, y, z],
      [1.2, y, z],
    ])
  }
  if (!picked) return []
  const reach = layer.radius
  if (layer.shape === 'point') return [0, 1, 2].flatMap((axis) => circle(axis, reach))
  const cone = layer.cone ?? MAKER_LIGHT_DEFAULTS.cone
  return cone.flatMap((degrees) => {
    const angle = MathUtils.degToRad(Math.min(degrees, 89))
    const [along, across] = [Math.cos(angle) * reach, Math.sin(angle) * reach]
    const rim = circle(0, across, along)
    return [...rim, ...[0, 24, 48, 72].flatMap((index) => [[0, 0, 0], rim[index]])]
  })
}

/** The pyramid a camera sees through, a unit deep. */
const frustum = (fov: number, aspect: number) => {
  const up = Math.tan(MathUtils.degToRad(fov) / 2)
  const corners = [
    [-up * aspect, -up, -1],
    [up * aspect, -up, -1],
    [up * aspect, up, -1],
    [-up * aspect, up, -1],
  ]
  return [
    ...corners.flatMap((corner, index) => [[0, 0, 0], corner, corner, corners[(index + 1) % 4]]),
    [-up * 0.3, up * 1.15, -1],
    [0, up * 1.5, -1],
    [0, up * 1.5, -1],
    [up * 0.3, up * 1.15, -1],
  ]
}

/**
 * The 3D editor's handles, drawn over the preview from the same view. The renderer draws the scene
 * itself; this only outlines the layers, moves the picked one, and lets the view be moved:
 * right-drag looks around, with W A S D Q E to fly, Alt-drag circles what is looked at, the
 * middle button slides, and the wheel goes nearer.
 */
export class SpaceViewport {
  private readonly renderer: WebGLRenderer
  private readonly scene = new Scene()
  private readonly camera = new PerspectiveCamera()
  private readonly controls: TransformControls
  private readonly layers = new Group()
  private readonly grid = new GridHelper(20, 20, 0x888888, 0x666666)
  private readonly marker = dot()
  /** Stands where the picked layer is, for the handles to move. */
  private readonly held = new Object3D()
  private state: SpaceState | null = null
  private readonly events = new AbortController()
  private readonly observer: ResizeObserver
  private frame = 0
  private drag: { button: number; x: number; y: number; moved: boolean; orbit: boolean } | null =
    null
  private readonly pressed = new Set<string>()
  private speed = 3
  private flying = 0
  private accent = new Color('#4f9dff')

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly handlers: Handlers,
  ) {
    this.renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true })
    this.renderer.setPixelRatio(window.devicePixelRatio)
    this.controls = new TransformControls(this.camera, canvas)
    const material = [this.grid.material].flat()
    for (const line of material) Object.assign(line, { transparent: true, opacity: 0.35 })
    this.scene.add(this.grid, this.layers, this.held, this.controls.getHelper())
    this.controls.addEventListener('change', () => this.draw())
    this.controls.addEventListener('objectChange', () => this.placeHeld())
    const { signal } = this.events
    const listen = canvas.addEventListener.bind(canvas)
    listen('pointerdown', this.press, { signal })
    listen('pointermove', this.move, { signal })
    listen('pointerup', this.release, { signal })
    listen('lostpointercapture', () => this.letGo(), { signal })
    listen('wheel', this.wheel, { signal, passive: false })
    listen('contextmenu', (event) => event.preventDefault(), { signal })
    window.addEventListener('keydown', this.key, { signal, capture: true })
    window.addEventListener('keyup', this.key, { signal, capture: true })
    this.observer = new ResizeObserver(() => this.draw())
    this.observer.observe(canvas)
  }

  dispose() {
    this.events.abort()
    this.observer.disconnect()
    cancelAnimationFrame(this.frame)
    cancelAnimationFrame(this.flying)
    this.controls.dispose()
    this.clear()
    this.marker.dispose()
    this.renderer.dispose()
  }

  update(state: SpaceState) {
    this.state = state
    const accent = getComputedStyle(this.canvas).getPropertyValue('--space-accent').trim()
    if (accent) this.accent = new Color(accent)
    this.view(state.pose)
    this.grid.visible = state.grid
    this.build(state)
    const picked = state.document.layers.find(({ id }) => id === state.selected)
    const handle = state.tool === 'select' ? null : HANDLES[state.tool]
    const movable =
      picked &&
      handle &&
      !state.locked &&
      picked.id !== state.through &&
      !['sound', 'path'].includes(picked.kind) &&
      !(handle === 'scale' && ['light', 'camera'].includes(picked.kind)) &&
      !(handle === 'rotate' && picked.kind === 'light' && picked.shape === 'point')
    if (movable) {
      this.controls.setMode(handle)
      this.controls.setSpace(state.local ? 'local' : 'world')
      if (!this.controls.dragging) {
        worldMatrix(state.document, picked, state.seconds).decompose(
          this.held.position,
          this.held.quaternion,
          this.held.scale,
        )
        this.held.updateMatrixWorld()
      }
      this.controls.attach(this.held)
    } else this.controls.detach()
    this.draw()
  }

  private view({ eye, center, up, fov }: MakerCameraPose) {
    const { width, height } = this.state!.document
    this.camera.fov = fov
    this.camera.aspect = width / height
    this.camera.near = 0.01
    this.camera.far = 10_000
    this.camera.position.set(...eye)
    this.camera.up.set(...up)
    this.camera.lookAt(...center)
    this.camera.updateProjectionMatrix()
    this.camera.updateMatrixWorld()
  }

  private clear() {
    this.layers.traverse((object) => {
      if (object instanceof Mesh || object instanceof LineSegments || object instanceof Sprite) {
        if (!(object instanceof Sprite)) object.geometry.dispose()
        for (const material of [object.material].flat()) material.dispose()
      }
    })
    this.layers.clear()
  }

  private build({ document, selected, seconds, through, path, boxes }: SpaceState) {
    this.clear()
    for (const layer of document.layers) {
      if (layer.kind === 'sound' || layer.kind === 'path') continue
      const picked = layer.id === selected
      const object = new Group()
      object.userData.layer = layer.id
      object.matrixAutoUpdate = false
      object.matrix.copy(worldMatrix(document, layer, seconds))
      this.layers.add(object)
      const lines = (points: readonly (readonly number[])[], color = WHITE, opacity = 0.7) => {
        if (points.length === 0) return
        const material = new LineBasicMaterial({
          color: picked ? this.accent : color,
          transparent: true,
          opacity: picked ? 1 : opacity,
          depthTest: false,
        })
        object.add(new LineSegments(segments(points), material))
      }
      if (layer.kind === 'camera') {
        // Its lines are as long wherever it is, whatever its group's size
        object.matrix.copy(this.unscaled(object.matrix))
        if (layer.id !== through) lines(frustum(layer.fov, document.width / document.height))
        if (picked) this.shots(document, layer, path)
        if (layer.id === through) continue
      }
      if (layer.kind === 'sprite' && layer.facing === 'screen') {
        // Turned as the renderer turns it, to the viewer
        const scale = new Vector3().setFromMatrixScale(object.matrix)
        const at = new Vector3().setFromMatrixPosition(object.matrix)
        object.matrix.compose(at, this.camera.quaternion, scale)
      }
      const extent = this.outline(document, layer)
      if (extent) {
        const [geometry, offset] = extent
        geometry.translate(offset.x, offset.y, offset.z)
        // Seen by the pointer only
        const face = new Mesh(
          geometry,
          new MeshBasicMaterial({ side: DoubleSide, colorWrite: false, depthWrite: false }),
        )
        object.add(face)
        if (picked && boxes) {
          object.add(
            new LineSegments(
              new EdgesGeometry(geometry),
              new LineBasicMaterial({ color: this.accent, depthTest: false }),
            ),
          )
        }
        continue
      }
      if (layer.kind === 'light') {
        object.matrix.copy(this.unscaled(object.matrix))
        const color = new Color().setRGB(...toTriple(layer.color))
        if (boxes || picked) lines(lightShape(layer, picked), color, 0.9)
      }
      const sprite = new Sprite(
        new SpriteMaterial({
          map: this.marker,
          color: picked
            ? this.accent
            : layer.kind === 'light'
              ? new Color().setRGB(...toTriple(layer.color))
              : WHITE,
          sizeAttenuation: false,
          depthTest: false,
          opacity: layer.visible ? 1 : 0.4,
        }),
      )
      const size = 0.03
      // The marker keeps its size on screen however large the layer is
      const scale = new Vector3().setFromMatrixScale(object.matrix)
      sprite.scale.set(size / (scale.x || 1), size / (scale.y || 1), 1)
      if (boxes || picked) object.add(sprite)
    }
  }

  private unscaled(matrix: Matrix4) {
    return new Matrix4().extractRotation(matrix).copyPosition(matrix)
  }

  /** The solid or flat shape a layer covers, and its middle, in the layer's own units. */
  private outline(
    document: MakerDocument,
    layer: MakerLayer,
  ): [BoxGeometry | PlaneGeometry, Vector3] | null {
    if (layer.kind === 'model') {
      const half = layer.extent / 2
      const [x0, y0, z0, x1, y1, z1] = layer.bounds ?? [-half, -half, -half, half, half, half]
      return [
        new BoxGeometry(x1 - x0 || 1e-3, y1 - y0 || 1e-3, z1 - z0 || 1e-3),
        new Vector3((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2),
      ]
    }
    if (layer.kind === 'image' || layer.kind === 'solid') {
      return [new PlaneGeometry(...layer.size), new Vector3()]
    }
    if (layer.kind === 'sprite') return [new PlaneGeometry(layer.size, layer.size), new Vector3()]
    if (layer.kind !== 'text') return null
    const { left, top, width, height } = layerBox(
      { ...layer, scale: undefined, origin: [0, 0], tracks: undefined, parent: undefined },
      document,
    )
    return [
      new PlaneGeometry(width || 1, height || 1),
      new Vector3(left + width / 2, -(top + height / 2), 0),
    ]
  }

  /** A picked camera's paths: the way it goes, and where it is at each key. */
  private shots(
    document: MakerDocument,
    layer: Extract<MakerLayer, { kind: 'camera' }>,
    picked: number | null,
  ) {
    const group = groupMatrix(document, layer)
    for (const path of layer.paths) {
      if (picked !== null && path.id !== picked) continue
      const { fps, length } = path.timing
      const at = (frame: number) => cameraPose(layer, path, frame / fps, true, group)
      const steps = Math.min(120, length)
      const way = Array.from({ length: steps + 1 }, (_, step) => at((step / steps) * length).eye)
      const keys = [...new Set(Object.values(path.tracks).flatMap((ks) => ks.map((k) => k.frame)))]
      const looks = keys.flatMap((frame) => {
        const { eye, center } = at(frame)
        const ahead = new Vector3(...center).sub(new Vector3(...eye)).setLength(0.4)
        return [eye, toVector(ahead.add(new Vector3(...eye)))]
      })
      const line = (points: readonly (readonly number[])[], color: Color) =>
        this.layers.add(
          new LineSegments(
            segments(points),
            new LineBasicMaterial({ color, depthTest: false, transparent: true }),
          ),
        )
      line(
        way.slice(1).flatMap((point, index) => [way[index], point]),
        this.accent,
      )
      line(looks, WHITE)
    }
  }

  private placeHeld() {
    const { state } = this
    const layer = state?.document.layers.find(({ id }) => id === state.selected)
    if (!state || !layer) return
    this.held.updateMatrixWorld()
    const inside = groupMatrix(state.document, layer, state.seconds).invert()
    const shown = placeAt(state.document, layer, state.seconds)
    const place = matrixPlace(inside.multiply(this.held.matrixWorld), shown)
    // Only what the handle is for: the rest would come back a little off, and be keyed
    const part = PARTS[this.controls.mode]
    this.handlers.onPlace(layer.id, { ...shown, [part]: place[part] })
  }

  private draw() {
    cancelAnimationFrame(this.frame)
    this.frame = requestAnimationFrame(() => {
      const { clientWidth, clientHeight } = this.canvas
      if (!clientWidth || !clientHeight) return
      this.renderer.setSize(clientWidth, clientHeight, false)
      this.renderer.render(this.scene, this.camera)
    })
  }

  // ── The pointer ──────────────────────────────────────────────────────────

  private readonly press = (event: PointerEvent) => {
    event.stopPropagation()
    this.canvas.focus({ preventScroll: true })
    // The handles took it
    if (event.button === 0 && this.controls.axis && !event.altKey) return
    this.drag = {
      button: event.button,
      x: event.clientX,
      y: event.clientY,
      moved: false,
      orbit: event.altKey && event.button === 0,
    }
    this.canvas.setPointerCapture(event.pointerId)
    if (event.button === 2) this.fly(performance.now())
  }

  private readonly move = (event: PointerEvent) => {
    event.stopPropagation()
    const { drag, state } = this
    if (!drag || !state) return
    const [dx, dy] = [event.clientX - drag.x, event.clientY - drag.y]
    if (!drag.moved && Math.hypot(dx, dy) < 3) return
    Object.assign(drag, { x: event.clientX, y: event.clientY, moved: true })
    if (drag.button === 0 && !drag.orbit) return
    const eye = new Vector3(...state.pose.eye)
    const center = new Vector3(...state.pose.center)
    if (drag.button === 1) {
      const reach = eye.distanceTo(center)
      const unit =
        (2 * Math.tan(MathUtils.degToRad(state.pose.fov / 2)) * reach) / this.canvas.clientHeight
      const step = new Vector3(-dx * unit, dy * unit, 0).applyQuaternion(this.camera.quaternion)
      this.look(eye.add(step), center.add(step))
      return
    }
    // Looking around levels the view, so a turn never tips the horizon
    const ahead = center.clone().sub(eye)
    const reach = ahead.length() || 1
    const angles = new Euler(
      Math.asin(MathUtils.clamp(ahead.y / reach, -1, 1)),
      Math.atan2(-ahead.x, -ahead.z),
      0,
      'YXZ',
    )
    angles.y -= dx * LOOK_SPEED * (drag.orbit ? 2 : 1)
    angles.x = MathUtils.clamp(angles.x - dy * LOOK_SPEED * (drag.orbit ? 2 : 1), -1.55, 1.55)
    const turned = new Vector3(0, 0, -reach).applyEuler(angles)
    if (drag.orbit) this.look(center.clone().sub(turned), center, true)
    else this.look(eye, eye.clone().add(turned), true)
  }

  private readonly release = (event: PointerEvent) => {
    event.stopPropagation()
    if (this.drag?.button === 0 && !this.drag.moved) this.pick(event)
  }

  private letGo() {
    const { drag, state } = this
    this.drag = null
    this.pressed.clear()
    cancelAnimationFrame(this.flying)
    if (state && drag && (drag.button !== 0 || drag.orbit) && drag.moved)
      this.handlers.onView(state.pose, true)
  }

  private readonly wheel = (event: WheelEvent) => {
    event.preventDefault()
    event.stopPropagation()
    const { state } = this
    if (!state) return
    // With the button held it sets how fast the keys fly, as in Wallpaper Engine
    if (this.drag?.button === 2) {
      this.speed = MathUtils.clamp(this.speed * (event.deltaY < 0 ? 1.25 : 0.8), 0.05, 500)
      return
    }
    const eye = new Vector3(...state.pose.eye)
    const center = new Vector3(...state.pose.center)
    const reach = eye.distanceTo(center)
    const next = MathUtils.clamp(reach * (event.deltaY < 0 ? 0.88 : 1 / 0.88), 0.02, 5000)
    eye.sub(center).setLength(next).add(center)
    this.look(eye, center)
    this.handlers.onView(this.state!.pose, true)
  }

  private readonly key = (event: KeyboardEvent) => {
    if (this.drag?.button !== 2 || !(event.code in MOVE_KEYS)) return
    event.preventDefault()
    event.stopPropagation()
    if (event.type === 'keydown') this.pressed.add(event.code)
    else this.pressed.delete(event.code)
  }

  private fly(last: number) {
    this.flying = requestAnimationFrame((now) => {
      const { state, drag } = this
      if (!state || !drag) return
      const step = new Vector3()
      for (const code of this.pressed) step.add(new Vector3(...MOVE_KEYS[code]))
      if (step.lengthSq() > 0) {
        step
          .setLength((this.speed * Math.min(100, now - last)) / 1000)
          .applyQuaternion(this.camera.quaternion)
        drag.moved = true
        this.look(
          new Vector3(...state.pose.eye).add(step),
          new Vector3(...state.pose.center).add(step),
        )
      }
      this.fly(now)
    })
  }

  private look(eye: Vector3, center: Vector3, level = false) {
    const { state } = this
    if (!state) return
    const pose: MakerCameraPose = {
      ...state.pose,
      eye: toVector(eye),
      center: toVector(center),
      ...(level && { up: [0, 1, 0] }),
    }
    this.state = { ...state, pose }
    this.view(pose)
    this.draw()
    this.handlers.onView(pose, false)
  }

  private pick(event: PointerEvent) {
    const rect = this.canvas.getBoundingClientRect()
    const point = new Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      1 - ((event.clientY - rect.top) / rect.height) * 2,
    )
    const ray = new Raycaster()
    ray.setFromCamera(point, this.camera)
    ray.params.Line.threshold = 0.05
    this.layers.updateMatrixWorld(true)
    const hits = ray.intersectObjects(this.layers.children).flatMap(({ object, distance }) => {
      const id: unknown = object.parent?.userData.layer
      // A marker or a camera's lines are small, so they come before what is behind them
      return typeof id === 'number'
        ? [{ id, distance: object instanceof Mesh ? distance : distance * 0.5 }]
        : []
    })
    const nearest = hits.toSorted((a, b) => a.distance - b.distance)[0]
    this.handlers.onPick(nearest?.id ?? null)
  }
}

const toTriple = (color: string): [number, number, number] => {
  const [red = 1, green = 1, blue = 1] = color.split(/\s+/).map(Number)
  return [red, green, blue]
}

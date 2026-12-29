import { useEffect, useEffectEvent, useState } from 'react'
import type { MakerDocument } from '@wallpaperx/contracts/maker'
import type { MakerPlayhead } from '@wallpaperx/contracts/maker-animation'
import {
  MAKER_CAMERA_FOV,
  MAKER_DEFAULT_PLACE,
  type MakerCameraPose,
} from '@wallpaperx/contracts/maker-space'
import { viewRotation } from '@wallpaperx/maker-space'
import { Matrix4 } from 'three'
import { changeLayer } from '@/lib/maker'
import {
  cameraPose,
  changeCamera,
  changeCameraPath,
  groupMatrix,
  keyCameraPath,
  matrixPlace,
  placeMatrix,
} from '@/lib/maker-space'
import type { MakerChange, useMakerEditor } from './use-maker-editor'

/** Looking through a camera layer, at one of its paths or from its own place. */
export interface CameraLook {
  layer: number
  path?: number
}

/**
 * Where the editor looks from: the scene's own view, moved freely in a 3D scene, or through a
 * camera layer, where moving moves the camera, or waits to be keyed on the path picked.
 */
export function useSpaceView(
  document: MakerDocument,
  change: MakerChange,
  editor: Pick<ReturnType<typeof useMakerEditor>, 'look' | 'seek'>,
) {
  const space = document.space !== undefined
  const [look, setLook] = useState<CameraLook | null>(null)
  const [seconds, setSeconds] = useState(0)
  // Where the view was moved to and not kept yet: mid-drag, or on a path until it is keyed
  const [moved, setMoved] = useState<MakerCameraPose | null>(null)

  const layer = document.layers.find(({ id }) => id === look?.layer)
  const camera = layer?.kind === 'camera' ? layer : null
  const path = camera?.paths.find(({ id }) => id === look?.path)
  const group = camera && space ? groupMatrix(document, camera, seconds) : undefined
  const through = camera && cameraPose(camera, path, seconds, space, group)
  const own: MakerCameraPose | null = document.space
    ? { ...document.space, fov: Number(document.scene?.values.fov ?? MAKER_CAMERA_FOV), zoom: 1 }
    : null
  const pose = moved ?? through ?? own

  // The preview goes back to the scene's own view on its own, as that is saved with the scene
  const sent = moved ?? through
  const show = useEffectEvent(() => editor.look(sent))
  const key = sent && JSON.stringify(sent)
  useEffect(() => show(), [key])

  const lookThrough = (next: CameraLook | null) => {
    setMoved(null)
    setLook(next)
  }

  const move = (next: MakerCameraPose, done: boolean) => {
    if (!done || path) {
      setMoved(next)
      return
    }
    setMoved(null)
    if (!camera) {
      const { eye, center, up } = next
      // Looking around is no edit of the wallpaper, so undo steps over it
      change((current) => (current.space ? { ...current, space: { eye, center, up } } : current), {
        quiet: true,
      })
      return
    }
    change(
      (current) =>
        changeLayer(current, camera.id, (edited) => {
          if (edited.kind !== 'camera') return edited
          if (!space) return { ...edited, origin: [next.eye[0], next.eye[1]], zoom: next.zoom }
          const world = placeMatrix({
            ...MAKER_DEFAULT_PLACE,
            origin: next.eye,
            rotation: viewRotation(next),
          })
          const inside = (group?.clone() ?? new Matrix4()).invert().multiply(world)
          return { ...edited, place: { ...matrixPlace(inside), scale: [1, 1, 1] }, fov: next.fov }
        }),
      { group: `camera:${camera.id}` },
    )
  }

  /** Puts where the view is now on the picked path, at the timeline's frame. */
  const keyView = () => {
    if (!camera || !path || !pose) return
    const { fps, length } = path.timing
    const frame = Math.min(length, Math.round(seconds * fps))
    change((current) =>
      changeCameraPath(current, camera.id, path.id, (edited) =>
        keyCameraPath(edited, frame, pose, space),
      ),
    )
    setMoved(null)
  }

  return {
    pose,
    look: camera ? look : null,
    path,
    camera,
    seconds,
    /** The view was moved off the path, and is lost unless keyed. */
    unkeyed: path !== undefined && moved !== null,
    lookThrough,
    move,
    keyView,
    seek: (playhead: MakerPlayhead) => {
      const next = typeof playhead === 'number' ? playhead : playhead.seconds
      setSeconds(next)
      if (next !== seconds) setMoved(null)
      editor.seek(playhead)
    },
    /** Puts a camera where the editor looks from. */
    alignCamera: (id: number) =>
      own &&
      change((current) =>
        changeCamera(current, id, (edited) => ({
          ...edited,
          place: { ...MAKER_DEFAULT_PLACE, origin: own.eye, rotation: viewRotation(own) },
        })),
      ),
  }
}
export type SpaceView = ReturnType<typeof useSpaceView>

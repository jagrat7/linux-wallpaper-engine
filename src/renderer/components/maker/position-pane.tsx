import { useState } from 'react'
import { Link2, Unlink2, Lock } from 'lucide-react'
import { IconButton } from '@/components/ui/icon-button'
import {
  isMakerLayerTurnable,
  type MakerDocument,
  type MakerLayer,
} from '@wallpaperx/contracts/maker'
import type { MakerChange } from '@/hooks/use-maker-editor'
import {
  changeLayer,
  firstPose,
  keyed,
  canLeaveCanvas,
  layerCovers,
  layerKind,
  layerLocked,
  moveLayer,
} from '@/lib/maker'
import { InspectorRow } from './inspector-row'
import { CameraPosition } from './camera-position'
import { NumberField } from './number-field'
import { PlaceSettings } from './place-settings'
import { ValueSlider } from './value-slider'

interface PositionPaneProps {
  document: MakerDocument
  /** The picked layer. */
  layer: MakerLayer | null
  change: MakerChange
}

/**
 * The Position & size pane of the editor's side panel: where the picked layer sits on the
 * canvas (for a particle layer, where it emits from) and, for a picture, how large it is.
 */
export function PositionPane({ document, layer, change }: PositionPaneProps) {
  const [linked, setLinked] = useState(true)
  // Only a sound played from its place has one
  if (!layer || (layer.kind === 'sound' && !layer.spatial) || layerCovers(layer)) {
    return (
      <p className="text-muted-foreground px-4 py-6 text-center text-xs">
        {!layer
          ? 'Pick a layer to place it'
          : layer.kind === 'sound'
            ? 'Turn on From its place to put a sound on the canvas'
            : 'Covers everything below it'}
      </p>
    )
  }

  if (layerLocked(document, layer))
    return (
      <div className="text-muted-foreground flex items-center gap-2 px-4 py-4 text-xs">
        <Lock className="size-3.5" />
        {layer.locked
          ? 'Unlock this layer to transform it'
          : 'Unlock its parent to transform this layer'}
      </div>
    )

  if (document.space && layer.kind !== 'path')
    return (
      <div className="scrollbar-styled min-h-0 flex-1 overflow-y-auto px-3 pt-3 pb-3">
        <PlaceSettings layer={layer} change={change} />
      </div>
    )
  // A camera of a 2D scene is moved while looking through it
  if (layer.kind === 'camera') return <CameraPosition layer={layer} change={change} />

  const free = canLeaveCanvas(document, layer)
  const { origin } = firstPose(layer, document)
  const centred = origin[0] === document.width / 2 && origin[1] === document.height / 2
  const depth =
    layer.kind !== 'path' &&
    layer.kind !== 'sound' &&
    layer.kind !== 'text' &&
    layer.kind !== 'group' &&
    layer.kind !== 'model' &&
    layer.kind !== 'light' &&
    layer.kind !== 'kept' &&
    layer.kind !== 'sprite' &&
    document.scene?.values.cameraparallax === true
      ? (layer.parallaxDepth ?? [1, 1])
      : null
  const scalable = isMakerLayerTurnable(layer) || layer.kind === 'path'
  const [sx, sy] = (scalable && layer.scale) || [1, 1]
  const setScale = (x: number, y: number) =>
    change((current) =>
      changeLayer(current, layer.id, (edit) =>
        isMakerLayerTurnable(edit) || edit.kind === 'path' ? { ...edit, scale: [x, y] } : edit,
      ),
    )

  return (
    <div className="scrollbar-styled min-h-0 flex-1 overflow-y-auto px-3 pt-3 pb-3">
      {isMakerLayerTurnable(layer) && layer.follow ? (
        <p className="text-muted-foreground px-1 py-2 text-xs">Position follows the path</p>
      ) : (
        <InspectorRow
          label="X / Y"
          onReset={
            centred
              ? undefined
              : () =>
                  change((current) =>
                    moveLayer(current, layer.id, [document.width / 2, document.height / 2]),
                  )
          }
        >
          {(labelId) => (
            <div role="group" aria-labelledby={labelId} className="flex flex-1 gap-1">
              <NumberField
                label="X"
                prefix="x"
                value={Math.round(origin[0])}
                step={1}
                min={free ? undefined : 0}
                max={free ? undefined : document.width}
                className="flex-1"
                onChange={(x) => change((current) => moveLayer(current, layer.id, [x, origin[1]]))}
              />
              <NumberField
                label="Y"
                prefix="y"
                value={Math.round(origin[1])}
                step={1}
                min={free ? undefined : 0}
                max={free ? undefined : document.height}
                className="flex-1"
                onChange={(y) => change((current) => moveLayer(current, layer.id, [origin[0], y]))}
              />
            </div>
          )}
        </InspectorRow>
      )}
      {layer.kind === 'path' && (
        <InspectorRow
          label="Rotation"
          onReset={
            layer.rotation
              ? () =>
                  change((current) =>
                    changeLayer(current, layer.id, (item) =>
                      item.kind === 'path' ? { ...item, rotation: undefined } : item,
                    ),
                  )
              : undefined
          }
        >
          {(id) => (
            <ValueSlider
              labelledBy={id}
              value={layer.rotation ?? 0}
              min={-180}
              max={180}
              step={1}
              suffix="°"
              onChange={(rotation) =>
                change(
                  (current) =>
                    changeLayer(current, layer.id, (item) =>
                      item.kind === 'path' ? { ...item, rotation } : item,
                    ),
                  { group: 'rotation:' + layer.id },
                )
              }
            />
          )}
        </InspectorRow>
      )}
      {scalable && (
        <InspectorRow
          label="Scale"
          animated={keyed(layer, 'scale')}
          onReset={sx === 1 && sy === 1 ? undefined : () => setScale(1, 1)}
          trailing={
            <IconButton
              size="sm"
              icon={linked ? Link2 : Unlink2}
              aria-pressed={linked}
              title={linked ? 'Scale axes independently' : 'Keep proportions'}
              aria-label="Keep proportions"
              onClick={() => setLinked(!linked)}
            />
          }
        >
          {(labelId) => (
            <div role="group" aria-labelledby={labelId} className="flex flex-1 gap-1">
              <NumberField
                label="Scale X"
                prefix="x"
                value={sx}
                min={0.01}
                step={0.01}
                className="flex-1"
                onChange={(x) => setScale(x, linked && sx ? Math.max(0.01, (x * sy) / sx) : sy)}
              />
              <NumberField
                label="Scale Y"
                prefix="y"
                value={sy}
                min={0.01}
                step={0.01}
                className="flex-1"
                onChange={(y) => setScale(linked && sy ? Math.max(0.01, (y * sx) / sy) : sx, y)}
              />
            </div>
          )}
        </InspectorRow>
      )}
      {layer.kind === 'light' && layer.shape !== 'directional' && (
        <InspectorRow label="In front">
          {(labelId) => (
            <ValueSlider
              min={-document.height}
              max={document.height * 2}
              step={1}
              value={layer.depth}
              labelledBy={labelId}
              onChange={(depth) =>
                change(
                  (current) =>
                    changeLayer(current, layer.id, (edit) =>
                      edit.kind === 'light' ? { ...edit, depth } : edit,
                    ),
                  { group: `${layer.id}:depth` },
                )
              }
            />
          )}
        </InspectorRow>
      )}
      {layer.kind === 'model' && (
        <InspectorRow label="Size">
          {(labelId) => (
            <ValueSlider
              min={8}
              max={Math.max(document.width, document.height) * 2}
              step={1}
              floor={1}
              value={layer.size}
              labelledBy={labelId}
              onChange={(size) =>
                change(
                  (current) =>
                    changeLayer(current, layer.id, (edit) =>
                      edit.kind === 'model' ? { ...edit, size } : edit,
                    ),
                  { group: `${layer.id}:size` },
                )
              }
            />
          )}
        </InspectorRow>
      )}
      {(layer.kind === 'solid' ||
        (layer.kind === 'image' && layerKind(layer) === 'composition')) && (
        <InspectorRow label="Width / height">
          {(labelId) => (
            <div role="group" aria-labelledby={labelId} className="flex flex-1 gap-1">
              {(['Width', 'Height'] as const).map((dimension, index) => (
                <NumberField
                  key={dimension}
                  label={dimension}
                  prefix={dimension[0]}
                  value={layer.size[index]}
                  step={1}
                  min={1}
                  className="flex-1"
                  onChange={(value) =>
                    change((current) =>
                      changeLayer(current, layer.id, (edit) => {
                        if (edit.kind !== 'solid' && edit.kind !== 'image') return edit
                        const size: [number, number] = [...edit.size]
                        size[index] = value
                        return { ...edit, size }
                      }),
                    )
                  }
                />
              ))}
            </div>
          )}
        </InspectorRow>
      )}
      {depth && (
        <InspectorRow
          label="Parallax depth"
          animated={'tracks' in layer && keyed(layer, 'parallaxDepth')}
          onReset={
            depth[0] === 1 && depth[1] === 1
              ? undefined
              : () =>
                  change((current) =>
                    changeLayer(current, layer.id, (edit) =>
                      'parallaxDepth' in edit ? { ...edit, parallaxDepth: undefined } : edit,
                    ),
                  )
          }
        >
          {(labelId) => (
            <div role="group" aria-labelledby={labelId} className="flex flex-1 gap-1">
              {(['X', 'Y'] as const).map((axis, index) => (
                <NumberField
                  key={axis}
                  label={`Parallax depth ${axis}`}
                  prefix={axis}
                  value={depth[index]}
                  step={0.05}
                  className="flex-1"
                  onChange={(value) =>
                    change((current) =>
                      changeLayer(current, layer.id, (edit) => {
                        if (
                          edit.kind !== 'image' &&
                          edit.kind !== 'solid' &&
                          edit.kind !== 'particle'
                        )
                          return edit
                        const parallaxDepth: [number, number] = [...(edit.parallaxDepth ?? [1, 1])]
                        parallaxDepth[index] = value
                        return { ...edit, parallaxDepth }
                      }),
                    )
                  }
                />
              ))}
            </div>
          )}
        </InspectorRow>
      )}
    </div>
  )
}

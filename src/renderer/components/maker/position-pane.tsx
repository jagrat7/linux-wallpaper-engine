import type { MakerDocument, MakerLayer } from '@wallpaperx/contracts/maker'
import type { MakerChange } from '@/hooks/use-maker-editor'
import { changeLayer, firstPose, keyed, layerBox, layerKind, moveLayer } from '@/lib/maker'
import { InspectorRow } from './inspector-row'
import { NumberField } from './number-field'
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
  if (!layer || layer.kind === 'sound') {
    return (
      <p className="text-muted-foreground px-4 py-6 text-center text-xs">
        {layer ? 'A sound has no place on the canvas' : 'Pick a layer to place it'}
      </p>
    )
  }

  // In a turned group a layer's own place can lie past the canvas
  const free = layerBox(layer, document).parentAxes !== undefined
  const { origin } = firstPose(layer)
  const centred = origin[0] === document.width / 2 && origin[1] === document.height / 2
  const depth =
    layer.kind !== 'text' &&
    layer.kind !== 'group' &&
    layer.kind !== 'model' &&
    layer.kind !== 'light' &&
    document.scene?.values.cameraparallax === true
      ? (layer.parallaxDepth ?? [1, 1])
      : null
  const setScale = (scale: number, group?: string) =>
    change(
      (current) =>
        changeLayer(current, layer.id, (edit) =>
          edit.kind === 'image' ? { ...edit, scale: [scale, scale] } : edit,
        ),
      // A slider drag is one undo step
      group ? { group: `${layer.id}:${group}` } : undefined,
    )

  return (
    <div className="scrollbar-styled min-h-0 flex-1 overflow-y-auto px-3 pt-3 pb-3">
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
      {layer.kind === 'image' && (
        <InspectorRow
          label="Scale"
          animated={keyed(layer, 'scale')}
          onReset={layer.scale[0] === 1 && layer.scale[1] === 1 ? undefined : () => setScale(1)}
        >
          {(labelId) => (
            <ValueSlider
              min={0.1}
              max={3}
              step={0.05}
              floor={0.05}
              value={layer.scale[0]}
              labelledBy={labelId}
              onChange={(scale) => setScale(scale, 'scale')}
            />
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
      {(layer.kind === 'solid' || (layer.kind === 'image' && layerKind(layer) !== 'image')) && (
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

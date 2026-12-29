import { useRef } from 'react'
import {
  MAKER_BLEND_MODES,
  MAKER_FONT_EXTENSIONS,
  MAKER_PARTICLE_VALUES,
  isMakerGroup,
  isMakerLayerTurnable,
  makerBindingName,
  makerLayerEffects,
  makerRig,
  type MakerDocument,
  type MakerLayer,
} from '@wallpaperx/contracts/maker'
import { ColorControl } from '@/components/settings/controls/color-control'
import { SelectControl } from '@/components/settings/controls/select-control'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { useCanDrawSpace } from '@/hooks/use-can-draw-space'
import type { MakerChange } from '@/hooks/use-maker-editor'
import {
  MAKER_PARTICLE_OPTIONS,
  bindingCondition,
  canHaveBones,
  hasMaterial,
  changeLayer,
  keyed,
  layerLabel,
  layerLocked,
  layerBox,
  particleNote,
  presetPerspective,
  setCaption,
  canGroup,
  groupsFor,
  needsSpace,
  changeModelMaterial,
  layerGroup,
  setLayerGroup,
  showLayerWhen,
  toggleCaptionInput,
  type LayerPart,
} from '@/lib/maker'
import {
  fontOptions,
  importFont,
  setTextureSource,
  sourceOptions,
  sourceValue,
} from '@/lib/maker-media'
import { cn, hexToPropertyColor, propertyColorToHex } from '@/lib/utils'
import { AttachSettings } from './attach-settings'
import { BoneSettings } from './bone-settings'
import { EffectSettings } from './effect-settings'
import { BendSettings } from './bend-settings'
import { FollowSettings } from './follow-settings'
import { MaterialSettings } from './material-settings'
import { MotionEditor } from './motion-editor'
import { PathSettings } from './path-settings'
import { SpriteSettings } from './sprite-settings'
import { PictureActions } from './picture-actions'
import { PuppetButton } from './puppet/puppet-button'
import { PuppetAnimations } from './puppet-animations'
import { ExposeToggle } from './expose-toggle'
import { FontEffectSettings } from './font-effect-settings'
import { Limits } from './limits'
import { ImportButton } from './import-button'
import { CameraSettings } from './camera-settings'
import { InspectorRow } from './inspector-row'
import { LightSettings } from './light-settings'
import { PANEL_FIELD } from './number-field'
import { TextLayoutSettings, type TextLayer } from './text-layout-settings'
import { PictureMaterial } from './picture-material'
import { NameField } from './name-field'
import { ParticleEditor } from './particle-editor'
import { SoundSettings } from './sound-settings'
import { SwitchRow } from './switch-row'
import { ValueSlider } from './value-slider'

const BLEND_OPTIONS = MAKER_BLEND_MODES.map((label, value) => ({ label, value: String(value) }))
const ANGLES = [
  { field: 'rotation', label: 'Rotation', initial: 0, min: -180, max: 180, step: 1, suffix: '°' },
  { field: 'tiltX', label: 'Tilt X', initial: 0, min: -180, max: 180, step: 1, suffix: '°' },
  { field: 'tiltY', label: 'Tilt Y', initial: 0, min: -180, max: 180, step: 1, suffix: '°' },
] as const
const IMAGE_VALUES = [
  ...ANGLES,
  {
    field: 'alpha',
    label: 'Opacity',
    initial: 1,
    min: 0,
    max: 1,
    step: 0.01,
    floor: 0,
    ceiling: 1,
  },
  { field: 'brightness', label: 'Brightness', initial: 1, min: 0, max: 2, step: 0.01, floor: 0 },
] as const
// Wallpaper Engine draws no text bigger than this
const MAX_POINT_SIZE = 256

// The Shown select's values: always, `<dropdown>=<choice>`, a new choice `<dropdown>=`, a new
// dropdown `=`, or a checkbox `@<checkbox>`
const ALWAYS = 'always'
// The Shows select's value for a layer that shows what it came with
const OWN = 'own'

const shownValue = (layer: MakerLayer): string => {
  const binding = layer.bindings?.visible
  if (!binding) return ALWAYS
  const condition = bindingCondition(binding)
  const name = makerBindingName(binding)
  return condition === undefined ? `@${name}` : `${name}=${condition}`
}

/** Always, or while a choice of one of the wallpaper's dropdowns, or a new one, is picked, or a checkbox is on. */
const shownOptions = (document: MakerDocument) => [
  { label: 'Always', value: ALWAYS },
  ...document.properties.flatMap((property) =>
    property.type === 'combo'
      ? [
          ...(property.options ?? []).map((option) => ({
            label: `${property.text}: ${option.label}`,
            value: `${property.name}=${option.value}`,
          })),
          { label: `${property.text}: new choice`, value: `${property.name}=` },
        ]
      : property.type === 'bool'
        ? [{ label: `${property.text} is on`, value: `@${property.name}` }]
        : [],
  ),
  { label: 'New dropdown in settings', value: '=' },
]

interface LayerInspectorProps {
  document: MakerDocument
  layer: MakerLayer
  /** The row picked under the layer, whose settings show. */
  part: LayerPart
  change: MakerChange
  /** Focuses a new caption's text, so typing replaces it. */
  focusText?: boolean
}

/**
 * The settings of the row picked under a layer: its own settings or one of its effects.
 */
export function LayerInspector({ document, layer, part, change, focusText }: LayerInspectorProps) {
  // `field` groups quick edits to one field, such as a slider drag, into one undo step
  const update = (field: string, edit: (layer: MakerLayer) => MakerLayer) =>
    change((current) => changeLayer(current, layer.id, edit), { group: `${layer.id}:${field}` })
  const setText = (patch: Partial<TextLayer>) =>
    update(Object.keys(patch).join(), (current) =>
      current.kind === 'text' ? { ...current, ...patch } : current,
    )
  // A new caption's text is selected the first time it takes focus, so typing replaces it
  const selectText = useRef(focusText)
  const rig = makerRig(layer)
  const canDrawSpace = useCanDrawSpace()

  if (typeof part === 'number') {
    const instance = makerLayerEffects(layer).find(({ id }) => id === part)
    return instance ? (
      <EffectSettings document={document} layerId={layer.id} instance={instance} change={change} />
    ) : null
  }

  const box = layerBox(layer, document)
  const locked = layerLocked(document, layer)
  const numbers: { [Field in (typeof IMAGE_VALUES)[number]['field']]?: number } =
    isMakerLayerTurnable(layer) ? layer : {}
  return (
    <div>
      <Limits limits={layer.limits} />
      <InspectorRow label="Name">
        {() => (
          <NameField
            label="Layer name"
            text={layer.name}
            onRename={(name) => update('name', (current) => ({ ...current, name }))}
          />
        )}
      </InspectorRow>
      {(layer.kind === 'solid' ||
        (layer.kind === 'image' && layer.texture !== undefined && !layer.puppet)) && (
        <InspectorRow label="Shows">
          {(labelId) => (
            <SelectControl
              options={[
                { label: layer.kind === 'solid' ? 'Its color' : 'Its own picture', value: OWN },
                ...sourceOptions(document),
              ]}
              value={sourceValue(layer.bindings?.texture) ?? OWN}
              labelledBy={labelId}
              onChange={(value) =>
                change((current) =>
                  setTextureSource(
                    current,
                    { layerId: layer.id },
                    value === OWN ? undefined : value,
                  ),
                )
              }
              triggerClassName={cn(PANEL_FIELD, 'h-7 w-full max-w-none text-xs')}
            />
          )}
        </InspectorRow>
      )}
      {layer.kind === 'path' && <PathSettings path={layer} change={change} />}
      {isMakerLayerTurnable(layer) && !locked && (
        <>
          <FollowSettings layer={layer} document={document} change={change} />
          <BendSettings layer={layer} document={document} change={change} />
        </>
      )}
      {!locked && <AttachSettings document={document} layer={layer} change={change} />}
      {!locked && <PictureActions layer={layer} />}
      {canHaveBones(layer) && <BoneSettings layer={layer} change={change} />}
      {layer.kind === 'image' && layer.puppet?.source && (
        <PuppetButton layerId={layer.id} label="Edit puppet" />
      )}
      {rig && (
        <PuppetAnimations
          layerId={layer.id}
          rig={rig}
          motion={layer.kind === 'model' ? layer.motion : undefined}
          change={change}
        />
      )}
      {layer.kind === 'model' && <MotionEditor layer={layer} change={change} />}
      {layer.kind === 'model' && layer.motion?.root && (
        <SwitchRow
          label="Moves by its root bone"
          checked={layer.rootMotion ?? true}
          onChange={(on) =>
            update('rootMotion', (current) =>
              current.kind === 'model'
                ? { ...current, rootMotion: on ? undefined : false }
                : current,
            )
          }
        />
      )}

      {isMakerLayerTurnable(layer) && (
        <>
          {IMAGE_VALUES.filter(({ field }) => {
            if (field === 'alpha') return ['image', 'text', 'solid'].includes(layer.kind)
            if (field === 'brightness') return layer.kind === 'image'
            // In a 3D scene it turns on three axes under Position
            if (document.space) return false
            return !locked
          }).map(({ field, label, initial, ...range }) => {
            const value = numbers[field] ?? initial
            const set = (next: number | undefined) =>
              update(field, (current) => ({ ...current, [field]: next }))
            return (
              <InspectorRow
                key={field}
                animated={
                  field !== 'tiltX' &&
                  field !== 'tiltY' &&
                  keyed(layer, field === 'rotation' ? 'angles' : field)
                }
                label={label}
                onReset={value === initial ? undefined : () => set(undefined)}
              >
                {(labelId) => (
                  <ValueSlider {...range} value={value} labelledBy={labelId} onChange={set} />
                )}
              </InspectorRow>
            )
          })}
          {!document.space &&
            layer.kind !== 'group' &&
            // A system made here has its own switch for it
            !(layer.kind === 'particle' && layer.system) &&
            ((layer.kind === 'particle' && !layer.file) ||
              box.tiltX ||
              box.tiltY ||
              box.parentAxes ||
              layer.perspective) && (
              <InspectorRow label="Perspective">
                {(labelId) => (
                  <Switch
                    checked={box.perspective ?? false}
                    disabled={box.inheritedPerspective}
                    onCheckedChange={(perspective) =>
                      update('perspective', (current) => ({
                        ...current,
                        // As its preset has it, a particle layer leaves it to the preset
                        perspective:
                          current.kind === 'particle' &&
                          perspective === presetPerspective(current.preset)
                            ? undefined
                            : perspective,
                      }))
                    }
                    aria-labelledby={labelId}
                    className="ml-auto"
                  />
                )}
              </InspectorRow>
            )}
        </>
      )}
      {layer.kind === 'image' && (
        <>
          <InspectorRow label="Tint" animated={keyed(layer, 'color')}>
            {(labelId) => (
              <ColorControl
                value={propertyColorToHex(layer.color ?? '1 1 1')}
                labelledBy={labelId}
                onChange={(hex) =>
                  update('color', (current) =>
                    current.kind === 'image'
                      ? { ...current, color: hexToPropertyColor(hex) }
                      : current,
                  )
                }
              />
            )}
          </InspectorRow>
          <InspectorRow label="Blend mode">
            {(labelId) => (
              <SelectControl
                options={BLEND_OPTIONS}
                value={String(layer.colorBlendMode ?? 0)}
                labelledBy={labelId}
                onChange={(mode) =>
                  update('colorBlendMode', (current) =>
                    current.kind === 'image'
                      ? { ...current, colorBlendMode: Number(mode) }
                      : current,
                  )
                }
                triggerClassName={cn(PANEL_FIELD, 'h-7 w-full max-w-none text-xs')}
              />
            )}
          </InspectorRow>
        </>
      )}

      {hasMaterial(layer) && <PictureMaterial layer={layer} change={change} />}

      {layer.kind === 'light' && (
        <LightSettings
          layer={layer}
          longest={document.space ? 30 : Math.max(document.width, document.height)}
          space={document.space !== undefined}
          locked={locked}
          update={(field, edit) =>
            update(field, (current) =>
              current.kind === 'light' ? { ...current, ...edit } : current,
            )
          }
        />
      )}

      {layer.kind === 'sprite' && (
        <SpriteSettings
          layer={layer}
          update={(field, edit) =>
            update(field, (current) =>
              current.kind === 'sprite' ? { ...current, ...edit } : current,
            )
          }
        />
      )}

      {layer.kind === 'model' && (
        <MaterialSettings
          layer={layer}
          space={document.space !== undefined}
          update={(group, file, edit) =>
            change((current) => changeModelMaterial(current, file, edit), { group })
          }
        />
      )}

      {layer.kind === 'camera' && (
        <CameraSettings document={document} layer={layer} change={change} />
      )}

      {layer.kind === 'model' && (
        <p className="text-muted-foreground px-1 pb-1 text-xs">
          Lit by light layers, and by Ambient under Scene
        </p>
      )}
      {canDrawSpace && document.space && layer.kind === 'model' && (
        <SwitchRow
          label="Casts a shadow"
          checked={layer.castShadow ?? true}
          onChange={(on) =>
            update('castShadow', (current) =>
              current.kind === 'model'
                ? { ...current, castShadow: on ? undefined : false }
                : current,
            )
          }
        />
      )}
      {layer.kind === 'model' &&
        !document.space &&
        !locked &&
        (['X', 'Y', 'Z'] as const).map((axis, index) => {
          const set = (degrees: number) =>
            update(`rotation${axis}`, (current) => {
              if (current.kind !== 'model') return current
              const rotation: [number, number, number] = [...current.rotation]
              rotation[index] = degrees
              return { ...current, rotation }
            })
          return (
            <InspectorRow
              key={axis}
              label={`Rotation ${axis}`}
              onReset={layer.rotation[index] === 0 ? undefined : () => set(0)}
            >
              {(labelId) => (
                <ValueSlider
                  min={-180}
                  max={180}
                  step={1}
                  suffix="°"
                  value={layer.rotation[index]}
                  labelledBy={labelId}
                  onChange={set}
                />
              )}
            </InspectorRow>
          )
        })}

      {layer.kind === 'text' && (
        <>
          <InspectorRow
            label="Text"
            stacked
            trailing={
              <ExposeToggle
                label="Text"
                exposed={Boolean(layer.bindings?.text)}
                onToggle={() => change((current) => toggleCaptionInput(current, layer.id))}
              />
            }
          >
            {(labelId) => (
              <Textarea
                autoFocus={focusText}
                onFocus={(event) => {
                  if (!selectText.current) return
                  selectText.current = false
                  event.currentTarget.select()
                }}
                value={layer.text}
                onChange={(event) => {
                  const text = event.target.value
                  change((current) => setCaption(current, layer.id, text), {
                    group: `${layer.id}:text`,
                  })
                }}
                placeholder="Type a caption"
                aria-labelledby={labelId}
                className={cn(PANEL_FIELD, 'min-h-9 py-1.5')}
              />
            )}
          </InspectorRow>
          <InspectorRow label="Font">
            {(labelId) => (
              <SelectControl
                options={fontOptions(document, layer.font)}
                value={layer.font}
                labelledBy={labelId}
                onChange={(font) =>
                  update('font', (current) =>
                    current.kind === 'text' ? { ...current, font } : current,
                  )
                }
                triggerClassName={cn(PANEL_FIELD, 'h-7 w-full max-w-none text-xs')}
              />
            )}
          </InspectorRow>
          <ImportButton
            label="Import font"
            target="font"
            accept={MAKER_FONT_EXTENSIONS}
            onImport={(font) => change((current) => importFont(current, layer.id, font))}
          />
          {!layer.outline && layer.blur === undefined && !layer.shadow && (
            <SwitchRow
              label="Smooth scaling"
              checked={layer.smooth ?? false}
              onChange={(smooth) => setText({ smooth })}
            />
          )}
          <InspectorRow label="Size" animated={keyed(layer, 'pointsize')}>
            {(labelId) => (
              <ValueSlider
                min={1}
                max={Math.min(MAX_POINT_SIZE, Math.round(document.height / 8))}
                step={1}
                floor={1}
                ceiling={MAX_POINT_SIZE}
                value={layer.pointSize}
                labelledBy={labelId}
                onChange={(pointSize) =>
                  update('size', (current) =>
                    current.kind === 'text' ? { ...current, pointSize } : current,
                  )
                }
              />
            )}
          </InspectorRow>
        </>
      )}

      {(layer.kind === 'text' || layer.kind === 'solid') && (
        <InspectorRow label="Color" animated={keyed(layer, 'color')}>
          {(labelId) => (
            <ColorControl
              value={propertyColorToHex(layer.color)}
              labelledBy={labelId}
              onChange={(hex) =>
                update('color', (current) =>
                  current.kind === 'text' || current.kind === 'solid'
                    ? { ...current, color: hexToPropertyColor(hex) }
                    : current,
                )
              }
            />
          )}
        </InspectorRow>
      )}

      {layer.kind === 'text' && (
        <>
          <TextLayoutSettings layer={layer} document={document} set={setText} />
          <FontEffectSettings layer={layer} set={setText} />
        </>
      )}

      {layer.kind === 'particle' && (
        <>
          {!layer.system && (
            <InspectorRow label="Preset">
              {(labelId) => (
                <SelectControl
                  options={[
                    // One that came with an opened wallpaper, until another is picked
                    ...(layer.preset === 'custom'
                      ? [{ label: 'The wallpaper’s own', value: 'custom' }]
                      : []),
                    ...MAKER_PARTICLE_OPTIONS.map(({ id, label }) => ({ label, value: id })),
                  ]}
                  value={layer.preset}
                  labelledBy={labelId}
                  onChange={(id) =>
                    update('preset', (current) => {
                      const preset = MAKER_PARTICLE_OPTIONS.find((option) => option.id === id)
                      return current.kind === 'particle' && preset
                        ? {
                            ...current,
                            preset: preset.id,
                            file: undefined,
                            name:
                              current.name ===
                              MAKER_PARTICLE_OPTIONS.find((entry) => entry.id === current.preset)
                                ?.name
                                ? preset.name
                                : current.name,
                            perspective: undefined,
                          }
                        : current
                    })
                  }
                  triggerClassName={cn(PANEL_FIELD, 'h-7 w-full max-w-none text-xs')}
                />
              )}
            </InspectorRow>
          )}
          {!layer.system && particleNote(layer.preset) && (
            <p className="text-muted-foreground px-1 text-xs">{particleNote(layer.preset)}</p>
          )}
          {MAKER_PARTICLE_VALUES.map(({ field, label }) => {
            const value = layer.overrides?.[field] ?? 1
            // Lovely plays particles no faster than their own rate
            const ceiling = field === 'alpha' || field === 'rate' ? 1 : undefined
            const set = (next: number | undefined) =>
              update(field, (current) =>
                current.kind === 'particle'
                  ? { ...current, overrides: { ...current.overrides, [field]: next } }
                  : current,
              )
            return (
              <InspectorRow
                key={field}
                label={label}
                animated={keyed(layer, field)}
                onReset={value === 1 ? undefined : () => set(undefined)}
              >
                {(labelId) => (
                  <ValueSlider
                    min={0}
                    max={ceiling ?? 3}
                    step={0.01}
                    floor={0}
                    ceiling={ceiling}
                    value={value}
                    labelledBy={labelId}
                    suffix={field === 'alpha' ? undefined : '×'}
                    onChange={set}
                  />
                )}
              </InspectorRow>
            )
          })}
          <InspectorRow label="Color" animated={keyed(layer, 'colorn')}>
            {(labelId) => (
              <ColorControl
                value={propertyColorToHex(layer.overrides?.color ?? '1 1 1')}
                labelledBy={labelId}
                onChange={(hex) =>
                  update('color', (current) =>
                    current.kind === 'particle'
                      ? {
                          ...current,
                          overrides: { ...current.overrides, color: hexToPropertyColor(hex) },
                        }
                      : current,
                  )
                }
              />
            )}
          </InspectorRow>
          <ParticleEditor key={layer.id} document={document} layer={layer} change={change} />
        </>
      )}
      {layer.kind === 'sound' && (
        <SoundSettings
          layer={layer}
          update={(field, edit) =>
            update(field, (current) => (current.kind === 'sound' ? edit(current) : current))
          }
        />
      )}

      {isMakerGroup(layer) &&
        document.layers.toReversed().map(
          (member) =>
            canGroup(document, member) &&
            (canDrawSpace || !needsSpace(member)) &&
            groupsFor(document, member).some(({ id }) => id === layer.id) && (
              <InspectorRow key={member.id} label={layerLabel(member)}>
                {(labelId) => (
                  <Switch
                    checked={layerGroup(member) === layer.id}
                    disabled={
                      locked ||
                      layerLocked(document, member) ||
                      ('follow' in member && !!member.follow)
                    }
                    onCheckedChange={(inGroup) =>
                      change((current) =>
                        setLayerGroup(current, member.id, inGroup ? layer.id : undefined),
                      )
                    }
                    aria-labelledby={labelId}
                    className="ml-auto"
                  />
                )}
              </InspectorRow>
            ),
        )}

      {/* A dropdown cannot keep a sound quiet, so it has no Shown */}
      {layer.kind !== 'sound' && (
        <InspectorRow label="Shown">
          {(labelId) => (
            <SelectControl
              options={shownOptions(document)}
              value={shownValue(layer)}
              labelledBy={labelId}
              onChange={(value) => {
                const [name, condition] = value.split('=')
                change((current) =>
                  showLayerWhen(
                    current,
                    layer.id,
                    value === ALWAYS
                      ? undefined
                      : value.startsWith('@')
                        ? { checkbox: value.slice(1) }
                        : { name: name || undefined, condition: condition || undefined },
                  ),
                )
              }}
              triggerClassName={cn(PANEL_FIELD, 'h-7 w-full max-w-none text-xs')}
            />
          )}
        </InspectorRow>
      )}
    </div>
  )
}

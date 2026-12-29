import { useRef, useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import type { PuppetConstraints } from '@wallpaperx/contracts/puppet'
import { autoWeights } from '@wallpaperx/puppet/mesh'
import { boneId, restSkeleton } from '@wallpaperx/puppet/skeleton'
import { SelectControl } from '@/components/settings/controls/select-control'
import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/ui/icon-button'
import {
  addBone,
  BONE_PRESETS,
  canHang,
  changeBone,
  editBody,
  presetOf,
  removeBone,
  setConstraints,
  setPreset,
  setTies,
  tiesOf,
  type Point,
} from '@/lib/puppet-edit'
import { cn } from '@/lib/utils'
import { InspectorRow } from '../inspector-row'
import { NameField } from '../name-field'
import { NumberField, PANEL_FIELD } from '../number-field'
import { SwitchRow } from '../switch-row'
import { ValueSlider } from '../value-slider'
import { BoneList, drawBones, nearest } from './bones'
import { restPose } from './rest-pose'
import { PuppetViewport } from './puppet-viewport'
import { StepPanel } from './step-panel'
import { PanelGroup } from './panel-group'
import type { StepProps } from './puppet-editor'

const FIELD = cn(PANEL_FIELD, 'h-7 w-full max-w-none text-xs')
const degrees = (radians: number) => Math.round((radians * 1800) / Math.PI) / 10
const radians = (value: number) => (value * Math.PI) / 180
const lastOf = (vector: unknown) => (typeof vector === 'string' ? Number(vector.split(' ')[2]) : 0)
/** Down is 90, as in Wallpaper Engine. */
const directionOf = (vector: unknown) => {
  const [x = 0, y = -1] = typeof vector === 'string' ? vector.split(' ').map(Number) : []
  return degrees(Math.atan2(-y, x))
}

type SliderSetting = {
  label: string
  min: number
  max: number
  suffix?: string
  get: (settings: PuppetConstraints) => number
  set: (value: number) => PuppetConstraints
}
const plain = (
  key: string,
  label: string,
  max: number,
  extra: Partial<SliderSetting> = {},
): SliderSetting => ({
  label,
  min: 0,
  max,
  get: (settings) => Number(settings[key] ?? 0),
  set: (value) => ({ [key]: value }),
  ...extra,
})
// Inertia is kept as how little of it there is
const inertia = (key: string) =>
  plain(key, 'Inertia', 100, {
    get: (settings) => 100 - Number(settings[key] ?? 30),
    set: (value) => ({ [key]: 100 - value }),
  })

/** What there is to set about how a bone moves by itself, for what it does. */
function slidersFor(settings: PuppetConstraints): SliderSetting[] {
  if (settings.ikce) {
    return (['ikrmin', 'ikrmax'] as const).map((key) => ({
      label: key === 'ikrmin' ? 'Bent at most' : 'Straight at most',
      min: 0,
      max: 180,
      suffix: '°',
      get: (now) => degrees(now[key] ?? (key === 'ikrmin' ? 0 : Math.PI)),
      set: (value) => ({ [key]: radians(value) }),
    }))
  }
  if (settings.ik) {
    return [
      plain('ikd', settings.ikm === 'rope' ? 'Rope bones' : 'Bones that bend', 12, { min: 1 }),
      ...(settings.ikm === 'rope'
        ? [plain('m', 'Weight', 3000), plain('tf', 'Friction', 100)]
        : []),
      ...(settings.ikr ? [plain('ikrd', 'Turns within', 300, { suffix: 'px' })] : []),
    ]
  }
  if (!settings.se && !settings.re) return []
  return [
    ...(settings.r
      ? [
          ...(settings.se ? [plain('rs', 'Stiffness', 1000)] : []),
          plain('rf', 'Friction', 100),
          inertia('ri'),
        ]
      : []),
    ...(settings.t
      ? [
          ...(settings.se ? [plain('ts', 'Stiffness', 1000)] : []),
          plain('tf', 'Friction', 100),
          inertia('ti'),
          plain('tm', 'Farthest', 1000, { suffix: 'px' }),
        ]
      : []),
    ...(settings.ge
      ? [
          plain('m', 'Weight', 200),
          plain('gd', 'Falls towards', 360, {
            suffix: '°',
            get: (now) => (directionOf(now.gd) + 360) % 360,
            set: (value) => ({
              gd: `${Math.cos(radians(value))} ${-Math.sin(radians(value))} 0`,
            }),
          }),
        ]
      : []),
    plain('s', 'Length', 500, { suffix: 'px' }),
    plain('a', 'Points to', 360, {
      suffix: '°',
      min: -180,
      max: 180,
      get: (now) => {
        const [x = 1, y = 0] = typeof now.a === 'string' ? now.a.split(' ').map(Number) : []
        return degrees(Math.atan2(-y, x))
      },
      set: (value) => ({ a: `${Math.cos(radians(value))} ${-Math.sin(radians(value))} 0` }),
    }),
    ...(settings.la
      ? (['lamin', 'lamax'] as const).map((key): SliderSetting => ({
          label: key === 'lamin' ? 'Turns right' : 'Turns left',
          min: key === 'lamin' ? -180 : 0,
          max: key === 'lamin' ? 0 : 180,
          suffix: '°',
          get: (now) => degrees(lastOf(now[key])),
          set: (value) => ({ [key]: `0 0 ${radians(value)}` }),
        }))
      : []),
  ]
}

/** Switches beside the sliders: which key each turns, and what it is called. */
function switchesFor(settings: PuppetConstraints): [key: string, label: string][] {
  if (settings.ik && settings.ikm === 'rope') {
    return [
      ['ge', 'Falls'],
      ['ikse', 'Stretches'],
      ['ikfe', 'Loose end'],
    ]
  }
  if (settings.ik) {
    return [
      ['ikg', 'Picks its side'],
      ['ikr', 'Turns to target'],
    ]
  }
  if (!settings.se && !settings.re) return []
  return [
    ['r', 'Turns'],
    ['t', 'Slides'],
    ['ge', 'Falls'],
    ['la', 'Limit turning'],
  ]
}

/** The bones inside the puppet, what each hangs on, and how each moves by itself. */
export function BonesStep({ editing, picture, bone, onBone }: StepProps) {
  const { source, edit, model } = editing
  const body = source.puppet
  const dragged = useRef<number | null>(null)
  const [tie, setTie] = useState<string | undefined>()
  const rest = restSkeleton({ ...body, referencepose: [] })
  const places = body.bones.map(({ origin }): Point => [origin[0], origin[1]])
  const index = body.bones.findIndex((one, at) => boneId(one, at) === bone)
  const picked = body.bones[index]
  // A new bone takes its share of the picture; weights painted by hand stay, and only change on asking
  const plainWeights = useRef(source.animations?.length === 0 && body.bones.length < 3)

  const place = (at: Point) => {
    const id = Math.max(0, ...body.bones.map(boneId)) + 1
    edit((current) => {
      const next = addBone(at, bone ?? boneId(body.bones[0], 0))(current)
      return plainWeights.current ? editBody(autoWeights)(next) : next
    })
    onBone(id)
  }
  const settings = picked?.constraints ?? {}
  const others = body.bones.flatMap((one, at) =>
    at === index ? [] : [{ value: String(boneId(one, at)), label: one.name || `Bone ${at + 1}` }],
  )
  const ties = picked ? tiesOf(picked) : []

  return (
    <>
      <PuppetViewport
        label="Bones"
        picture={picture}
        model={model}
        pose={restPose(editing)}
        tool={{
          cursor: 'crosshair',
          onDown: ({ at, lens }) => {
            const found = nearest(places, at, lens)
            if (found < 0) {
              place(at)
              return
            }
            dragged.current = boneId(body.bones[found], found)
            onBone(dragged.current)
          },
          onDrag: ({ at }) => {
            if (dragged.current === null) return
            edit(changeBone(dragged.current, { origin: [...at, 0] }), `bone${dragged.current}`)
          },
          onUp: () => {
            dragged.current = null
            editing.settle()
          },
        }}
        overlay={(context, lens) =>
          drawBones(context, lens, {
            world: rest.bind,
            parents: rest.parents,
            picked: index,
            chains: model.chains,
          })
        }
      />
      <StepPanel hint="Click to add a bone on the picked one. Drag a bone to move it.">
        <PanelGroup
          title="Bones"
          action={
            <Button
              size="xs"
              variant="ghost"
              onClick={() => {
                plainWeights.current = true
                edit(editBody(autoWeights))
              }}
            >
              Share out again
            </Button>
          }
        >
          <BoneList body={body} picked={bone} onPick={onBone} />
        </PanelGroup>
        {picked && bone !== null && (
          <>
            <PanelGroup
              title={picked.name || 'Bone'}
              action={
                <IconButton
                  icon={Trash2}
                  size="sm"
                  aria-label="Remove bone"
                  title="Remove"
                  disabled={body.bones.length < 2}
                  className="hover:text-destructive"
                  onClick={() => {
                    edit(removeBone(bone))
                    onBone(null)
                  }}
                />
              }
            >
              <InspectorRow label="Name">
                {() => (
                  <NameField
                    label="Bone name"
                    text={picked.name ?? ''}
                    onRename={(name) => edit(changeBone(bone, { name }))}
                  />
                )}
              </InspectorRow>
              <InspectorRow label="Hangs on">
                {(labelId) => (
                  <SelectControl
                    options={[
                      { value: '-1', label: 'Nothing' },
                      ...body.bones.flatMap((one, at) =>
                        canHang(body, index, at)
                          ? [{ value: String(at), label: one.name || `Bone ${at + 1}` }]
                          : [],
                      ),
                    ]}
                    value={String(picked.parent ?? -1)}
                    labelledBy={labelId}
                    onChange={(value) => edit(changeBone(bone, { parent: Number(value) }))}
                    triggerClassName={FIELD}
                  />
                )}
              </InspectorRow>
              <InspectorRow label="Place">
                {() => (
                  <div className="flex w-full gap-1">
                    {([0, 1] as const).map((axis) => (
                      <NumberField
                        key={axis}
                        label={axis === 0 ? 'X' : 'Y'}
                        prefix={axis === 0 ? 'X' : 'Y'}
                        value={picked.origin[axis]}
                        className="flex-1"
                        onChange={(value) =>
                          edit(
                            changeBone(bone, {
                              origin: picked.origin.map((part, at) => (at === axis ? value : part)),
                            }),
                          )
                        }
                      />
                    ))}
                  </div>
                )}
              </InspectorRow>
              <InspectorRow label="Angle">
                {(labelId) => (
                  <ValueSlider
                    min={-180}
                    max={180}
                    step={1}
                    suffix="°"
                    value={degrees(picked.angles[2])}
                    labelledBy={labelId}
                    onChange={(value) =>
                      edit(
                        changeBone(bone, {
                          angles: [picked.angles[0], picked.angles[1], radians(value)],
                        }),
                        `angle${bone}`,
                      )
                    }
                  />
                )}
              </InspectorRow>
            </PanelGroup>
            <PanelGroup title="Moves by itself">
              <InspectorRow label="It">
                {(labelId) => (
                  <SelectControl
                    options={BONE_PRESETS}
                    value={presetOf(picked)}
                    labelledBy={labelId}
                    onChange={(value) => edit(setPreset(bone, value))}
                    triggerClassName={FIELD}
                  />
                )}
              </InspectorRow>
              {switchesFor(settings).map(([key, label]) => (
                <SwitchRow
                  key={key}
                  label={label}
                  checked={settings[key] === true}
                  onChange={(checked) => edit(setConstraints(bone, { [key]: checked }))}
                />
              ))}
              {slidersFor(settings).map(({ label, min, max, suffix, get, set }) => (
                <InspectorRow key={label} label={label}>
                  {(labelId) => (
                    <ValueSlider
                      min={min}
                      max={max}
                      step={1}
                      suffix={suffix}
                      value={get(settings)}
                      labelledBy={labelId}
                      onChange={(value) =>
                        edit(setConstraints(bone, set(value)), `${label}${bone}`)
                      }
                    />
                  )}
                </InspectorRow>
              ))}
            </PanelGroup>
            <PanelGroup title="Tied to">
              {ties.map(({ target, mode }) => (
                <InspectorRow
                  key={target}
                  label={others.find(({ value }) => Number(value) === target)?.label ?? 'Bone'}
                  trailing={
                    <IconButton
                      icon={Trash2}
                      size="sm"
                      aria-label="Remove tie"
                      title="Remove"
                      className="hover:text-destructive"
                      onClick={() =>
                        edit(
                          setTies(
                            bone,
                            ties.filter((one) => one.target !== target),
                          ),
                        )
                      }
                    />
                  }
                >
                  {(labelId) => (
                    <SelectControl
                      options={[
                        { value: 'transform', label: 'Place and angle' },
                        { value: 'origin', label: 'Place only' },
                      ]}
                      value={mode === 'origin' ? 'origin' : 'transform'}
                      labelledBy={labelId}
                      onChange={(next) =>
                        edit(
                          setTies(
                            bone,
                            ties.map((one) =>
                              one.target === target ? { target, mode: next } : one,
                            ),
                          ),
                        )
                      }
                      triggerClassName={FIELD}
                    />
                  )}
                </InspectorRow>
              ))}
              <InspectorRow
                label="Another bone"
                trailing={
                  <IconButton
                    icon={Plus}
                    size="sm"
                    aria-label="Tie to this bone"
                    title="Tie"
                    disabled={!tie}
                    onClick={() => {
                      if (!tie) return
                      edit(setTies(bone, [...ties, { target: Number(tie), mode: 'transform' }]))
                      setTie(undefined)
                    }}
                  />
                }
              >
                {(labelId) => (
                  <SelectControl
                    options={others.filter(
                      ({ value }) => !ties.some(({ target }) => target === Number(value)),
                    )}
                    value={tie ?? ''}
                    labelledBy={labelId}
                    onChange={setTie}
                    triggerClassName={FIELD}
                  />
                )}
              </InspectorRow>
              {ties.length > 0 && (
                <p className="text-muted-foreground px-1 text-xs">
                  Motions say how tightly, from 0 to 1
                </p>
              )}
            </PanelGroup>
          </>
        )}
      </StepPanel>
    </>
  )
}

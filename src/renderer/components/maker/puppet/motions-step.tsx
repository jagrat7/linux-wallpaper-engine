import { useEffect, useEffectEvent, useState } from 'react'
import {
  ChevronLeft,
  ChevronRight,
  DiamondMinus,
  DiamondPlus,
  Pause,
  Play,
  Plus,
  Trash2,
} from 'lucide-react'
import type { MakerKey } from '@wallpaperx/contracts/maker-animation'
import { playbackFrame } from '@wallpaperx/contracts/maker-animation'
import type { PuppetAnimation, PuppetKey } from '@wallpaperx/contracts/puppet'
import { appearanceAt } from '@wallpaperx/puppet/compile'
import { loopKeys } from '@wallpaperx/puppet/keys'
import { keysFor, poseModel } from '@wallpaperx/puppet/pose'
import { boneId } from '@wallpaperx/puppet/skeleton'
import { SelectControl } from '@/components/settings/controls/select-control'
import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/ui/icon-button'
import { Switch } from '@/components/ui/switch'
import {
  addAnimation,
  changeAnimation,
  easeOf,
  keysOf,
  keyValue,
  moveKey,
  nextId,
  pickAppearance,
  removeKey,
  setEase,
  tiesOf,
  valueAt,
  type Channel,
  type Ease,
} from '@/lib/puppet-edit'
import { cn } from '@/lib/utils'
import { InspectorRow } from '../inspector-row'
import { NameField } from '../name-field'
import { NumberField, PANEL_FIELD } from '../number-field'
import { SwitchRow } from '../switch-row'
import { Curve, type KeyDrag } from '../timeline-curve'
import { ValueSlider } from '../value-slider'
import { BoneList, drawBones, drawControllers, placeOf } from './bones'
import { PickList } from './pick-list'
import { ToolButtons } from './tool-buttons'
import { PuppetViewport } from './puppet-viewport'
import { StepPanel } from './step-panel'
import { PanelGroup } from './panel-group'
import { usePoseTool, type PoseTool } from './use-pose-tool'
import type { StepProps } from './puppet-editor'

const FIELD = cn(PANEL_FIELD, 'h-7 w-full max-w-none text-xs')
const MODES = [
  { value: 'loop', label: 'Loop' },
  { value: 'mirror', label: 'Mirror' },
  { value: 'single', label: 'Once' },
] as const
const EASES = [
  { value: 'eased', label: 'Eased' },
  { value: 'straight', label: 'Straight' },
  { value: 'held', label: 'Held' },
] as const
const AXES = ['X', 'Y', 'Z'] as const
const toDegrees = 180 / Math.PI

/** A key as the scene's own timeline draws one, whose handles count from the gap's ends. */
const asCurve = ({ frame, value, step, front, back }: PuppetKey): MakerKey => ({
  frame,
  value,
  ...(step || !front?.x || front.enabled === false
    ? { linear: true }
    : { outgoing: Math.min(0.95, Math.max(0.05, front.x / 2)) }),
  ...(back?.x && back.enabled !== false && !step
    ? { incoming: Math.min(0.95, Math.max(0.05, -back.x / 2)) }
    : {}),
})

interface Option {
  key: string
  label: string
  channel: Channel
  /** How its value reads: degrees instead of radians, for a turn. */
  unit?: number
  min: number
  max: number
  step: number
  suffix?: string
}

/** The puppet's motions: when each bone turns, moves, scales, fades and comes to the front. */
export function MotionsStep({ editing, picture, bone, onBone }: StepProps) {
  const { source, edit, model } = editing
  const body = source.puppet
  const [chosen, setChosen] = useState<number | null>(null)
  const [mode, setMode] = useState<PoseTool>('turn')
  const [controller, setController] = useState(-1)
  const [seconds, setSeconds] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [picked, setPicked] = useState('')
  const [drag, setDrag] = useState<KeyDrag | null>(null)
  const animations = source.animations ?? []
  const animation = animations.find(({ id }) => id === chosen) ?? animations[0]

  const { fps, length } = animation ?? { fps: 30, length: 1 }
  const elapsed = seconds * fps
  const frame = animation
    ? Math.min(length, Math.round(playbackFrame(elapsed, { fps, length, mode: animation.mode })))
    : 0
  const tick = useEffectEvent((time: number) => {
    if (animation?.mode === 'single' && time * fps > length) {
      setPlaying(false)
      return
    }
    setSeconds(time)
  })
  const from = useEffectEvent(() => seconds)
  useEffect(() => {
    if (!playing) return undefined
    const [start, before] = [performance.now(), from()]
    let next = requestAnimationFrame(function step() {
      tick(before + (performance.now() - start) / 1000)
      next = requestAnimationFrame(step)
    })
    return () => cancelAnimationFrame(next)
  }, [playing])

  const clip = model.clips?.find(({ id }) => id === animation?.id)
  const pose = poseModel(model, clip, frame)
  const index = body.bones.findIndex((one, at) => boneId(one, at) === bone)
  const parents = model.bones?.map(({ parent }) => parent) ?? []
  const controllers = model.controllers ?? []
  const target = controllers[controller]

  const change = (next: (now: PuppetAnimation) => PuppetAnimation | null, together?: string) =>
    animation && edit(changeAnimation(animation.id, next), together)
  const seek = (at: number) => {
    setPlaying(false)
    setSeconds(Math.min(length, Math.max(0, Math.round(at))) / fps)
  }

  const channelOf = (of: 'bone' | 'target' | 'side', id: number) => ({
    turn: { of, id, field: 'angles', axis: 2 } as const,
    move: ([0, 1] as const).map((axis) => ({ of, id, field: 'origin', axis }) as const),
    scale: ([0, 1] as const).map((axis) => ({ of, id, field: 'scale', axis }) as const),
  })
  const tool = usePoseTool({
    mode,
    world: pose.world,
    controllers: pose.controllers,
    picked: index,
    pickedController: controller,
    onPick: (at) => {
      setController(-1)
      onBone(boneId(body.bones[at], at))
    },
    onPickController: (at) => {
      setController(at)
      onBone(null)
    },
    onPose: (at, matrix) => {
      setPlaying(false)
      setPicked('')
      const id = boneId(body.bones[at], at)
      const local = Array.from(model.unposed?.matrices[at] ?? model.bones?.[at].matrix ?? [])
      const above = body.bones[parents[at]]?.angles ?? [0, 0, 0]
      const keys = keysFor(matrix, parents[at] < 0 ? null : pose.world[parents[at]], {
        origin: local.slice(12, 15),
        angles: body.bones[at].angles.map((angle, axis) => angle - above[axis]),
      })
      const { turn, move, scale } = channelOf('bone', id)
      change(
        (now) =>
          mode === 'turn'
            ? keyValue(now, turn, frame, keys.angles[2])
            : (mode === 'move' ? move : scale).reduce(
                (moved, channel) =>
                  keyValue(
                    moved,
                    channel,
                    frame,
                    keys[mode === 'move' ? 'origin' : 'scale'][channel.axis],
                  ),
                now,
              ),
        `${mode}${id}:${frame}`,
      )
    },
    onMoveController: (at, place) => {
      setPlaying(false)
      const { bone: end, kind, matrix } = controllers[at]
      const id = boneId(body.bones[end], end)
      change(
        (now) =>
          channelOf(kind === 1 ? 'side' : 'target', id).move.reduce(
            (moved, channel) =>
              keyValue(moved, channel, frame, place[channel.axis] - matrix[12 + channel.axis]),
            now,
          ),
        `controller${at}:${frame}`,
      )
    },
    settle: editing.settle,
  })

  const longest = Math.max(picture.width, picture.height)
  const placing = (of: 'bone' | 'target' | 'side', id: number): Option[] => [
    ...([0, 1] as const).map((axis) => ({
      key: `${of}${id}move${axis}`,
      label: `Move ${AXES[axis]}`,
      channel: channelOf(of, id).move[axis],
      min: -longest / 2,
      max: longest / 2,
      step: 1,
      suffix: 'px',
    })),
    {
      key: `${of}${id}turn`,
      label: 'Turn',
      channel: channelOf(of, id).turn,
      unit: toDegrees,
      min: -180,
      max: 180,
      step: 1,
      suffix: '°',
    },
  ]
  const options: Option[] = target
    ? placing(
        target.kind === 1 ? 'side' : 'target',
        boneId(body.bones[target.bone], target.bone),
      ).slice(0, target.kind === 1 ? 2 : 3)
    : bone !== null && index >= 0
      ? [
          ...placing('bone', bone),
          ...([0, 1] as const).map((axis) => ({
            key: `scale${axis}`,
            label: `Scale ${AXES[axis]}`,
            channel: channelOf('bone', bone).scale[axis],
            min: 0,
            max: 3,
            step: 0.01,
          })),
          {
            key: 'alpha',
            label: 'Opacity',
            channel: { of: 'bone', id: bone, field: 'alpha', axis: 0 },
            min: 0,
            max: 1,
            step: 0.01,
          },
          {
            key: 'order',
            label: 'In front',
            channel: { of: 'bone', id: bone, field: 'priorityoffset', axis: 0 },
            min: -1000,
            max: 1000,
            step: 10,
          },
          ...tiesOf(body.bones[index]).map(({ target: to }) => ({
            key: `tie${to}`,
            label: `Tied to ${body.bones.find((one, at) => boneId(one, at) === to)?.name ?? 'bone'}`,
            channel: { of: 'tie', id: bone, target: to } as const,
            min: 0,
            max: 1,
            step: 0.01,
          })),
        ]
      : (body.expressions ?? []).map(({ id, name, blendshapematrix }) => ({
          key: `shape${id}`,
          label: name || `Shape ${id}`,
          channel: { of: 'shape', id },
          min: 0,
          max: Math.max(1, ...blendshapematrix.map(({ x = 1 }) => x)),
          step: 0.01,
        }))
  // The graph follows what is dragged in the picture until a setting is picked
  const posed = { turn: 'turn', move: 'move0', scale: 'scale0' }[mode]
  const option =
    options.find(({ key }) => key === picked) ??
    options.find(({ key }) => key.endsWith(posed)) ??
    options[0]
  const keys = animation && option ? keysOf(animation, option.channel) : []
  const looped = animation?.mode === 'loop' && animation.wraploop ? loopKeys(keys, length) : keys
  const current = keys.find((key) => key.frame === frame)
  const shownKeys = keys.map((key) =>
    drag && key.frame === drag.from ? { ...key, frame: drag.to } : key,
  )

  return (
    <>
      <div className="flex min-w-0 flex-1 flex-col">
        <PuppetViewport
          label="Motions"
          picture={picture}
          model={model}
          pose={pose}
          tool={animation ? tool : {}}
          overlay={(context, lens) => {
            if (playing) return
            drawBones(context, lens, {
              world: pose.world,
              parents,
              picked: index,
              chains: model.chains,
            })
            drawControllers(
              context,
              lens,
              controllers.map(({ bone: end, kind }, at) => {
                const chain = model.chains?.find(({ joints }) => joints.at(-1) === end)
                const joint = chain?.joints[Math.floor(chain.joints.length / 2)] ?? end
                return {
                  place: placeOf(pose.controllers[at]),
                  kind,
                  joint: placeOf(pose.world[joint]),
                }
              }),
              controller,
            )
          }}
        />
        {animation && (
          <div role="group" aria-label="Timeline" className="shrink-0 border-t pt-2 pb-3">
            <div className="flex items-center gap-1 px-3">
              <IconButton
                icon={playing ? Pause : Play}
                aria-label={playing ? 'Pause' : 'Play'}
                title={playing ? 'Pause' : 'Play'}
                onClick={() => {
                  if (!playing && animation.mode === 'single' && elapsed >= length) setSeconds(0)
                  setPlaying(!playing)
                }}
              />
              <IconButton
                icon={ChevronLeft}
                aria-label="Previous key"
                title="Previous key"
                disabled={!keys.some((key) => key.frame < frame)}
                onClick={() => seek(keys.findLast((key) => key.frame < frame)?.frame ?? 0)}
              />
              <IconButton
                icon={current ? DiamondMinus : DiamondPlus}
                aria-label={current ? 'Remove key' : 'Add key'}
                title={current ? 'Remove key' : 'Add key'}
                disabled={!option}
                onClick={() =>
                  option &&
                  change((now) =>
                    current
                      ? removeKey(now, option.channel, frame)
                      : keyValue(now, option.channel, frame, valueAt(now, option.channel, frame)),
                  )
                }
              />
              <IconButton
                icon={ChevronRight}
                aria-label="Next key"
                title="Next key"
                disabled={!keys.some((key) => key.frame > frame)}
                onClick={() => seek(keys.find((key) => key.frame > frame)?.frame ?? frame)}
              />
              <NumberField
                label="Frame"
                value={frame}
                step={1}
                min={0}
                max={length}
                onChange={seek}
              />
              <span className="text-muted-foreground text-xs tabular-nums">of {length}</span>
              {option && <span className="ml-3 truncate text-xs font-medium">{option.label}</span>}
              {option && current && (
                <SelectControl
                  options={EASES}
                  value={easeOf(current)}
                  onChange={(ease: Ease) =>
                    change((now) => setEase(now, option.channel, frame, ease))
                  }
                  triggerClassName={cn(PANEL_FIELD, 'ml-auto h-7 w-28 text-xs')}
                />
              )}
            </div>
            <Curve
              discrete={false}
              keys={shownKeys.map(asCurve)}
              events={[]}
              curve={(drag ? shownKeys : looped).map(asCurve).toSorted((a, b) => a.frame - b.frame)}
              length={length}
              frame={frame}
              seek={seek}
              drag={drag}
              onDrag={setDrag}
              onDrop={({ from: start, to }) => {
                if (option) change((now) => moveKey(now, option.channel, start, to))
                seek(to)
              }}
            />
          </div>
        )}
      </div>
      <StepPanel hint={animation ? undefined : 'A motion says how the bones move over time.'}>
        <PanelGroup
          title="Motions"
          action={
            <IconButton
              icon={Plus}
              size="sm"
              aria-label="Add motion"
              title="Add motion"
              onClick={() => {
                setChosen(nextId(source.animations))
                setSeconds(0)
                edit(addAnimation)
              }}
            />
          }
        >
          {animations.length > 1 && (
            <PickList
              label="Motions"
              picked={animation?.id ?? null}
              rows={animations}
              onPick={(id) => {
                setChosen(id)
                seek(0)
              }}
            />
          )}
          {animation ? (
            <>
              <InspectorRow
                label="Name"
                trailing={
                  <IconButton
                    icon={Trash2}
                    size="sm"
                    aria-label="Remove motion"
                    title="Remove"
                    className="hover:text-destructive"
                    onClick={() => change(() => null)}
                  />
                }
              >
                {() => (
                  <NameField
                    label="Motion name"
                    text={animation.name}
                    onRename={(name) => change((now) => ({ ...now, name }))}
                  />
                )}
              </InspectorRow>
              <InspectorRow label="Plays">
                {(labelId) => (
                  <SelectControl
                    options={MODES}
                    value={animation.mode}
                    labelledBy={labelId}
                    onChange={(next) => change((now) => ({ ...now, mode: next }))}
                    triggerClassName={FIELD}
                  />
                )}
              </InspectorRow>
              {animation.mode === 'loop' && (
                <SwitchRow
                  label="Smooth loop"
                  checked={animation.wraploop ?? false}
                  onChange={(wraploop) => change((now) => ({ ...now, wraploop }))}
                />
              )}
              <InspectorRow label="Length">
                {() => (
                  <div className="flex w-full items-center gap-1">
                    <NumberField
                      label="Frames"
                      value={length}
                      step={1}
                      min={1}
                      max={3600}
                      className="flex-1"
                      onChange={(next) => change((now) => ({ ...now, length: Math.round(next) }))}
                    />
                    <span className="text-muted-foreground text-xs">at</span>
                    <NumberField
                      label="Frames a second"
                      suffix="fps"
                      value={fps}
                      step={1}
                      min={1}
                      max={120}
                      className="flex-1 [&_input]:pr-7"
                      onChange={(next) => change((now) => ({ ...now, fps: Math.round(next) }))}
                    />
                  </div>
                )}
              </InspectorRow>
              <InspectorRow label="Softness">
                {(labelId) => (
                  <ValueSlider
                    min={0}
                    max={1}
                    step={0.01}
                    floor={0}
                    ceiling={1}
                    value={Number(animation.smoothing ?? 0)}
                    labelledBy={labelId}
                    onChange={(smoothing) =>
                      change(
                        (now) => ({ ...now, smoothing, stiffness: now.stiffness ?? 50 }),
                        'smoothing',
                      )
                    }
                  />
                )}
              </InspectorRow>
            </>
          ) : (
            <Button size="sm" variant="outline" className="mt-1" onClick={() => edit(addAnimation)}>
              <Plus />
              Add motion
            </Button>
          )}
        </PanelGroup>
        {animation && (
          <>
            <ToolButtons mode={mode} onMode={setMode} />
            <PanelGroup
              title="Bones"
              action={
                (bone !== null || target) && (
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={() => {
                      onBone(null)
                      setController(-1)
                    }}
                  >
                    Pick none
                  </Button>
                )
              }
            >
              <BoneList
                body={body}
                picked={bone}
                onPick={(id) => {
                  setController(-1)
                  onBone(id)
                }}
              />
            </PanelGroup>
            {options.length > 0 && (
              <PanelGroup
                title={
                  target
                    ? target.kind === 1
                      ? 'Side it bends to'
                      : 'Target'
                    : bone === null
                      ? 'Shapes'
                      : body.bones[index]?.name || 'Bone'
                }
              >
                {options.map(({ key, label, channel, unit = 1, ...range }) => (
                  <div
                    key={key}
                    onPointerDownCapture={() => setPicked(key)}
                    onFocusCapture={() => setPicked(key)}
                    className={cn('rounded-md', key === option?.key && 'bg-muted/50')}
                  >
                    <InspectorRow label={label}>
                      {(labelId) => (
                        <ValueSlider
                          {...range}
                          value={valueAt(animation, channel, frame) * unit}
                          labelledBy={labelId}
                          onChange={(value) =>
                            change(
                              (now) => keyValue(now, channel, frame, value / unit),
                              `${key}:${frame}`,
                            )
                          }
                        />
                      )}
                    </InspectorRow>
                  </div>
                ))}
                {bone !== null && !target && (
                  <InspectorRow label="Moves it">
                    {(labelId) => (
                      <Switch
                        checked={animation.bones?.find(({ id }) => id === bone)?.enabled !== false}
                        aria-labelledby={labelId}
                        onCheckedChange={(enabled) =>
                          change((now) => {
                            const own = now.bones ?? []
                            return {
                              ...now,
                              bones: own.some(({ id }) => id === bone)
                                ? own.map((one) => (one.id === bone ? { ...one, enabled } : one))
                                : [...own, { id: bone, enabled }],
                            }
                          })
                        }
                      />
                    )}
                  </InspectorRow>
                )}
              </PanelGroup>
            )}
            {bone === null && !target && (body.appearancegroups ?? []).length > 0 && (
              <PanelGroup title="Drawings">
                {body.appearancegroups?.map((group) => {
                  const own = animation.appearanceselections?.find((one) => one.group === group.id)
                  const here = own?.keys?.some((key) => key.frame === frame)
                  return (
                    <InspectorRow
                      key={group.id}
                      label={group.name}
                      onReset={
                        here
                          ? () => change((now) => pickAppearance(now, group.id, frame, null))
                          : undefined
                      }
                    >
                      {(labelId) => (
                        <SelectControl
                          options={group.appearances.map(({ id, name }) => ({
                            value: String(id),
                            label: name,
                          }))}
                          value={String(appearanceAt(animation, group, frame))}
                          labelledBy={labelId}
                          onChange={(value) =>
                            change((now) => pickAppearance(now, group.id, frame, Number(value)))
                          }
                          triggerClassName={FIELD}
                        />
                      )}
                    </InspectorRow>
                  )
                })}
              </PanelGroup>
            )}
          </>
        )}
      </StepPanel>
    </>
  )
}

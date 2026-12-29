import { useEffect, useEffectEvent, useState, type ComponentType } from 'react'
import { useAtomValue } from '@effect/atom-react'
import { Redo2, Undo2 } from 'lucide-react'
import type { PuppetSource } from '@wallpaperx/contracts/puppet'
import { boneId } from '@wallpaperx/puppet/skeleton'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { IconButton } from '@/components/ui/icon-button'
import {
  usePuppetEditor,
  writeSource,
  type EditedPicture,
  type PuppetEditing,
} from '@/hooks/use-puppet-editor'
import { dataOf, rpcQuery } from '@/lib/rpc'
import { cn } from '@/lib/utils'
import { BonesStep } from './bones-step'
import { DrawingsStep } from './drawings-step'
import { MasksStep } from './masks-step'
import { MeshStep } from './mesh-step'
import { MotionsStep } from './motions-step'
import { PointsStep } from './points-step'
import { PoseStep } from './pose-step'
import { CameraContext, type Camera } from './puppet-viewport'
import { ShapesStep } from './shapes-step'
import { WeightsStep } from './weights-step'

/** What the editor of a puppet reads and writes in the project while it is open. */
export interface PuppetFiles {
  /** A texture's picture as a data URL. */
  readTexture(this: void, texture: string): Promise<string | null>
  saveMask(this: void, file: File): Promise<string | null>
}

export interface StepProps {
  editing: PuppetEditing
  picture: EditedPicture
  files: PuppetFiles
  /** The id of the picked bone, which every step shares. */
  bone: number | null
  onBone: (id: number | null) => void
}

const STEPS = [
  { id: 'mesh', label: 'Mesh', Step: MeshStep },
  { id: 'bones', label: 'Bones', Step: BonesStep },
  { id: 'weights', label: 'Weights', Step: WeightsStep },
  { id: 'motions', label: 'Motions', Step: MotionsStep },
  { id: 'pose', label: 'Pose', Step: PoseStep },
  { id: 'shapes', label: 'Shapes', Step: ShapesStep, rigs: true },
  { id: 'drawings', label: 'Drawings', Step: DrawingsStep, rigs: true },
  { id: 'masks', label: 'Masks', Step: MasksStep, rigs: true },
  { id: 'points', label: 'Points', Step: PointsStep, rigs: true },
] as const satisfies readonly {
  id: string
  label: string
  Step: ComponentType<StepProps>
  /** Takes a renderer that draws what it adds. */
  rigs?: boolean
}[]

interface PuppetEditorProps {
  name: string
  source: PuppetSource
  picture: EditedPicture
  files: PuppetFiles
  /** Opens on its motions, for a puppet that has bones. */
  animate: boolean
  onClose: () => void
  /** Saves the source; returns why it could not, or null. */
  onSave: (source: string) => Promise<string | null>
}

/** Makes a puppet of a picture, or changes one: its mesh, bones, weights, motions and the rest. */
export function PuppetEditor({
  name,
  source,
  picture,
  files,
  animate,
  onClose,
  onSave,
}: PuppetEditorProps) {
  const [size] = useState(() => [picture.width, picture.height] as const)
  const editing = usePuppetEditor(source, size)
  const [step, setStep] = useState<(typeof STEPS)[number]['id']>(animate ? 'motions' : 'bones')
  const [bone, setBone] = useState<number | null>(() =>
    source.puppet.bones.length > 0 ? boneId(source.puppet.bones[0], 0) : null,
  )
  const camera = useState<Camera>({ zoom: 1, pan: [0, 0] })
  const canRig = useAtomValue(rpcQuery('maker.snapshot'), dataOf)?.canRigPuppets
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [leaving, setLeaving] = useState(false)
  const { Step } = STEPS.find(({ id }) => id === step) ?? STEPS[0]
  // An undo can take the picked bone away
  const known = editing.source.puppet.bones.some((one, index) => boneId(one, index) === bone)

  const save = async () => {
    setSaving(true)
    setError(await onSave(writeSource(editing.source)))
    setSaving(false)
  }
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (!(event.ctrlKey || event.metaKey)) return
    if (event.target instanceof HTMLInputElement && event.target.type !== 'range') return
    const key = event.key.toLowerCase()
    if (key === 's') void save()
    else if (key === 'z') (event.shiftKey ? editing.redo : editing.undo)?.()
    else if (key === 'y') editing.redo?.()
    else return
    event.preventDefault()
    event.stopPropagation()
  })
  useEffect(() => {
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [])

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (open || saving) return
        if (editing.changed && !leaving) setLeaving(true)
        else onClose()
      }}
    >
      <DialogContent className="flex h-[94vh] max-w-[96vw] flex-col gap-0 overflow-hidden p-0 sm:max-w-[96vw]">
        <header className="flex h-12 shrink-0 items-center gap-3 border-b pr-12 pl-4">
          <DialogTitle className="max-w-40 truncate text-sm">{name}</DialogTitle>
          <DialogDescription className="sr-only">
            The mesh, bones and motions of this picture
          </DialogDescription>
          <nav aria-label="Steps" className="scrollbar-styled flex min-w-0 gap-0.5 overflow-x-auto">
            {STEPS.filter((one) => canRig || !('rigs' in one)).map(({ id, label }) => (
              <button
                key={id}
                type="button"
                aria-current={id === step ? 'step' : undefined}
                onClick={() => {
                  editing.settle()
                  setStep(id)
                }}
                className={cn(
                  'text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 h-7 rounded-md px-2.5 text-xs font-medium outline-none focus-visible:ring-2',
                  id === step && 'bg-accent text-foreground',
                )}
              >
                {label}
              </button>
            ))}
          </nav>
          <div className="ml-auto flex shrink-0 items-center gap-1">
            <IconButton
              icon={Undo2}
              aria-label="Undo"
              title="Undo (Ctrl+Z)"
              disabled={!editing.undo}
              onClick={editing.undo}
            />
            <IconButton
              icon={Redo2}
              aria-label="Redo"
              title="Redo (Ctrl+Shift+Z)"
              disabled={!editing.redo}
              onClick={editing.redo}
            />
            <Button size="sm" className="ml-1" disabled={saving} onClick={() => void save()}>
              {saving ? 'Saving…' : 'Save'}
            </Button>
          </div>
        </header>
        {(error || leaving) && (
          <div
            role="alert"
            className="bg-muted flex shrink-0 items-center gap-2 border-b px-4 py-2 text-sm"
          >
            <span className="min-w-0 flex-1">
              {error ?? 'Close without saving what you changed?'}
            </span>
            {leaving && !error && (
              <Button size="xs" variant="destructive" onClick={onClose}>
                Close without saving
              </Button>
            )}
            <Button
              size="xs"
              variant="ghost"
              onClick={() => {
                setLeaving(false)
                setError(null)
              }}
            >
              {error ? 'Dismiss' : 'Keep editing'}
            </Button>
          </div>
        )}
        <CameraContext value={camera}>
          <div className="flex min-h-0 flex-1">
            <Step
              editing={editing}
              picture={picture}
              files={files}
              bone={known ? bone : null}
              onBone={setBone}
            />
          </div>
        </CameraContext>
      </DialogContent>
    </Dialog>
  )
}

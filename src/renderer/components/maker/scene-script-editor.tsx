import { useState } from 'react'
import { useAtomValue } from '@effect/atom-react'
import { CodeXml } from 'lucide-react'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Dialog, DialogTrigger } from '@/components/ui/dialog'
import { dataOf, rpcQuery } from '@/lib/rpc'
import { ScriptPanel, type ScriptEditorProps } from './script-panel'
import { scriptTargets, type ScriptValues } from './scene-scripts'

export function SceneScriptEditor(props: ScriptEditorProps) {
  const [open, setOpen] = useState(false)
  const [discarding, setDiscarding] = useState(false)
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [picks, setPicks] = useState<Record<string, ScriptValues>>({})
  const canDrawParticles = useAtomValue(rpcQuery('maker.snapshot'), dataOf)?.canDrawParticles
  const targets = scriptTargets(props.document.layers, props.document.scene, canDrawParticles)
  const count = targets.filter((target) => target.source).length
  const dirty = targets.some(
    ({ id, source, values }) =>
      (drafts[id] ?? source) !== source ||
      (picks[id] && JSON.stringify(picks[id]) !== JSON.stringify(values)),
  )
  const show = (next: boolean) => {
    setDrafts({})
    setPicks({})
    setOpen(next)
  }
  const requestClose = () => (dirty ? setDiscarding(true) : show(false))
  return (
    <>
      <Dialog open={open} onOpenChange={(next) => (next ? show(true) : requestClose())}>
        <DialogTrigger asChild>
          <Button
            size="sm"
            variant="ghost"
            disabled={!targets.length}
            title="Edit SceneScript properties"
          >
            <CodeXml />
            Scripts{count > 0 && ' · ' + count}
          </Button>
        </DialogTrigger>
        {open && (
          <ScriptPanel
            {...props}
            targets={targets}
            drafts={drafts}
            picks={picks}
            setPicks={setPicks}
            setDrafts={setDrafts}
            dirty={dirty}
            cancel={requestClose}
            saved={() => show(false)}
          />
        )}
      </Dialog>
      <AlertDialog open={discarding} onOpenChange={setDiscarding}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Discard script changes?</AlertDialogTitle>
            <AlertDialogDescription>
              The scripts you edited have not been saved to the project.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep editing</AlertDialogCancel>
            <AlertDialogAction onClick={() => show(false)}>Discard</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

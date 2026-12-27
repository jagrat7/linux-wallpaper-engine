import { useState } from 'react'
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
import { ScriptPanel, type ScriptEditorProps } from './script-panel'
import { NO_DRAFTS, scriptTargets } from './scene-scripts'

export function SceneScriptEditor(props: ScriptEditorProps) {
  const [open, setOpen] = useState(false)
  const [discarding, setDiscarding] = useState(false)
  const [drafts, setDrafts] = useState(NO_DRAFTS)
  const targets = scriptTargets(props.document.layers, props.document.scene, props.followsHdr)
  const count = targets.filter((target) => target.source).length
  const dirty = targets.some(
    ({ id, source, values }) =>
      (drafts.sources[id] ?? source) !== source ||
      Object.keys(drafts.exposed[id] ?? {}).length > 0 ||
      (drafts.picks[id] && JSON.stringify(drafts.picks[id]) !== JSON.stringify(values)),
  )
  const show = (next: boolean) => {
    setDrafts(NO_DRAFTS)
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

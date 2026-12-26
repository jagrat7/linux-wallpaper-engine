import { useState } from 'react'
import { CodeXml } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogTrigger } from '@/components/ui/dialog'
import { ScriptPanel, type ScriptEditorProps } from './script-panel'
import { scriptTargets } from './scene-scripts'

export function SceneScriptEditor(props: ScriptEditorProps) {
  const [open, setOpen] = useState(false)
  const targets = scriptTargets(props.document.layers)
  const count = targets.filter((target) => target.source).length
  return (
    <Dialog open={open} onOpenChange={setOpen}>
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
      {open && <ScriptPanel {...props} targets={targets} close={() => setOpen(false)} />}
    </Dialog>
  )
}

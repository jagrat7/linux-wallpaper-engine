import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable'

import { Row, Rows, type DemoMeta } from '../demo'

export const meta: DemoMeta = { title: 'Resizable', components: ['resizable'] }

const box = 'flex h-full items-center justify-center p-4 text-sm'

export default function ResizableDemo() {
  return (
    <Rows>
      <Row label="horizontal" className="block">
        <ResizablePanelGroup orientation="horizontal" className="h-32 max-w-md rounded-lg border">
          <ResizablePanel defaultSize="60%">
            <div className={box}>Preview</div>
          </ResizablePanel>
          <ResizableHandle />
          <ResizablePanel>
            <div className={box}>Panel</div>
          </ResizablePanel>
        </ResizablePanelGroup>
      </Row>
      <Row label="with handle" className="block">
        <ResizablePanelGroup orientation="horizontal" className="h-32 max-w-md rounded-lg border">
          <ResizablePanel>
            <div className={box}>Preview</div>
          </ResizablePanel>
          <ResizableHandle withHandle />
          <ResizablePanel defaultSize="35%" minSize="20%" collapsible>
            <div className={box}>Collapsible</div>
          </ResizablePanel>
        </ResizablePanelGroup>
      </Row>
    </Rows>
  )
}

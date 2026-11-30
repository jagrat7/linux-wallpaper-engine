import { ChevronDown, RefreshCw } from 'lucide-react'

import { PageHeader } from '@/components/page-header'
import { Button } from '@/components/ui/button'

import { Rows, type DemoMeta } from '../demo'

export const meta: DemoMeta = {
  title: 'Page header',
  components: ['button'],
  custom: { file: 'src/renderer/components/page-header.tsx', exports: 'PageHeader' },
}

export default function PageHeaderDemo() {
  return (
    <Rows>
      <PageHeader
        className="mb-0"
        title="Installed"
        action={
          <Button variant="outline">
            <RefreshCw />
            Refresh
          </Button>
        }
      />
      <PageHeader className="mb-0" title="Displays" />
      <PageHeader
        className="mb-0"
        title="Browse"
        titleAddon={
          <Button
            variant="ghost"
            size="sm"
            className="text-muted-foreground hover:text-foreground -ml-2 h-7 gap-1.5 px-2 font-normal"
          >
            Steam Wallpaper Engine
            <ChevronDown className="size-3.5 opacity-50" />
          </Button>
        }
        action={
          <Button variant="outline">
            <RefreshCw />
            Refresh
          </Button>
        }
      />
    </Rows>
  )
}

import { AlertTriangle, Check, Package } from 'lucide-react'

import { SteamIcon } from '@/components/icons/steam'
import { Badge } from '@/components/ui/badge'

import { Row, Rows, type DemoMeta } from '../demo'

export const meta: DemoMeta = { title: 'Badge', components: ['badge'] }

export default function BadgeDemo() {
  return (
    <Rows>
      <Row label="variant">
        <Badge>Default</Badge>
        <Badge variant="secondary">Secondary</Badge>
        <Badge variant="outline">Outline</Badge>
        <Badge variant="destructive">Destructive</Badge>
        <Badge variant="ghost">Ghost</Badge>
        <Badge variant="link">Link</Badge>
      </Row>
      <Row label="status">
        <Badge variant="success">
          <Check />
          Installed
        </Badge>
        <Badge variant="warning">
          <AlertTriangle />
          Unavailable
        </Badge>
        <Badge variant="outline">Not installed</Badge>
      </Row>
      <Row label="overlay">
        <div className="from-chart-2 to-chart-4 flex gap-2 rounded-lg bg-gradient-to-br p-4">
          <Badge variant="overlay">
            <SteamIcon />
            Workshop
          </Badge>
          <Badge variant="overlay">
            <Package />
            Preset
          </Badge>
        </div>
      </Row>
    </Rows>
  )
}

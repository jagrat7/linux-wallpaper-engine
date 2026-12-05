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
    </Rows>
  )
}

import { Switch } from '@/components/ui/switch'

import { Row, Rows, type DemoMeta } from '../demo'

export const meta: DemoMeta = { title: 'Switch', components: ['switch'] }

export default function SwitchDemo() {
  return (
    <Rows>
      <Row label="default">
        <Switch aria-label="Mute" />
        <Switch defaultChecked aria-label="Displays in bottom bar" />
      </Row>
      <Row label="sm">
        <Switch size="sm" aria-label="Mute" />
        <Switch size="sm" defaultChecked aria-label="Displays in bottom bar" />
      </Row>
      <Row label="disabled">
        <Switch disabled aria-label="Close to tray" />
        <Switch disabled defaultChecked aria-label="Close to tray" />
      </Row>
    </Rows>
  )
}

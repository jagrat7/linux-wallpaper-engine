import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'

import { Row, Rows, type DemoMeta } from '../demo'

export const meta: DemoMeta = { title: 'Radio group', components: ['radio-group'] }

const RENDERERS = [
  { value: 'auto', label: 'Automatic' },
  { value: 'swaybg', label: 'swaybg' },
  { value: 'awww', label: 'awww' },
]

export default function RadioGroupDemo() {
  return (
    <Rows>
      <Row label="default">
        <RadioGroup defaultValue="auto" aria-label="Image renderer">
          {RENDERERS.map(({ value, label }) => (
            <div key={value} className="flex items-center gap-2">
              <RadioGroupItem value={value} id={`demo-renderer-${value}`} />
              <Label htmlFor={`demo-renderer-${value}`}>{label}</Label>
            </div>
          ))}
        </RadioGroup>
      </Row>
      <Row label="disabled">
        <RadioGroup defaultValue="swaybg" disabled aria-label="Image renderer">
          {RENDERERS.map(({ value, label }) => (
            <div key={value} className="flex items-center gap-2">
              <RadioGroupItem value={value} id={`demo-renderer-off-${value}`} />
              <Label htmlFor={`demo-renderer-off-${value}`}>{label}</Label>
            </div>
          ))}
        </RadioGroup>
      </Row>
    </Rows>
  )
}

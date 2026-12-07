import { IconTile } from '@/components/ui/icon-tile'
import { EffectIcon } from '@/components/maker/effect-icons'
import { groupLabel, MAKER_EFFECT_GROUPS } from '@/lib/maker'

import { Row, Rows, type DemoMeta } from '../demo'

export const meta: DemoMeta = {
  title: 'Effect icons',
  components: ['icon-tile'],
  custom: { file: 'src/renderer/components/maker/effect-icons.tsx', exports: 'EffectIcon' },
}

export default function EffectIconsDemo() {
  return (
    <Rows>
      {MAKER_EFFECT_GROUPS.map(({ group, effects }) => (
        <Row
          key={group}
          label={groupLabel(group)}
          className="grid max-w-md grid-cols-6 items-start gap-0.5"
        >
          {effects.map((effect) => (
            <IconTile
              key={effect.id}
              icon={<EffectIcon effect={effect.id} />}
              label={effect.name}
            />
          ))}
        </Row>
      ))}
      <Row label="unknown" className="grid max-w-md grid-cols-6 items-start gap-0.5">
        <IconTile icon={<EffectIcon effect="not-an-effect" />} label="Fallback" />
      </Row>
    </Rows>
  )
}

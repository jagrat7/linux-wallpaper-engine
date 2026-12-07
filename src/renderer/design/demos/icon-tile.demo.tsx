import { useState } from 'react'

import { IconTile } from '@/components/ui/icon-tile'
import { EffectIcon } from '@/components/maker/effect-icons'

import { Row, Rows, type DemoMeta } from '../demo'

export const meta: DemoMeta = { title: 'Icon tile', components: ['icon-tile'] }

export default function IconTileDemo() {
  const [selected, setSelected] = useState('waterripple')
  return (
    <Rows>
      <Row label="default" className="grid w-80 grid-cols-5 items-start gap-0.5">
        {['blur', 'tint', 'waterripple', 'filmgrain', 'spin'].map((effect) => (
          <IconTile
            key={effect}
            icon={<EffectIcon effect={effect} />}
            label={effect}
            selected={selected === effect}
            onClick={() => setSelected(effect)}
          />
        ))}
      </Row>
      <Row label="dimmed" className="grid w-80 grid-cols-5 items-start gap-0.5">
        <IconTile icon={<EffectIcon effect="fire" />} label="Fire" dimmed />
      </Row>
      <Row label="play" className="grid w-80 grid-cols-5 items-start gap-0.5">
        <IconTile icon={<EffectIcon effect="shake" />} label="always" />
        <IconTile icon={<EffectIcon effect="shake" />} label="hover" play="hover" />
        <IconTile icon={<EffectIcon effect="shake" />} label="never" play="never" />
      </Row>
      <Row label="no label" className="grid w-80 grid-cols-5 items-start gap-0.5">
        <IconTile icon={<EffectIcon effect="godrays" />} aria-label="God Rays" />
        <IconTile icon={<EffectIcon effect="nitro" />} aria-label="Nitro" disabled />
      </Row>
    </Rows>
  )
}

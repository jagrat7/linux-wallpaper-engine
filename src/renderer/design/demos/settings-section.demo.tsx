import { SettingRowArrow } from '@/components/settings/controls/setting-row-arrow'
import { SettingRow } from '@/components/settings/controls/setting-row-overlay'
import { SettingsSection } from '@/components/settings/settings-section'
import { Switch } from '@/components/ui/switch'

import { Rows, type DemoMeta } from '../demo'

export const meta: DemoMeta = {
  title: 'Settings section',
  components: ['switch'],
  custom: {
    file: 'src/renderer/components/settings/settings-section.tsx',
    exports: 'SettingsSection',
  },
}

export default function SettingsSectionDemo() {
  return (
    <Rows>
      <SettingsSection title="Appearance" className="max-w-xs">
        <SettingRow label="Dynamic background">
          <Switch defaultChecked aria-label="Dynamic background" />
        </SettingRow>
        <SettingRow label="Displays in bottom bar">
          <Switch aria-label="Displays in bottom bar" />
        </SettingRow>
        <SettingRow label="Open source licenses">
          <SettingRowArrow aria-label="Open source licenses" />
        </SettingRow>
      </SettingsSection>
    </Rows>
  )
}

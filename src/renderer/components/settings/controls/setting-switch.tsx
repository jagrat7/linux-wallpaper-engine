import { useAtomSet, useAtomValue } from '@effect/atom-react'
import type { AppSettings } from '@wallpaperx/contracts/app'
import { Switch } from '@/components/ui/switch'
import { dataOf, rpcMutation, rpcQuery } from '@/lib/rpc'
import { SettingRow } from './setting-row-overlay'

type SwitchSetting = {
  [K in keyof AppSettings]: AppSettings[K] extends boolean ? K : never
}[keyof AppSettings]

interface SettingSwitchProps {
  label: string
  setting: SwitchSetting
  /** The setting stores the opposite of what the row says, as `disableMouse` does for "Mouse interaction". */
  inverted?: boolean
  disabled?: boolean
}

const updateAtom = rpcMutation('settings.update', { invalidates: ['settings.get'] })

/** A row that turns one global setting on or off, saved at once. */
export function SettingSwitch({ label, setting, inverted = false, disabled }: SettingSwitchProps) {
  const settings = useAtomValue(rpcQuery('settings.get'), dataOf)
  const update = useAtomSet(updateAtom)
  if (!settings) return null

  return (
    <SettingRow label={label} disabled={disabled}>
      <Switch
        aria-label={label}
        checked={settings[setting] !== inverted}
        disabled={disabled}
        onCheckedChange={(checked) => update({ [setting]: checked !== inverted })}
        className="disabled:opacity-100"
      />
    </SettingRow>
  )
}

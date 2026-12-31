import { SettingRow } from '@/components/settings/controls/setting-row-overlay'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useTargetScreen } from '@/hooks/use-target-screen'

const ALL = '*'

/** The screen the wallpaper at `path` plays on, the next time it is applied. */
export function DisplaySetting({ path }: { path: string }) {
  const { displays, targetScreen, setTargetScreen } = useTargetScreen(path)
  if (!displays?.length) return null

  return (
    <SettingRow label="Display">
      <Select
        value={targetScreen ?? ALL}
        onValueChange={(value) => setTargetScreen(value === ALL ? undefined : value)}
      >
        <SelectTrigger aria-label="Display" className="w-32">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>All displays</SelectItem>
          {displays.length > 1 &&
            displays.map(({ name }) => (
              <SelectItem key={name} value={name}>
                {name}
              </SelectItem>
            ))}
        </SelectContent>
      </Select>
    </SettingRow>
  )
}

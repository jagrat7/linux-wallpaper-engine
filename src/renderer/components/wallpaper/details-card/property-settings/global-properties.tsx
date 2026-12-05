import { SettingRow } from '@/components/settings/controls/setting-row-overlay'
import { GlobalOverrideControl, engineFieldDefault } from './global-prop-variants'
import type { AppSettings } from '@wallpaperx/contracts/app'
import {
  ENGINE_OVERRIDE_FIELDS,
  type EngineOverrideField,
  type WallpaperOverrides,
} from '@wallpaperx/contracts/wallpaper'

interface GlobalOverridesProps {
  /** The fields to show; every one by default. An image shows its scaling only. */
  fields?: readonly EngineOverrideField[]
  overrides: WallpaperOverrides | undefined
  settings: AppSettings | undefined
  onUpdate: <K extends keyof WallpaperOverrides>(key: K, value: WallpaperOverrides[K]) => void
  onClear: (key: keyof WallpaperOverrides) => void
}

// Presentational rows for the per-wallpaper engine flag overrides; state
// lives in the parent (wallpaper-settings).
export function GlobalProperties({
  fields = ENGINE_OVERRIDE_FIELDS,
  overrides,
  settings,
  onUpdate,
  onClear,
}: GlobalOverridesProps) {
  return (
    <>
      {fields.map((field) => (
        <SettingRow
          key={field.key}
          label={field.label}
          changed={
            overrides?.[field.key] !== undefined &&
            overrides[field.key] !== engineFieldDefault(field, settings)
          }
          onClear={() => onClear(field.key)}
        >
          <GlobalOverrideControl
            field={field}
            overrides={overrides}
            settings={settings}
            onUpdate={onUpdate}
          />
        </SettingRow>
      ))}
    </>
  )
}

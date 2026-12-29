import type { WallpaperProperty } from '@wallpaperx/contracts/wallpaper'
import { SettingRow } from '@/components/settings/controls/setting-row-overlay'
import { plainPropertyText } from '@/lib/property-text'
import { cleanLabel, cn, propertyColorToHex } from '@/lib/utils'
import { PropertyControl } from './custom-prop-variants'
import { PropertyDivider } from './property-divider'
import { PropertyImage } from './property-image'
import { PropertyText } from './property-text'

const ALERT_CLASSES = {
  success: 'border-success/30 bg-success/10',
  info: 'border-primary/30 bg-primary/10',
  warning: 'border-warning/30 bg-warning/10',
  danger: 'border-destructive/30 bg-destructive/10',
}

/** One entry in a wallpaper's settings: a setting with its control, or part of the layout. */
export function PropertyEntry({
  property,
  value,
  onChange,
}: {
  property: WallpaperProperty
  value: string | undefined
  /** Sets it, or puts the wallpaper's own value back. */
  onChange: (name: string, value: string | undefined) => void
}) {
  const { name, type, text } = property
  if (type === 'divider') return <PropertyDivider {...property} />
  if (type === 'image') return <PropertyImage {...property} />
  if (type === 'text' || type === 'title') {
    const words = plainPropertyText(text)
    // Without its words, such as those of a Wallpaper Engine that is not installed, it says nothing
    if (!words || words.startsWith('ui_')) return null
    return type === 'title' ? (
      <h4 className="px-4 pt-4 pb-1 text-sm font-semibold">
        <PropertyText text={words} />
      </h4>
    ) : (
      <p
        className={cn(
          'mx-4 my-2 text-xs/relaxed break-words whitespace-pre-line',
          property.alert
            ? `rounded-md border px-3 py-2 ${ALERT_CLASSES[property.alert]}`
            : 'text-muted-foreground',
        )}
      >
        <PropertyText text={words} />
      </p>
    )
  }

  // Colors compare in hex form: the author default and the picker
  // can serialize the same color with different float precision.
  const isDefault = (v: string) =>
    type === 'color'
      ? propertyColorToHex(v) === propertyColorToHex(property.value)
      : v === property.value

  return (
    <SettingRow
      label={<PropertyText text={cleanLabel(text, name)} />}
      changed={value !== undefined && !isDefault(value)}
      onClear={() => onChange(name, undefined)}
      clearLabel="Reset to the wallpaper’s own"
    >
      <PropertyControl
        property={property}
        value={value ?? property.value}
        onChange={(next) => onChange(name, isDefault(next) ? undefined : next)}
      />
    </SettingRow>
  )
}

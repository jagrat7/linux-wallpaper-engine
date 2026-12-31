import { RotateCcw, Settings } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useAtom, useAtomSet, useAtomValue } from '@effect/atom-react'
import { dataOf, rpcMutation, rpcQuery } from '@/lib/rpc'
import { cn } from '@/lib/utils'
import { GlobalProperties } from './property-settings/global-properties'
import { engineFieldDefault } from './property-settings/global-prop-variants'
import { CustomProperties } from './property-settings/custom-properties'
import { type Wallpaper } from '../wallpaper-card'
import {
  ENGINE_OVERRIDE_FIELDS,
  KIND_CAPABILITIES,
  type WallpaperOverrides,
} from '@wallpaperx/contracts/wallpaper'
import { wallpaperKey } from '@wallpaperx/wallpaper-key'

// Optimistic updates: apply immediately, roll back if the call fails, and
// refetch on settle so the cache holds what was saved
const saveAtom = rpcMutation('wallpaper.saveOverrides', {
  optimistic: ({ id, overrides }) => [rpcQuery('wallpaper.getOverrides', { id }), () => overrides],
})
const resetAtom = rpcMutation('wallpaper.resetOverrides', {
  optimistic: ({ id }) => [rpcQuery('wallpaper.getOverrides', { id }), () => ({})],
})

interface WallpaperSettingsProps {
  wallpaper: Wallpaper
  /** The rows alone, where the panel around them is already about the settings. */
  bare?: boolean
}

// Owns the per-wallpaper override state (queries + mutations) and assembles
// the engine flag overrides and custom wallpaper properties sections.
export function WallpaperSettings({ wallpaper, bare = false }: WallpaperSettingsProps) {
  const id = wallpaperKey(wallpaper.provider, wallpaper.id)
  // Only the settings the renderer for this kind reads; an image has its scaling and nothing else
  const capabilities = KIND_CAPABILITIES[wallpaper.kind]
  const fields = ENGINE_OVERRIDE_FIELDS.filter((field) =>
    capabilities.overrides.includes(field.key),
  )

  const overrides = useAtomValue(rpcQuery('wallpaper.getOverrides', { id }), dataOf)

  // Global settings provide the fallback values unset fields display
  const settings = useAtomValue(rpcQuery('settings.get'), dataOf)

  const save = useAtomSet(saveAtom)
  const [resetting, reset] = useAtom(resetAtom)

  const updateOverride = <K extends keyof WallpaperOverrides>(
    key: K,
    value: WallpaperOverrides[K],
  ) => {
    // Storing a value equal to the effective default is the same as unsetting it
    const field = ENGINE_OVERRIDE_FIELDS.find((f) => f.key === key)
    if (field && value === engineFieldDefault(field, settings)) {
      clearOverride(key)
      return
    }
    save({ id, overrides: { ...overrides, [key]: value } })
  }

  const clearOverride = (key: keyof WallpaperOverrides) => {
    const updated = { ...overrides }
    delete updated[key]
    save({ id, overrides: updated })
  }

  const hasOverrides = overrides && Object.keys(overrides).length > 0

  return (
    <div className={cn(!bare && 'border-border mt-4 border-t pt-4')}>
      {!bare && (
        <div className="flex w-full items-center text-sm font-medium">
          <span className="text-muted-foreground flex items-center gap-2">
            <Settings className="size-4" />
            Settings
          </span>
        </div>
      )}

      <div className={cn('space-y-1', !bare && 'mt-3')}>
        {!bare && (
          <p className="text-muted-foreground px-1 pb-2 text-xs">
            Override global settings for this wallpaper. Unset values use global defaults.
          </p>
        )}

        <GlobalProperties
          fields={fields}
          overrides={overrides}
          settings={settings}
          onUpdate={updateOverride}
          onClear={clearOverride}
        />

        {/* Per-wallpaper custom properties (--set-property) */}
        {capabilities.properties && (
          <CustomProperties
            wallpaperPath={wallpaper.path ?? ''}
            values={overrides?.customProperties}
            onChange={(values) =>
              values
                ? updateOverride('customProperties', values)
                : clearOverride('customProperties')
            }
          />
        )}

        {hasOverrides && (
          <Button
            variant="ghost"
            size="sm"
            className="text-muted-foreground mt-2 w-full gap-2"
            onClick={() => reset({ id })}
            disabled={resetting.waiting}
          >
            <RotateCcw className="size-3.5" />
            Reset to Global Defaults
          </Button>
        )}
      </div>
    </div>
  )
}

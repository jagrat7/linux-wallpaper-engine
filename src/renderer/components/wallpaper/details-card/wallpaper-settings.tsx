import { RotateCcw, Settings } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useMutation, useQuery } from '@tanstack/react-query'
import { invalidate, queryClient, rpcKey, rpcMutation, rpcQuery } from '@/lib/rpc'
import { GlobalProperties } from './property-settings/global-properties'
import { engineFieldDefault } from './property-settings/global-prop-variants'
import { CustomProperties } from './property-settings/custom-properties'
import { type Wallpaper } from '../wallpaper-card'
import {
  ENGINE_OVERRIDE_FIELDS,
  KIND_CAPABILITIES,
  type WallpaperOverrides,
} from '@wallpaperx/contracts/wallpaper'
import { wallpaperKey } from '@wallpaperx/contracts/utils/wallpaper-key'

interface WallpaperSettingsProps {
  wallpaper: Wallpaper
}

// Owns the per-wallpaper override state (queries + mutations) and assembles
// the engine flag overrides and custom wallpaper properties sections.
export function WallpaperSettings({ wallpaper }: WallpaperSettingsProps) {
  const id = wallpaperKey(wallpaper.provider, wallpaper.id)
  const queryKey = { id }
  // Only the settings the renderer for this kind reads; an image has its scaling and nothing else
  const capabilities = KIND_CAPABILITIES[wallpaper.kind]
  const fields = ENGINE_OVERRIDE_FIELDS.filter((field) =>
    capabilities.overrides.includes(field.key),
  )

  const { data: overrides } = useQuery(rpcQuery('wallpaper.getOverrides', queryKey))

  // Global settings provide the fallback values unset fields display
  const { data: settings } = useQuery(rpcQuery('settings.get'))

  // Optimistic updates: apply immediately, roll back to the snapshot if the
  // mutation fails, and refetch on settle so the cache holds what was saved
  const saveMutation = useMutation({
    ...rpcMutation('wallpaper.saveOverrides'),
    onMutate: async ({ overrides: newOverrides }) => {
      await queryClient.cancelQueries({ queryKey: rpcKey('wallpaper.getOverrides', queryKey) })
      const previous = queryClient.getQueryData(
        rpcQuery('wallpaper.getOverrides', queryKey).queryKey,
      )
      queryClient.setQueryData(rpcQuery('wallpaper.getOverrides', queryKey).queryKey, newOverrides)
      return { previous }
    },
    onError: (_error, _variables, context) => {
      queryClient.setQueryData(
        rpcQuery('wallpaper.getOverrides', queryKey).queryKey,
        context?.previous,
      )
    },
    onSettled: () => invalidate('wallpaper.getOverrides', queryKey),
  })

  const resetMutation = useMutation({
    ...rpcMutation('wallpaper.resetOverrides'),
    onMutate: async () => {
      await queryClient.cancelQueries({ queryKey: rpcKey('wallpaper.getOverrides', queryKey) })
      const previous = queryClient.getQueryData(
        rpcQuery('wallpaper.getOverrides', queryKey).queryKey,
      )
      queryClient.setQueryData(rpcQuery('wallpaper.getOverrides', queryKey).queryKey, {})
      return { previous }
    },
    onError: (_error, _variables, context) => {
      queryClient.setQueryData(
        rpcQuery('wallpaper.getOverrides', queryKey).queryKey,
        context?.previous,
      )
    },
    onSettled: () => invalidate('wallpaper.getOverrides', queryKey),
  })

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
    saveMutation.mutate({ id, overrides: { ...overrides, [key]: value } })
  }

  const clearOverride = (key: keyof WallpaperOverrides) => {
    const updated = { ...overrides }
    delete updated[key]
    saveMutation.mutate({ id, overrides: updated })
  }

  const hasOverrides = overrides && Object.keys(overrides).length > 0

  return (
    <div className="border-border mt-4 border-t pt-4">
      <div className="flex w-full items-center text-sm font-medium">
        <span className="text-muted-foreground flex items-center gap-2">
          <Settings className="size-4" />
          Settings
        </span>
      </div>

      <div className="mt-3 space-y-1">
        <p className="text-muted-foreground px-1 pb-2 text-xs">
          Override global settings for this wallpaper. Unset values use global defaults.
        </p>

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
            onClick={() => resetMutation.mutate({ id })}
            disabled={resetMutation.isPending}
          >
            <RotateCcw className="size-3.5" />
            Reset to Global Defaults
          </Button>
        )}
      </div>
    </div>
  )
}

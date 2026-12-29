import { createFileRoute } from '@tanstack/react-router'
import { Check, Loader2 } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { SettingsSection } from '@/components/settings/settings-section'
import { ProvidersSection } from '@/components/settings/providers-section'
import { SettingRow } from '@/components/settings/controls/setting-row-overlay'
import { SettingSwitch } from '@/components/settings/controls/setting-switch'
import { SelectControl } from '@/components/settings/controls/select-control'
import { SliderControl } from '@/components/settings/controls/slider-control'
import { useAtom, useAtomSet, useAtomValue } from '@effect/atom-react'
import { dataOf, errorOf, isLoading, rpcMutation, rpcQuery } from '@/lib/rpc'
import { useTheme } from '@/components/theme-provider'
import { THEME_OPTIONS } from '@wallpaperx/contracts/theme'
import { SCALING_OPTIONS } from '@wallpaperx/contracts/display'
import {
  AUTO_HIDE_BARS_OPTIONS,
  WALLPAPER_TRANSITION_OPTIONS,
  type AppSettings,
} from '@wallpaperx/contracts/app'
import { PROVIDER_IDS } from '@wallpaperx/contracts/provider'
import { getFpsOptions } from '@/lib/utils'
import { CompatibilityScanRow } from '@/components/settings/compatibility-scan-row'
import { LicensesDialog } from '@/components/settings/licenses-dialog'
import { LoadingButton } from '@/components/loading-button'
import { updateCheckAtom } from '@/components/update-reminder-banner'
import { Button } from '@/components/ui/button'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import * as z from 'zod'

const windowGeometrySchema = z.object({
  windowGeometry: z
    .string()
    .trim()
    .refine(
      (value) => !value || /^[1-9]\d*x[1-9]\d*$/.test(value),
      'Use widthxheight, for example 800x600',
    ),
})
type WindowGeometryForm = z.infer<typeof windowGeometrySchema>

// The provider whose Configure dialog is open, so other pages can link straight to it
const settingsSearchSchema = z.object({
  configure: z.enum(PROVIDER_IDS).optional(),
})

export const Route = createFileRoute('/settings')({
  component: SettingsPage,
  validateSearch: settingsSearchSchema,
})

// Sections that start a column at each width, where the line above them would divide nothing
const STARTS_COLUMN_OF_TWO = 'md:max-lg:break-before-column md:max-lg:border-t-0 md:max-lg:pt-0'
const STARTS_COLUMN_OF_THREE = 'lg:break-before-column lg:border-t-0 lg:pt-0'

const updateAtom = rpcMutation('settings.update', { invalidates: ['settings.get'] })
const resetAtom = rpcMutation('settings.reset', { invalidates: ['settings.get'] })

function SettingsPage() {
  const settingsResult = useAtomValue(rpcQuery('settings.get'))
  const settings = dataOf(settingsResult)
  const error = errorOf(settingsResult)

  const [updating, update] = useAtom(updateAtom)
  const saveSettings = useAtomSet(updateAtom, { mode: 'promise' })
  const [resetting, reset] = useAtom(resetAtom)

  const { mode, setMode } = useTheme()

  const windowGeometryForm = useForm<WindowGeometryForm>({
    resolver: zodResolver(windowGeometrySchema),
    values: {
      windowGeometry: settings?.windowGeometry ?? '',
    },
  })

  // Get max refresh rate from displays
  const maxRefreshData = useAtomValue(rpcQuery('display.maxRefreshRate'), dataOf)

  // Only main can read the app version, so it comes with the update check the banner already ran
  const appUpdate = useAtomValue(updateCheckAtom, dataOf)

  // Update a single setting immediately
  const updateSetting = <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => {
    update({ [key]: value })
  }

  const submitWindowGeometry = windowGeometryForm.handleSubmit(({ windowGeometry }) => {
    saveSettings({ windowGeometry: windowGeometry || null }).catch((mutationError: unknown) => {
      windowGeometryForm.setError('windowGeometry', {
        message: mutationError instanceof Error ? mutationError.message : String(mutationError),
      })
    })
  })

  if (isLoading(settingsResult)) {
    return (
      <div className="text-muted-foreground flex flex-col items-center justify-center py-20">
        <Loader2 className="mb-4 size-8 animate-spin" />
        <p>Loading settings...</p>
      </div>
    )
  }

  if (error || !settings) {
    return (
      <div className="p-6">
        <div className="text-destructive">
          Failed to load settings
          {error && <p className="mt-2 text-sm">{error.message}</p>}
        </div>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-7xl p-6">
      <h1 className="sr-only">Settings</h1>

      <div className="gap-x-14 [column-rule:1px_solid_var(--border)] md:columns-2 lg:columns-3 [&>*]:mb-4 [&>*]:break-inside-avoid">
        <ProvidersSection />

        <SettingsSection title="Compatibility">
          <CompatibilityScanRow />
          <SettingSwitch label="Debug mode" setting="debugMode" />
          <SettingSwitch label="Window mode" setting="windowMode" />
          {settings.windowMode && (
            <SettingRow label="Window size">
              <form className="flex flex-col items-end gap-1" onSubmit={submitWindowGeometry}>
                <div className="flex items-center gap-2">
                  <Input
                    {...windowGeometryForm.register('windowGeometry')}
                    placeholder="1920x1080"
                    aria-label="Window size"
                    aria-invalid={!!windowGeometryForm.formState.errors.windowGeometry}
                    className="h-8 w-28"
                  />
                  <Button
                    variant="outline"
                    size="icon"
                    type="submit"
                    disabled={updating.waiting}
                    title="Save window size"
                    className="size-8 bg-transparent"
                  >
                    <Check className="size-4" />
                  </Button>
                </div>
                {windowGeometryForm.formState.errors.windowGeometry?.message && (
                  <p className="text-destructive max-w-56 text-right text-xs">
                    {windowGeometryForm.formState.errors.windowGeometry.message}
                  </p>
                )}
              </form>
            </SettingRow>
          )}
        </SettingsSection>

        <SettingsSection title="About">
          <SettingRow label="Version">
            {appUpdate ? (
              <span className="text-muted-foreground text-sm tabular-nums">
                v{appUpdate.currentVersion}
                {appUpdate.hasUpdate && appUpdate.latestVersion && (
                  <span className="text-foreground"> · v{appUpdate.latestVersion} available</span>
                )}
              </span>
            ) : (
              <Loader2 className="text-muted-foreground size-4 animate-spin" />
            )}
          </SettingRow>
          <SettingRow label="Open source licenses">
            <LicensesDialog />
          </SettingRow>
        </SettingsSection>

        <SettingsSection title="General" className={STARTS_COLUMN_OF_THREE}>
          <SettingSwitch label="Pause on fullscreen apps" setting="pauseOnFullscreen" />
          <SettingSwitch label="Launch on startup" setting="launchOnLogin" />
          <SettingSwitch label="System tray" setting="enableSystemTray" />
          {settings.enableSystemTray && (
            <div className="pl-6">
              <SettingSwitch
                label="Start in tray"
                setting="minimizeOnStartup"
                disabled={!settings.launchOnLogin}
              />
              <SettingSwitch label="Close to tray" setting="minimizeOnClose" />
            </div>
          )}
        </SettingsSection>

        <SettingsSection title="Audio" className={STARTS_COLUMN_OF_TWO}>
          <SettingRow label="Volume">
            <SliderControl
              min={0}
              max={100}
              value={settings.volume}
              onChange={(value) => updateSetting('volume', value)}
              suffix="%"
              className="w-32"
            />
          </SettingRow>
          <SettingSwitch label="Mute" setting="silent" />
          <SettingSwitch label="Mute when another app plays sound" setting="noAutomute" inverted />
          <SettingSwitch label="React to music" setting="audioProcessing" />
        </SettingsSection>

        <SettingsSection title="Display" className={STARTS_COLUMN_OF_THREE}>
          <SettingRow label="Maximum FPS">
            <SelectControl
              options={getFpsOptions(maxRefreshData?.maxRefreshRate ?? 60, settings.fps).map(
                (fps) => ({
                  label: `${fps} FPS`,
                  value: String(fps),
                }),
              )}
              value={String(settings.fps)}
              onChange={(value) => updateSetting('fps', Number(value))}
              size="sm"
              triggerClassName="w-32"
            />
          </SettingRow>
          <SettingRow label="Scaling">
            <SelectControl
              options={SCALING_OPTIONS}
              value={settings.defaultScaling}
              onChange={(value) => updateSetting('defaultScaling', value)}
              size="sm"
              triggerClassName="w-32"
            />
          </SettingRow>
          <SettingRow label="Transition">
            <SelectControl
              options={WALLPAPER_TRANSITION_OPTIONS}
              value={settings.wallpaperTransition}
              onChange={(value) => updateSetting('wallpaperTransition', value)}
              size="sm"
              triggerClassName="w-32"
            />
          </SettingRow>
          <SettingSwitch label="Mouse interaction" setting="disableMouse" inverted />
          <SettingSwitch label="Parallax" setting="disableParallax" inverted />
          <SettingSwitch label="Particles" setting="disableParticles" inverted />
        </SettingsSection>

        <SettingsSection title="Appearance">
          <SettingRow label="Theme">
            <SelectControl
              options={THEME_OPTIONS}
              value={mode}
              onChange={(newTheme) => {
                setMode(newTheme) // Apply theme immediately
                updateSetting('theme', newTheme)
              }}
              size="sm"
              triggerClassName="w-32"
            />
          </SettingRow>
          <SettingRow label={<span id="auto-hide-bars">Auto-hide bars</span>}>
            <SelectControl
              options={AUTO_HIDE_BARS_OPTIONS}
              value={settings.autoHideBars}
              onChange={(bars) => updateSetting('autoHideBars', bars)}
              size="sm"
              triggerClassName="w-32"
              labelledBy="auto-hide-bars"
            />
          </SettingRow>
          <SettingSwitch label="Displays in bottom bar" setting="showStatusBar" />
          <SettingSwitch label="Compatibility dot" setting="showCompatibilityDot" />
          <SettingSwitch label="Dynamic background" setting="dynamicBackground" />
        </SettingsSection>

        <div className="flex justify-end">
          <LoadingButton
            variant="ghost"
            size="sm"
            onClick={() => reset()}
            isLoading={resetting.waiting}
            loadingText="Resetting..."
            className="text-muted-foreground -mr-3"
          >
            Reset to defaults
          </LoadingButton>
        </div>
      </div>
    </div>
  )
}

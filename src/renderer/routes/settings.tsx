import { createFileRoute } from '@tanstack/react-router'
import {
  Settings,
  Volume2,
  Monitor,
  Palette,
  RotateCcw,
  Loader2,
  ScanSearch,
  ChevronDown,
  Check,
  Grid3x3,
  Grid2x2,
  Square,
  Info,
} from 'lucide-react'
import { Switch } from '@/components/ui/switch'
import { Input } from '@/components/ui/input'
import { SettingsSection } from '@/components/settings/settings-section'
import { ProvidersSection } from '@/components/settings/providers-section'
import { SettingRow } from '@/components/settings/controls/setting-row-overlay'
import { SelectControl } from '@/components/settings/controls/select-control'
import { SliderControl } from '@/components/settings/controls/slider-control'
import { useAtom, useAtomSet, useAtomValue } from '@effect/atom-react'
import { dataOf, errorOf, isLoading, rpcMutation, rpcQuery } from '@/lib/rpc'
import { useTheme } from '@/components/theme-provider'
import { THEME_OPTIONS } from '@wallpaperx/contracts/theme'
import { SCALING_OPTIONS } from '@wallpaperx/contracts/display'
import { WALLPAPER_GRID_DENSITY_OPTIONS } from '@wallpaperx/contracts/grid'
import type { WallpaperGridDensity } from '@wallpaperx/contracts/grid'
import { AUTO_HIDE_BARS_OPTIONS, type AppSettings } from '@wallpaperx/contracts/app'
import { PROVIDER_IDS } from '@wallpaperx/contracts/provider'
import { getFpsOptions, cn } from '@/lib/utils'
import { CompatibilityScanRow } from '@/components/settings/compatibility-scan-row'
import { LicensesDialog } from '@/components/settings/licenses-dialog'
import { LoadingButton } from '@/components/loading-button'
import { PageHeader } from '@/components/page-header'
import { updateCheckAtom } from '@/components/update-reminder-banner'
import { useState } from 'react'
import { Collapsible, CollapsibleContent } from '@/components/ui/collapsible'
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

const DENSITY_ICONS: Record<WallpaperGridDensity, typeof Grid3x3> = {
  compact: Grid3x3,
  medium: Grid2x2,
  large: Square,
}

// The provider whose Configure dialog is open, so other pages can link straight to it
const settingsSearchSchema = z.object({
  configure: z.enum(PROVIDER_IDS).optional(),
})

export const Route = createFileRoute('/settings')({
  component: SettingsPage,
  validateSearch: settingsSearchSchema,
})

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

  const [startupTrayOpen, setStartupTrayOpen] = useState(false)
  const [windowGeometryOpen, setWindowGeometryOpen] = useState(false)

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
    <div className="p-6">
      <PageHeader
        title="Settings"
        action={
          <LoadingButton
            variant="ghost"
            size="sm"
            onClick={() => reset()}
            isLoading={resetting.waiting}
            loadingText="Resetting..."
            className="ring-foreground/20 hover:ring-foreground/40 ring-1"
          >
            <RotateCcw className="mr-2 size-4" />
            Reset to Defaults
          </LoadingButton>
        }
      />

      <div className="columns-1 gap-6 2xl:columns-2 [&>*]:mb-6 [&>*]:break-inside-avoid">
        {/* General Section */}
        <ProvidersSection />

        <SettingsSection icon={Settings} title="General" description="App behavior and startup">
          <SettingRow label="Pause on fullscreen apps">
            <Switch
              checked={settings.pauseOnFullscreen}
              onCheckedChange={(checked) => updateSetting('pauseOnFullscreen', checked)}
            />
          </SettingRow>
          <SettingRow label="Launch on startup">
            <Switch
              checked={settings.launchOnLogin}
              onCheckedChange={(checked) => updateSetting('launchOnLogin', checked)}
            />
          </SettingRow>
          <SettingRow
            label={
              <span className="inline-flex items-center gap-1">
                Enable system tray{' '}
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => setStartupTrayOpen((o) => !o)}
                  className="text-muted-foreground hover:text-foreground size-6"
                  title="Advanced tray options"
                >
                  <ChevronDown
                    className={`size-3.5 transition-transform ${startupTrayOpen ? 'rotate-180' : ''}`}
                  />
                </Button>
              </span>
            }
            className={!startupTrayOpen ? 'border-b-0' : ''}
          >
            <Switch
              checked={settings.enableSystemTray}
              onCheckedChange={(checked) => updateSetting('enableSystemTray', checked)}
            />
          </SettingRow>
          {startupTrayOpen && (
            <Collapsible open={startupTrayOpen} onOpenChange={setStartupTrayOpen}>
              <CollapsibleContent>
                <div className="divide-border bg-muted/30 divide-y">
                  <SettingRow
                    label="Minimize on startup"
                    disabled={!settings.launchOnLogin || !settings.enableSystemTray}
                  >
                    <Switch
                      checked={settings.minimizeOnStartup}
                      onCheckedChange={(checked) => updateSetting('minimizeOnStartup', checked)}
                    />
                  </SettingRow>
                  <SettingRow
                    label="Minimize on close"
                    disabled={!settings.enableSystemTray}
                    className="border-b-0"
                  >
                    <Switch
                      checked={settings.minimizeOnClose}
                      onCheckedChange={(checked) => updateSetting('minimizeOnClose', checked)}
                    />
                  </SettingRow>
                </div>
              </CollapsibleContent>
            </Collapsible>
          )}
        </SettingsSection>

        {/* Compatibility Scan Section */}
        <SettingsSection
          icon={ScanSearch}
          title="Compatibility"
          description="Test wallpapers for Linux compatibility"
        >
          <CompatibilityScanRow />
          <SettingRow label="Debug mode">
            <Switch
              checked={settings.debugMode}
              onCheckedChange={(v) => updateSetting('debugMode', v)}
            />
          </SettingRow>

          <SettingRow
            label={
              <span className="inline-flex items-center gap-1">
                Run in window mode
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => setWindowGeometryOpen((o) => !o)}
                  className="text-muted-foreground hover:text-foreground size-6"
                  title="Window geometry"
                >
                  <ChevronDown
                    className={`size-3.5 transition-transform ${windowGeometryOpen ? 'rotate-180' : ''}`}
                  />
                </Button>
              </span>
            }
            className={!windowGeometryOpen ? 'border-b-0' : ''}
          >
            <Switch
              checked={settings.windowMode}
              onCheckedChange={(v) => updateSetting('windowMode', v)}
            />
          </SettingRow>

          {windowGeometryOpen && (
            <Collapsible open={windowGeometryOpen} onOpenChange={setWindowGeometryOpen}>
              <CollapsibleContent>
                <div className="bg-muted/30">
                  <SettingRow
                    label={
                      <span>
                        Window size{' '}
                        <span className="text-muted-foreground">
                          - optional backend window size
                        </span>
                      </span>
                    }
                    disabled={!settings.windowMode}
                    className="border-b-0"
                  >
                    <form className="flex flex-col items-end gap-1" onSubmit={submitWindowGeometry}>
                      <div className="flex items-center gap-2">
                        <Input
                          {...windowGeometryForm.register('windowGeometry')}
                          placeholder="1920x1080"
                          disabled={!settings.windowMode}
                          aria-invalid={!!windowGeometryForm.formState.errors.windowGeometry}
                          className="w-28"
                        />
                        <Button
                          variant="outline"
                          size="icon"
                          type="submit"
                          disabled={!settings.windowMode || updating.waiting}
                          title="Save window size"
                          className="bg-transparent"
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
                </div>
              </CollapsibleContent>
            </Collapsible>
          )}
        </SettingsSection>

        {/* Audio Section */}
        <SettingsSection icon={Volume2} title="Audio" description="Volume and audio processing">
          <SettingRow label="Volume">
            <SliderControl
              min={0}
              max={100}
              value={settings.volume}
              onChange={(value) => updateSetting('volume', value)}
              suffix="%"
            />
          </SettingRow>
          <SettingRow label="Mute audio">
            <Switch
              checked={settings.silent}
              onCheckedChange={(checked) => updateSetting('silent', checked)}
            />
          </SettingRow>
          <SettingRow label="Don't mute when other apps play audio">
            <Switch
              checked={settings.noAutomute}
              onCheckedChange={(checked) => updateSetting('noAutomute', checked)}
            />
          </SettingRow>
          <SettingRow label="Audio reactive effects" className="border-b-0">
            <Switch
              checked={settings.audioProcessing}
              onCheckedChange={(checked) => updateSetting('audioProcessing', checked)}
            />
          </SettingRow>
        </SettingsSection>

        {/* Display Section */}
        <SettingsSection icon={Monitor} title="Display" description="Default display behavior">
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
              triggerClassName="w-28"
            />
          </SettingRow>
          <SettingRow label="Default scaling">
            <SelectControl
              options={SCALING_OPTIONS}
              value={settings.defaultScaling}
              onChange={(value) => updateSetting('defaultScaling', value)}
              triggerClassName="w-28"
            />
          </SettingRow>
          <SettingRow label="Disable mouse interaction">
            <Switch
              checked={settings.disableMouse}
              onCheckedChange={(checked) => updateSetting('disableMouse', checked)}
            />
          </SettingRow>
          <SettingRow label="Disable parallax effect">
            <Switch
              checked={settings.disableParallax}
              onCheckedChange={(checked) => updateSetting('disableParallax', checked)}
            />
          </SettingRow>
          <SettingRow label="Disable particle effects" className="border-b-0">
            <Switch
              checked={settings.disableParticles}
              onCheckedChange={(checked) => updateSetting('disableParticles', checked)}
            />
          </SettingRow>
        </SettingsSection>

        {/* Appearance Section */}
        <SettingsSection
          icon={Palette}
          title="Appearance"
          description="Theme and visual preferences"
        >
          <SettingRow label="Theme">
            <SelectControl
              options={THEME_OPTIONS}
              value={mode}
              onChange={(newTheme) => {
                setMode(newTheme) // Apply theme immediately
                updateSetting('theme', newTheme)
              }}
              triggerClassName="w-28"
            />
          </SettingRow>
          <SettingRow label="Show compatibility dot">
            <Switch
              checked={settings.showCompatibilityDot}
              onCheckedChange={(checked) => updateSetting('showCompatibilityDot', checked)}
            />
          </SettingRow>
          <SettingRow label="Grid size">
            <div
              role="radiogroup"
              aria-label="Grid size"
              className="inline-flex items-center gap-0.5"
            >
              {WALLPAPER_GRID_DENSITY_OPTIONS.map(({ label, value }) => {
                const Icon = DENSITY_ICONS[value]
                const selected = settings.wallpaperGridDensity === value
                return (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    title={label}
                    onClick={() => updateSetting('wallpaperGridDensity', value)}
                    className={cn(
                      'text-muted-foreground hover:text-foreground focus-visible:ring-ring inline-flex size-8 items-center justify-center rounded-md transition-colors focus-visible:ring-1 focus-visible:outline-none',
                      selected && 'bg-accent text-accent-foreground',
                    )}
                  >
                    <Icon className="size-4" />
                  </button>
                )
              })}
            </div>
          </SettingRow>
          <SettingRow label="Show displays in bottom bar">
            <Switch
              checked={settings.showStatusBar}
              onCheckedChange={(checked) => updateSetting('showStatusBar', checked)}
            />
          </SettingRow>
          <SettingRow label={<span id="auto-hide-bars">Auto-hide bars</span>}>
            <SelectControl
              options={AUTO_HIDE_BARS_OPTIONS}
              value={settings.autoHideBars}
              onChange={(bars) => updateSetting('autoHideBars', bars)}
              triggerClassName="w-28"
              labelledBy="auto-hide-bars"
            />
          </SettingRow>
          <SettingRow label="Dynamic background" className="border-b-0">
            <Switch
              checked={settings.dynamicBackground}
              onCheckedChange={(checked) => updateSetting('dynamicBackground', checked)}
            />
          </SettingRow>
        </SettingsSection>

        {/* About Section */}
        <SettingsSection icon={Info} title="About" description="Version and licenses">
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
          <SettingRow label="Open source licenses" className="border-b-0">
            <LicensesDialog />
          </SettingRow>
        </SettingsSection>
      </div>
    </div>
  )
}

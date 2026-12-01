import { useMutation, useQuery } from '@tanstack/react-query'
import { Image } from 'lucide-react'
import { IMAGE_RENDERER_IDS } from '@wallpaperx/contracts/provider'
import { SettingRow } from '@/components/settings/controls/setting-row-overlay'
import { SettingsSection } from '@/components/settings/settings-section'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { invalidate, rpcMutation, rpcQuery } from '@/lib/rpc'
import { ImageRendererOption } from './image-renderer-option'

const AUTOMATIC = 'auto'

/**
 * Which renderer draws still images: Automatic (the first that works), swaybg or
 * awww, each with whether it works here and Install when it is missing. Changing
 * it restarts only the screens showing images. See docs/adr/0013-pick-the-image-renderer.md.
 */
export function ImageRendererSection() {
  const { data } = useQuery(rpcQuery('wallpaper.getWallpapers'))
  const choose = useMutation({
    ...rpcMutation('settings.update'),
    onSettled: () => {
      void invalidate('settings.get')
      void invalidate('wallpaper.getWallpapers')
    },
  })
  // Any image provider installs an image renderer's backend; local is always there
  const install = useMutation({
    ...rpcMutation('provider.mutate'),
    onSettled: () => void invalidate('wallpaper.getWallpapers'),
  })
  const image = data?.renderers.find((renderers) => renderers.kind === 'image')
  if (!image) return null

  return (
    <SettingsSection
      id="image-renderer"
      icon={Image}
      title="Image renderer"
      description="What draws still images"
    >
      <RadioGroup
        aria-label="Image renderer"
        value={image.chosen ?? AUTOMATIC}
        onValueChange={(value) =>
          choose.mutate({
            imageRenderer: IMAGE_RENDERER_IDS.find((id) => id === value) ?? null,
          })
        }
        disabled={choose.isPending}
        className="divide-border gap-0 divide-y"
      >
        <SettingRow
          label={
            <span className="flex items-center gap-2">
              <RadioGroupItem value={AUTOMATIC} id="image-renderer-auto" />
              <Label htmlFor="image-renderer-auto" className="font-normal">
                Automatic
              </Label>
            </span>
          }
        >
          {null}
        </SettingRow>
        {image.options.map((option) => (
          <ImageRendererOption
            key={option.id}
            option={option}
            active={option.id === image.active}
            fallback={option.id === image.chosen ? image.fallback : undefined}
            pending={install.isPending}
            onAction={(kind) =>
              install.mutate({ provider: 'local', action: { kind, renderer: option.id } })
            }
          />
        ))}
      </RadioGroup>
    </SettingsSection>
  )
}

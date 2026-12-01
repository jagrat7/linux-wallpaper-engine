import { useQuery } from '@tanstack/react-query'
import {
  IMAGE_RENDERER_IDS,
  type ImageRendererId,
  type RendererOption,
} from '@wallpaperx/contracts/provider'
import { SelectControl } from '@/components/settings/controls/select-control'
import { SettingRow } from '@/components/settings/controls/setting-row-overlay'
import { rpcQuery } from '@/lib/rpc'

const AUTOMATIC = 'auto'
type Choice = ImageRendererId | typeof AUTOMATIC

interface ImageRendererRowProps {
  /** The `imageRenderer` setting. */
  value: ImageRendererId | null
  onChange: (value: ImageRendererId | null) => void
}

// Why an option cannot draw, as a short suffix on its name
const whyNot = (option: RendererOption): string | null => {
  if (option.works) return null
  if (option.blocked) return 'cannot run here'
  if (option.broken) return 'does not start'
  return 'not installed'
}

// Its name, and why it cannot draw when it cannot
const optionLabel = (option: RendererOption): string => {
  const reason = whyNot(option)
  return reason ? `${option.backend.label} (${reason})` : option.backend.label
}

/**
 * Which renderer draws still images, swaybg or awww, each marked when it cannot
 * work here, and which one draws now. A stopgap until the Providers screen's
 * picker (#186), which also offers Install. See docs/adr/0013-pick-the-image-renderer.md.
 */
export function ImageRendererRow({ value, onChange }: ImageRendererRowProps) {
  const { data } = useQuery(rpcQuery('wallpaper.getWallpapers'))
  const image = data?.renderers?.find((renderers) => renderers.kind === 'image')
  const options: { label: string; value: Choice }[] = [
    { label: 'Automatic', value: AUTOMATIC },
    ...(image?.options ?? []).flatMap((option) => {
      const id = IMAGE_RENDERER_IDS.find((candidate) => candidate === option.id)
      return id ? [{ label: optionLabel(option), value: id }] : []
    }),
  ]
  const notes = [
    image && `Drawing with ${image.active}.`,
    image?.fallback,
    image?.options.find((option) => option.id === image.active)?.warning,
  ].filter(Boolean)

  return (
    <div className="flex flex-col">
      <SettingRow label="Image renderer">
        <SelectControl<Choice>
          options={options}
          value={value ?? AUTOMATIC}
          onChange={(next) => onChange(next === AUTOMATIC ? null : next)}
          triggerClassName="w-48"
        />
      </SettingRow>
      {notes.length > 0 && (
        <p className="text-muted-foreground px-4 pb-3 text-xs" aria-label="Image renderer status">
          {notes.join(' ')}
        </p>
      )}
    </div>
  )
}

import { use, useRef, useState } from 'react'
import { Brush, Image, WandSparkles } from 'lucide-react'
import {
  MAKER_IMAGE_TYPES,
  MAKER_MASK_DIR,
  type MakerPaint,
  type MakerValue,
} from '@wallpaperx/contracts/maker'
import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/ui/icon-button'
import { TextureContext } from '@/hooks/use-mask-painting'
import { isElectronRenderer } from '@/lib/platform'
import { cn } from '@/lib/utils'
import { PANEL_FIELD } from './number-field'

const PAINT_LABELS: Record<MakerPaint, string> = {
  mask: 'mask',
  depth: 'depth map',
  flow: 'flow map',
  color: 'colors',
}

/**
 * Picture picker for an effect's texture slot: imports a PNG or JPEG into the project. Most can
 * be painted over a picture in the preview instead, starting from the one picked, if any.
 */
export function TextureControl({
  value,
  onChange,
  labelledBy,
  paint,
  normal,
}: {
  value: string
  onChange: (value: MakerValue) => void
  labelledBy: string
  /** The slot's key and what the brush paints in it, when it can be painted. */
  paint?: { key: string; kind: MakerPaint }
  /** The slot takes a normal map. */
  normal?: boolean
}) {
  const { importTexture, canPaint, makeDepthMap, painting, toggle } = use(TextureContext)
  const input = useRef<HTMLInputElement>(null)
  const [importing, setImporting] = useState(false)

  const [failure, setFailure] = useState<string | null>(null)

  const take = async (texture: Promise<string | null>) => {
    setImporting(true)
    setFailure(null)
    try {
      const imported = await texture
      if (imported) onChange(imported)
    } catch (error) {
      setFailure(error instanceof Error ? error.message : 'The depth map could not be made')
    } finally {
      setImporting(false)
    }
  }

  const name = value.startsWith(`${MAKER_MASK_DIR}/`) ? 'Painted' : value

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="xs"
        disabled={importing}
        aria-labelledby={labelledBy}
        onClick={() => input.current?.click()}
        title={failure ?? (name || (normal ? 'Choose a normal map' : 'Choose a picture'))}
        className={cn(PANEL_FIELD, 'h-7 min-w-0 flex-1 justify-start gap-1.5 px-2 font-normal')}
      >
        <Image className="text-muted-foreground size-3.5 shrink-0" aria-hidden />
        <span className={cn('min-w-0 truncate', !value && 'text-muted-foreground')}>
          {importing
            ? 'Working…'
            : (failure ?? name) || (normal ? 'Choose normal map' : 'Choose picture')}
        </span>
      </Button>
      {canPaint && paint?.kind === 'depth' && isElectronRenderer() && (
        <IconButton
          icon={WandSparkles}
          size="sm"
          disabled={importing}
          aria-label="Make a depth map from the picture"
          title="Make from the picture"
          onClick={() => void take(makeDepthMap())}
        />
      )}
      {canPaint && paint && (
        <IconButton
          icon={Brush}
          size="sm"
          pressed={painting?.key === paint.key}
          aria-label={`Paint ${PAINT_LABELS[paint.kind]}`}
          title={painting?.key === paint.key ? 'Stop painting' : 'Paint on the preview'}
          onClick={() => toggle(paint.key, paint.kind)}
        />
      )}
      <input
        ref={input}
        type="file"
        accept={MAKER_IMAGE_TYPES.join(',')}
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0]
          if (file) void take(importTexture(file, normal ? 'normal' : undefined))
          event.target.value = ''
        }}
      />
    </>
  )
}

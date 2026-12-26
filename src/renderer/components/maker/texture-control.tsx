import { use, useRef, useState } from 'react'
import { Brush, Image } from 'lucide-react'
import { MAKER_IMAGE_TYPES, MAKER_MASK_DIR, type MakerValue } from '@wallpaperx/contracts/maker'
import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/ui/icon-button'
import { TextureContext } from '@/hooks/use-mask-painting'
import { cn } from '@/lib/utils'
import { PANEL_FIELD } from './number-field'

/**
 * Picture picker for an effect's texture slot: imports a PNG or JPEG into the project. A mask can
 * be painted over the preview instead, starting from the picture picked, if any.
 */
export function TextureControl({
  value,
  onChange,
  labelledBy,
  mask,
}: {
  value: string
  onChange: (value: MakerValue) => void
  labelledBy: string
  /** The slot's key, when it takes a mask. */
  mask?: string
}) {
  const { importTexture, painting, toggle } = use(TextureContext)
  const input = useRef<HTMLInputElement>(null)
  const [importing, setImporting] = useState(false)

  const choose = async (file: File) => {
    setImporting(true)
    try {
      const texture = await importTexture(file)
      if (texture) onChange(texture)
    } finally {
      setImporting(false)
    }
  }

  const name = value.startsWith(`${MAKER_MASK_DIR}/`) ? 'Painted mask' : value

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="xs"
        disabled={importing}
        aria-labelledby={labelledBy}
        onClick={() => input.current?.click()}
        title={name || 'Choose a picture'}
        className={cn(PANEL_FIELD, 'h-7 min-w-0 flex-1 justify-start gap-1.5 px-2 font-normal')}
      >
        <Image className="text-muted-foreground size-3.5 shrink-0" aria-hidden />
        <span className={cn('min-w-0 truncate', !value && 'text-muted-foreground')}>
          {importing ? 'Adding…' : name || 'Choose picture'}
        </span>
      </Button>
      {mask && (
        <IconButton
          icon={Brush}
          size="sm"
          pressed={painting === mask}
          aria-label="Paint mask"
          title={painting === mask ? 'Stop painting' : 'Paint on the preview'}
          onClick={() => toggle(mask)}
        />
      )}
      <input
        ref={input}
        type="file"
        accept={MAKER_IMAGE_TYPES.join(',')}
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0]
          if (file) void choose(file)
          event.target.value = ''
        }}
      />
    </>
  )
}

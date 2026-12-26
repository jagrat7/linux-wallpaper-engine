import { createContext, use, useRef, useState } from 'react'
import { Image } from 'lucide-react'
import { MAKER_IMAGE_TYPES, type MakerValue } from '@wallpaperx/contracts/maker'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { PANEL_FIELD } from './number-field'

/** Imports a picture into the project as a texture, returning its stem, or null when it fails. */
export const ImportTextureContext = createContext<(file: File) => Promise<string | null>>(
  async () => null,
)

/** Picture picker for an effect's texture slot: imports a PNG or JPEG into the project. */
export function TextureControl({
  value,
  onChange,
  labelledBy,
}: {
  value: string
  onChange: (value: MakerValue) => void
  labelledBy: string
}) {
  const importTexture = use(ImportTextureContext)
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

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="xs"
        disabled={importing}
        aria-labelledby={labelledBy}
        onClick={() => input.current?.click()}
        title={value || 'Choose a picture'}
        className={cn(PANEL_FIELD, 'h-7 w-full justify-start gap-1.5 px-2 font-normal')}
      >
        <Image className="text-muted-foreground size-3.5 shrink-0" aria-hidden />
        <span className={cn('min-w-0 truncate', !value && 'text-muted-foreground')}>
          {importing ? 'Adding…' : value || 'Choose picture'}
        </span>
      </Button>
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

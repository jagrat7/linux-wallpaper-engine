import { use, useRef } from 'react'
import { Image as ImageIcon } from 'lucide-react'
import { MAKER_CATALOG } from '@wallpaperx/contracts/maker-catalog.gen'
import { MAKER_IMAGE_TYPES } from '@wallpaperx/contracts/maker'
import { SelectControl } from '@/components/settings/controls/select-control'
import { IconButton } from '@/components/ui/icon-button'
import { TextureContext } from '@/hooks/use-mask-painting'
import { cn } from '@/lib/utils'
import { PANEL_FIELD } from './number-field'

const SELECT = cn(PANEL_FIELD, 'h-7 w-full max-w-none text-xs')
const textureName = (texture: string) => texture.replace(/^particle\//, '').replaceAll('_', ' ')
const SHIPPED_TEXTURES = MAKER_CATALOG.particleTextures.map((value) => ({
  value,
  label: textureName(value),
}))
const NO_TEXTURE = { value: 'none', label: 'None' }

/** Picks one of Wallpaper Engine's particle pictures, or imports one's own. */
export function ParticleTexturePicker({
  value,
  onChange,
  labelledBy,
  optional,
}: {
  value: string | undefined
  onChange: (texture: string | undefined) => void
  labelledBy: string
  optional?: boolean
}) {
  const { importTexture } = use(TextureContext)
  const input = useRef<HTMLInputElement>(null)
  const known = SHIPPED_TEXTURES.some((option) => option.value === value)
  return (
    <div className="flex min-w-0 flex-1 items-center gap-1">
      <SelectControl
        options={[
          ...(optional ? [NO_TEXTURE] : []),
          ...(value && !known ? [{ value, label: textureName(value) }] : []),
          ...SHIPPED_TEXTURES,
        ]}
        value={value ?? NO_TEXTURE.value}
        labelledBy={labelledBy}
        onChange={(next) => onChange(next === NO_TEXTURE.value ? undefined : next)}
        triggerClassName={SELECT}
      />
      <IconButton
        icon={ImageIcon}
        size="sm"
        aria-label="Use your own picture"
        title="Use your own picture"
        onClick={() => input.current?.click()}
      />
      <input
        ref={input}
        type="file"
        accept={MAKER_IMAGE_TYPES.join(',')}
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) void importTexture(file).then((texture) => texture && onChange(texture))
        }}
      />
    </div>
  )
}

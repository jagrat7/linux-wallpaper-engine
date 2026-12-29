import { useState } from 'react'
import type { MakerDocument } from '@wallpaperx/contracts/maker'
import { WALLPAPER_LANGUAGES, type WallpaperLanguage } from '@wallpaperx/contracts/wallpaper'
import { SelectControl } from '@/components/settings/controls/select-control'
import { PropertyList } from '@/components/wallpaper/details-card/property-settings/property-list'
import { previewProperties, translatedLanguages } from '@/lib/maker-user-settings'

/** The settings as the library shows them, to try out. What is set here is not kept. */
export function SettingsPreview({ document, folder }: { document: MakerDocument; folder: string }) {
  const [values, setValues] = useState<Record<string, string>>({})
  const [language, setLanguage] = useState<WallpaperLanguage>('en-us')
  const translated = translatedLanguages(document)
  const languages = WALLPAPER_LANGUAGES.filter(
    ({ value }) => value === 'en-us' || translated.has(value),
  )
  return (
    <div className="mx-auto max-w-md">
      {languages.length > 1 && (
        <div className="flex justify-end pb-1">
          <SelectControl size="sm" options={languages} value={language} onChange={setLanguage} />
        </div>
      )}
      <PropertyList
        properties={previewProperties(document, folder, language)}
        values={values}
        onChange={(name, value) =>
          setValues((current) => {
            const { [name]: _own, ...rest } = current
            return value === undefined ? rest : { ...rest, [name]: value }
          })
        }
      />
    </div>
  )
}

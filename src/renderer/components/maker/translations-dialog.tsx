import { useEffect, useState } from 'react'
import { ClipboardCopy, ClipboardPaste } from 'lucide-react'
import { makerPreviewUrl, type MakerDocument } from '@wallpaperx/contracts/maker'
import { WALLPAPER_LANGUAGES, type WallpaperLanguage } from '@wallpaperx/contracts/wallpaper'
import { settingTexts } from '@wallpaperx/maker-settings'
import { SelectControl } from '@/components/settings/controls/select-control'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import type { MakerChange } from '@/hooks/use-maker-editor'
import { pasteTranslations, translatedLanguages, translationsJson } from '@/lib/maker-user-settings'
import { TranslationRow } from './translation-row'

type Phrases = Record<string, string>

/** Wallpaper Engine's own phrases for settings in a language; none without its install. */
async function fetchPhrases(language: WallpaperLanguage): Promise<Phrases> {
  const response = await fetch(`${makerPreviewUrl('api', 0)}&phrases=${language}`)
  return response.ok ? response.json() : {}
}

/**
 * Translates the texts of the wallpaper's settings: one language at a time, or all of them through
 * the clipboard. English is what people see whose language is missing.
 */
export function TranslationsDialog({
  document,
  change,
  onClose,
}: {
  document: MakerDocument
  change: MakerChange
  onClose: () => void
}) {
  const translated = translatedLanguages(document)
  const [language, setLanguage] = useState<WallpaperLanguage>(
    () => WALLPAPER_LANGUAGES.find(({ value }) => translated.has(value))?.value ?? 'de-de',
  )
  const [phrases, setPhrases] = useState<{ english: Phrases; own: Phrases }>({
    english: {},
    own: {},
  })
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => {
    let current = true
    void Promise.all([fetchPhrases('en-us'), fetchPhrases(language)])
      .then(([english, own]) => current && setPhrases({ english, own }))
      .catch(() => undefined)
    return () => {
      current = false
    }
  }, [language])

  const paste = async () => {
    const text = await navigator.clipboard.readText().catch(() => '')
    const next = pasteTranslations(document, text)
    setNotice(next ? 'Pasted' : 'The clipboard holds no translations of these settings')
    if (next) change(() => next)
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[85vh] max-w-2xl flex-col">
        <DialogHeader>
          <DialogTitle>Translations</DialogTitle>
          <DialogDescription>
            People see the settings in their own language, or in English where a text has no
            translation.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap items-center gap-2">
          <SelectControl
            options={WALLPAPER_LANGUAGES.filter(({ value }) => value !== 'en-us').map(
              ({ value, label }) => ({
                value,
                label: translated.has(value) ? `${label} ✓` : label,
              }),
            )}
            value={language}
            onChange={setLanguage}
          />
          <Button
            size="sm"
            variant="outline"
            className="ml-auto"
            title="For a translator or a translation service"
            onClick={() =>
              void navigator.clipboard
                .writeText(translationsJson(document))
                .then(() => setNotice('Copied'))
            }
          >
            <ClipboardCopy /> Copy all languages
          </Button>
          <Button size="sm" variant="outline" onClick={() => void paste()}>
            <ClipboardPaste /> Paste all languages
          </Button>
        </div>
        <p role="status" className="text-muted-foreground min-h-4 text-xs">
          {notice}
        </p>
        <ul className="scrollbar-styled min-h-0 flex-1 space-y-3 overflow-y-auto pr-2">
          {settingTexts(document.properties).map((entry) => (
            <TranslationRow
              key={entry.token}
              entry={entry}
              language={language}
              phrases={phrases}
              change={change}
            />
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  )
}

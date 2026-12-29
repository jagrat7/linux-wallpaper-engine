import { useId } from 'react'
import type { WallpaperLanguage } from '@wallpaperx/contracts/wallpaper'
import type { SettingText } from '@wallpaperx/maker-settings'
import { Input } from '@/components/ui/input'
import type { MakerChange } from '@/hooks/use-maker-editor'
import { changeSettingText, translateSetting } from '@/lib/maker-user-settings'

/**
 * One text of the settings beside its translation. Typing words Wallpaper Engine has of its own, such
 * as Color or Speed, offers them, already translated to every language.
 */
export function TranslationRow({
  entry,
  language,
  phrases,
  change,
}: {
  entry: SettingText
  language: WallpaperLanguage
  /** Wallpaper Engine's phrases by token, in English and in `language`. */
  phrases: { english: Record<string, string>; own: Record<string, string> }
  change: MakerChange
}) {
  const id = useId()
  const { text, phrase, translations, token } = entry
  const known = Object.entries(phrases.english).find(
    ([, words]) => words.toLowerCase() === text.trim().toLowerCase(),
  )
  return (
    <li className="grid grid-cols-2 items-start gap-x-3 gap-y-1">
      <label htmlFor={id} className="min-w-0 py-1.5 text-sm break-words whitespace-pre-line">
        {text}
      </label>
      {phrase ? (
        <p className="text-muted-foreground py-1.5 text-sm">{phrases.own[phrase] ?? text}</p>
      ) : (
        <Input
          id={id}
          value={translations?.[language] ?? ''}
          placeholder={text}
          onChange={(event) =>
            change((current) => translateSetting(current, entry, language, event.target.value), {
              group: `${token}:${language}`,
            })
          }
        />
      )}
      {(phrase || known) && (
        <button
          type="button"
          className="text-primary col-start-2 justify-self-start text-xs underline-offset-2 hover:underline"
          onClick={() =>
            change((current) =>
              changeSettingText(current, entry, { phrase: phrase ? undefined : known?.[0] }),
            )
          }
        >
          {phrase ? 'Use your own translation' : 'Use Wallpaper Engine’s translation'}
        </button>
      )}
    </li>
  )
}

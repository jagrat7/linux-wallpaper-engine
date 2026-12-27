import { useCallback, useMemo, type RefObject } from 'react'
import { autocompletion } from '@codemirror/autocomplete'
import { javascriptLanguage } from '@codemirror/lang-javascript'
import { Compartment } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { makerPreviewUrl } from '@wallpaperx/contracts/maker'
import { CodeField, positionInfo } from './code-field'
import { readSceneScriptApi, sceneScriptCompletions } from './scene-script-api'

let declarations: Promise<ReturnType<typeof readSceneScriptApi>> | undefined

/** The script API from the user's own Wallpaper Engine, read once; empty without one. */
const sceneScriptApi = () =>
  (declarations ??= fetch(`${makerPreviewUrl('api', 0)}&declarations`)
    .then((response) => (response.ok ? response.text() : ''))
    .catch(() => '')
    .then((source) => {
      // Asked again next time, once the Wallpaper Engine folder is set
      if (!source) declarations = undefined
      return readSceneScriptApi(source)
    }))

interface ScriptCodeProps {
  value: string
  onChange: (value: string) => void
  /** The type of the scripted property's value, such as `Vec3`. */
  valueType: string
  hint: string
  /** Set to the element that takes the focus. */
  focusRef: RefObject<HTMLElement | null>
}

/** The SceneScript code field, with completions from Wallpaper Engine's API. */
export default function ScriptCode({ valueType, ...props }: ScriptCodeProps) {
  const completions = useMemo(() => new Compartment(), [])
  const extensions = useMemo(() => [javascriptLanguage, completions.of([])], [completions])
  const complete = useCallback(
    (editor: EditorView) => {
      let gone = false
      void sceneScriptApi().then((api) => {
        if (gone) return
        const override = sceneScriptCompletions(api, valueType)
        editor.dispatch({
          effects: completions.reconfigure(
            autocompletion({ override, icons: false, positionInfo }),
          ),
        })
      })
      return () => {
        gone = true
      }
    },
    [completions, valueType],
  )
  return (
    <CodeField {...props} label="SceneScript source" extensions={extensions} onReady={complete} />
  )
}

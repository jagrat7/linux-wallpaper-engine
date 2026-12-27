import { useCallback, useEffect, useMemo, useRef } from 'react'
import { autocompletion, completeAnyWord, type Completion } from '@codemirror/autocomplete'
import { javascriptLanguage } from '@codemirror/lang-javascript'
import { StreamLanguage } from '@codemirror/language'
import { shader } from '@codemirror/legacy-modes/mode/clike'
import { lintGutter, setDiagnostics } from '@codemirror/lint'
import type { EditorView } from '@codemirror/view'
import type { MakerShaderError } from '@wallpaperx/contracts/maker'
import { CodeField, positionInfo } from './code-field'

const engine = (type: string, ...names: string[]): Completion[] =>
  names.map((label) => ({ label, detail: type, type: 'variable' }))

// What the renderer sets for every effect, and the names Wallpaper Engine's shaders share
const KNOWN: Completion[] = [
  ...engine('float', 'g_Time', 'g_Daytime', 'g_Frametime', 'g_Alpha', 'g_Brightness'),
  ...engine('vec2', 'g_PointerPosition', 'g_PointerPositionLast', 'g_ParallaxPosition'),
  ...engine('vec2', 'g_TexelSize', 'g_TexelSizeHalf'),
  ...engine('vec3', 'g_Screen', 'g_Color'),
  ...engine('vec4', 'g_Color4', 'g_Texture0Resolution', 'g_Texture1Resolution'),
  ...engine('mat4', 'g_ModelViewProjectionMatrix', 'g_ModelViewProjectionMatrixInverse'),
  ...engine('mat4', 'g_EffectTextureProjectionMatrix', 'g_EffectTextureProjectionMatrixInverse'),
  ...engine('float[16]', 'g_AudioSpectrum16Left', 'g_AudioSpectrum16Right'),
  ...engine('float[32]', 'g_AudioSpectrum32Left', 'g_AudioSpectrum32Right'),
  ...engine('float[64]', 'g_AudioSpectrum64Left', 'g_AudioSpectrum64Right'),
  ...['texSample2D', 'texSample2DLod', 'mul', 'saturate', 'frac', 'lerp', 'CAST2', 'CAST3', 'CAST4']
    .concat('mix', 'clamp', 'smoothstep', 'step', 'dot', 'length', 'normalize', 'max', 'min', 'pow')
    .map((label) => ({ label, type: 'function' })),
]

const GLSL = [
  StreamLanguage.define(shader),
  autocompletion({
    icons: false,
    positionInfo,
    override: [
      (context) => {
        const word = context.matchBefore(/\w+/)
        if (!word && !context.explicit) return null
        return { from: word?.from ?? context.pos, options: KNOWN, validFor: /^\w*$/ }
      },
      completeAnyWord,
    ],
  }),
  lintGutter(),
]
const JSON_FILE = [javascriptLanguage, lintGutter()]

interface ShaderCodeProps {
  path: string
  value: string
  onChange: (value: string) => void
  /** What is wrong in this file. */
  errors: readonly MakerShaderError[]
  /** The line to go to; a new object goes there again. */
  target: { line: number } | null
  /** Handed what puts text in at the cursor's line, and null when the field goes. */
  onReady: (insert: ((text: string) => void) | null) => void
}

/** The code field of an effect's shader or JSON file, with its errors at their lines. */
export default function ShaderCode({
  path,
  value,
  onChange,
  errors,
  target,
  onReady,
}: ShaderCodeProps) {
  const view = useRef<EditorView>(null)
  const extensions = useMemo(() => (path.endsWith('.json') ? JSON_FILE : GLSL), [path])
  const ready = useCallback(
    (editor: EditorView) => {
      view.current = editor
      onReady((text) => {
        const { from } = editor.state.doc.lineAt(editor.state.selection.main.head)
        editor.dispatch({
          changes: { from, insert: text },
          selection: { anchor: from + text.length },
          scrollIntoView: true,
        })
        editor.focus()
      })
      return () => {
        view.current = null
        onReady(null)
      }
    },
    [onReady],
  )

  useEffect(() => {
    const editor = view.current
    if (!editor) return
    const { doc } = editor.state
    const diagnostics = errors.flatMap(({ line, message }) => {
      if (!line || line > doc.lines) return []
      const { from, to } = doc.line(line)
      return [{ from, to, message, severity: 'error' as const }]
    })
    editor.dispatch(setDiagnostics(editor.state, diagnostics))
  }, [errors])

  useEffect(() => {
    const editor = view.current
    if (!editor || !target) return
    const { from } = editor.state.doc.line(Math.min(target.line, editor.state.doc.lines))
    editor.dispatch({ selection: { anchor: from }, scrollIntoView: true })
    editor.focus()
  }, [target])

  return (
    <CodeField
      value={value}
      onChange={onChange}
      extensions={extensions}
      label={`Source of ${path}`}
      onReady={ready}
    />
  )
}

import { useEffect, useRef, type RefObject } from 'react'
import {
  autocompletion,
  clearSnippet,
  closeBrackets,
  closeBracketsKeymap,
  closeCompletion,
  completionKeymap,
} from '@codemirror/autocomplete'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import {
  bracketMatching,
  HighlightStyle,
  indentOnInput,
  indentUnit,
  syntaxHighlighting,
} from '@codemirror/language'
import { EditorState, type Extension } from '@codemirror/state'
import {
  drawSelection,
  EditorView,
  keymap,
  lineNumbers,
  placeholder,
  tooltips,
} from '@codemirror/view'
import { tags } from '@lezer/highlight'

const colors = HighlightStyle.define([
  {
    tag: [tags.keyword, tags.modifier, tags.operatorKeyword],
    class: 'text-violet-700 dark:text-violet-300',
  },
  { tag: [tags.string, tags.regexp], class: 'text-emerald-700 dark:text-emerald-300' },
  { tag: [tags.number, tags.bool, tags.null], class: 'text-orange-700 dark:text-orange-300' },
  { tag: tags.comment, class: 'text-muted-foreground italic' },
  {
    tag: [tags.function(tags.variableName), tags.function(tags.propertyName), tags.className],
    class: 'text-blue-700 dark:text-blue-300',
  },
])

const theme = EditorView.theme({
  '&': { height: '100%', fontSize: '0.875rem' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'var(--font-mono, monospace)', lineHeight: '1.5rem' },
  '.cm-content': { caretColor: 'var(--foreground)' },
  '.cm-cursor': { borderLeftColor: 'var(--foreground)' },
  '.cm-gutters': {
    backgroundColor: 'transparent',
    border: 'none',
    color: 'var(--muted-foreground)',
  },
  '.cm-placeholder': { color: 'var(--muted-foreground)' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground': {
    backgroundColor: 'color-mix(in oklab, var(--primary) 20%, transparent) !important',
  },
  '.cm-tooltip': {
    backgroundColor: 'var(--popover)',
    color: 'var(--popover-foreground)',
    border: '1px solid var(--border)',
    borderRadius: 'var(--radius-md)',
  },
  '.cm-tooltip.cm-completionInfo': {
    padding: '0.5rem',
    fontSize: '0.75rem',
    whiteSpace: 'pre-wrap',
    maxHeight: '6rem',
    overflowY: 'auto',
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul': {
    fontFamily: 'var(--font-mono, monospace)',
    fontSize: '0.75rem',
    maxHeight: '8rem',
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]': {
    backgroundColor: 'var(--accent)',
    color: 'var(--accent-foreground)',
  },
  '.cm-completionDetail': { color: 'var(--muted-foreground)', fontStyle: 'normal', marginLeft: 0 },
})

/** Puts a description under the list, or over it at the bottom of the field, never on top of it. */
export const positionInfo: NonNullable<Parameters<typeof autocompletion>[0]>['positionInfo'] = (
  _view,
  list,
  _option,
  info,
  space,
) => ({
  style: space.bottom - list.bottom < info.bottom - info.top ? 'bottom: 100%' : 'top: 100%',
})

interface CodeFieldProps {
  value: string
  onChange: (value: string) => void
  /** The language, its completions and whatever else the field needs. The same ones each render. */
  extensions: Extension
  label: string
  hint?: string
  /** Set to the element that takes the focus. */
  focusRef?: RefObject<HTMLElement | null>
  /** Called with the editor once it is up; returns what to do when it goes. */
  onReady?: (editor: EditorView) => (() => void) | undefined
}

/** A code editor in the app's colours, with its own undo. */
export function CodeField({
  value,
  onChange,
  extensions,
  label,
  hint,
  focusRef,
  onReady,
}: CodeFieldProps) {
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView>(null)
  // The text this editor and its owner last agreed on, so a late render never undoes typing
  const agreed = useRef(value)
  const latest = useRef(onChange)
  useEffect(() => {
    latest.current = onChange
  })

  useEffect(() => {
    const editor = new EditorView({
      parent: host.current!,
      doc: agreed.current,
      extensions: [
        lineNumbers(),
        history(),
        drawSelection(),
        indentUnit.of('  '),
        EditorState.tabSize.of(2),
        indentOnInput(),
        bracketMatching(),
        closeBrackets(),
        extensions,
        syntaxHighlighting(colors),
        // The dialog cuts off what sticks out of the field
        tooltips({ tooltipSpace: (at) => at.dom.getBoundingClientRect() }),
        keymap.of([
          ...closeBracketsKeymap,
          ...completionKeymap,
          ...defaultKeymap,
          ...historyKeymap,
          indentWithTab,
        ]),
        hint ? placeholder(hint) : [],
        EditorView.contentAttributes.of({ 'aria-label': label }),
        EditorView.updateListener.of((update) => {
          if (!update.docChanged) return
          const text = update.state.doc.toString()
          if (text === agreed.current) return
          agreed.current = text
          latest.current(text)
        }),
        theme,
      ],
    })
    view.current = editor
    if (focusRef) focusRef.current = editor.contentDOM
    // The dialog would take Escape first, so the list and a snippet's fields get it before that
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !editor.hasFocus) return
      if (!closeCompletion(editor) && !clearSnippet(editor)) return
      event.preventDefault()
      event.stopPropagation()
    }
    window.addEventListener('keydown', escape, true)
    const leave = onReady?.(editor)
    return () => {
      leave?.()
      window.removeEventListener('keydown', escape, true)
      editor.destroy()
      view.current = null
    }
  }, [focusRef, hint, label, extensions, onReady])

  // An owner's button can change the text from outside
  useEffect(() => {
    const editor = view.current
    if (!editor || value === agreed.current) return
    agreed.current = value
    editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: value } })
  }, [value])

  return (
    <div
      ref={host}
      className="border-input bg-muted/30 focus-within:border-ring focus-within:ring-ring/50 h-full min-w-0 flex-1 overflow-hidden rounded-md border focus-within:ring-[3px]"
    />
  )
}

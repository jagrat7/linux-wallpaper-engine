import {
  snippetCompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
} from '@codemirror/autocomplete'
import {
  localCompletionSource,
  scopeCompletionSource,
  typescriptLanguage,
} from '@codemirror/lang-javascript'
import { syntaxTree } from '@codemirror/language'
import type { EditorState } from '@codemirror/state'

type Node = ReturnType<ReturnType<typeof syntaxTree>['resolveInner']>

interface Member {
  name: string
  /** The declaration as written, such as `getLayer(name: String): ILayer`. */
  signature: string
  doc: string
  /** The type of the value, or of what a method returns. */
  type?: string
  method: boolean
  static: boolean
}

/** Wallpaper Engine's script API, as far as completions need it. */
export interface SceneScriptApi {
  /** Classes and interfaces, with the names of what they extend. */
  types: Map<string, { bases: string[]; members: Member[]; class: boolean }>
  globals: Member[]
  /** What `import * as X from '<name>'` gives. */
  modules: Map<string, Member[]>
}

const childrenOf = (node: Node | null) => {
  const children: Node[] = []
  for (let child = node?.firstChild; child; child = child.nextSibling) children.push(child)
  return children
}

/** Reads the declarations Wallpaper Engine ships for its own editor (`lib.sceneScript.d.ts`). */
export function readSceneScriptApi(declarations: string): SceneScriptApi {
  // Its interfaces have constants with values, some static, which TypeScript's grammar does not take
  const source = declarations.replaceAll(/^interface [\s\S]*?^\}/gm, (block) =>
    block.replaceAll(/^(\s*)(?:static )?(readonly \w+: \w+) = [^;]*;/gm, '$1$2;'),
  )
  const api: SceneScriptApi = { types: new Map(), globals: [], modules: new Map() }
  const text = (node: { from: number; to: number }) => source.slice(node.from, node.to)
  const docBefore = (node: Node) => {
    const comment = node.prevSibling
    if (comment?.name !== 'BlockComment') return ''
    return text(comment)
      .slice(3, -2)
      .replaceAll(/^\s*\*? ?/gm, '')
      .trim()
  }
  const member = (node: Node, doc = docBefore(node)): Member | undefined => {
    const name = node.getChild('PropertyDefinition') ?? node.getChild('VariableDefinition')
    if (!name || text(name) === 'constructor') return undefined
    const type = node.getChild('TypeAnnotation')?.getChild('TypeName')
    return {
      name: text(name),
      signature: text({ from: name.from, to: node.to }).replace(/( = [^;]*)?;?$/, ''),
      doc,
      type: type ? text(type) : undefined,
      method: node.getChild('ParamList') !== null,
      static: node.getChild('static') !== null,
    }
  }
  const members = (nodes: Node[]) => nodes.flatMap((node) => member(node) ?? [])

  for (const node of childrenOf(typescriptLanguage.parser.parse(source).topNode)) {
    if (node.name === 'InterfaceDeclaration' || node.name === 'ClassDeclaration') {
      const name = node.getChild('TypeDefinition') ?? node.getChild('VariableDefinition')
      if (!name) continue
      api.types.set(text(name), {
        bases: node.getChildren('TypeName').map(text),
        members: members(childrenOf(node.getChild('ObjectType') ?? node.getChild('ClassBody'))),
        class: node.name === 'ClassDeclaration',
      })
    }
    if (node.name !== 'AmbientDeclaration') continue
    const namespace = node.getChild('NamespaceDeclaration')
    const name = namespace?.getChild('String')
    if (namespace && name) {
      const exported = childrenOf(namespace.getChild('Block')).flatMap((entry) => {
        const declared =
          entry.getChild('FunctionDeclaration') ?? entry.getChild('VariableDeclaration')
        return (declared && member(declared, docBefore(entry))) ?? []
      })
      api.modules.set(text(name).slice(1, -1), exported)
    }
    const variable = node.getChild('VariableDeclaration')
    const global = variable && member(variable, docBefore(node))
    if (global) api.globals.push(global)
  }
  return api
}

/** A type's members and those it inherits; its own win over an inherited one of the same name. */
function membersOf(api: SceneScriptApi, type: string, seen = new Set<string>()): Member[] {
  const found = api.types.get(type)
  if (!found || seen.has(type)) return []
  seen.add(type)
  const inherited = found.bases.flatMap((base) => membersOf(api, base, seen))
  const byName = new Map(inherited.map((entry) => [entry.name, entry]))
  // The first of several overloads is the short one
  for (const entry of found.members.toReversed()) byName.set(entry.name, entry)
  return [...byName.values()]
}

/**
 * What the expression at `node` offers after a dot. Follows the API's own types through
 * properties, calls, `new`, imports and plain variables, not everything JavaScript can do.
 */
function offered(
  api: SceneScriptApi,
  state: EditorState,
  node: Node | null,
  valueType: string,
  depth = 0,
): Member[] {
  if (!node || depth > 12) return []
  const text = (at: Node) => state.sliceDoc(at.from, at.to)
  const next = (at: Node | null) => offered(api, state, at, valueType, depth + 1)
  const instance = (type?: string) =>
    type ? membersOf(api, type).filter((entry) => !entry.static) : []

  if (node.name === 'CallExpression') return next(node.firstChild)
  if (node.name === 'NewExpression') {
    const type = node.getChild('VariableName')
    return instance(type ? text(type) : undefined)
  }
  if (node.name === 'MemberExpression') {
    const name = node.getChild('PropertyName')
    const found = name && next(node.firstChild).find((entry) => entry.name === text(name))
    return instance(found?.type)
  }
  if (node.name !== 'VariableName') return []

  const name = text(node)
  // Declared in the script: the closest definition whose block holds this place
  let closest: { definition: Node; from: number } | undefined
  syntaxTree(state).iterate({
    enter: ({ node: at }) => {
      if (at.name !== 'VariableDefinition' || text(at) !== name) return
      let scope = at.parent
      while (
        scope?.parent &&
        !/^(Block|FunctionDeclaration|FunctionExpression|ArrowFunction|ForStatement)$/.test(
          scope.name,
        )
      )
        scope = scope.parent
      if (!scope || node.from < scope.from || node.to > scope.to) return
      if (!closest || scope.from >= closest.from) closest = { definition: at, from: scope.from }
    },
  })
  const definition = closest?.definition
  const parent = definition?.parent
  if (definition && parent?.name === 'ImportDeclaration') {
    const from = parent.getChild('String')
    return (from && api.modules.get(text(from).slice(1, -1))) ?? []
  }
  if (definition && parent?.name === 'ParamList') {
    // The value or event the renderer passes to an exported function
    const hook = parent.parent?.getChild('VariableDefinition')
    if (!hook || parent.getChild('VariableDefinition')?.from !== definition.from) return []
    if (['init', 'update'].includes(text(hook))) return instance(valueType)
    const event = membersOf(api, 'IComponent').find((entry) => entry.name === text(hook))
    return instance(/^\w+\??\(\w+\??: (\w+)\)/.exec(event?.signature ?? '')?.[1])
  }
  if (definition)
    return definition.nextSibling?.name === 'Equals' ? next(definition.nextSibling.nextSibling) : []
  const global = api.globals.find((entry) => entry.name === name)
  if (global) return instance(global.type)
  return membersOf(api, name).filter((entry) => entry.static)
}

const option = ({ name, signature, doc, method }: Member): Completion => ({
  label: name,
  type: method ? 'method' : 'property',
  detail: signature.slice(name.length),
  info: doc || undefined,
})

// Wallpaper Engine's declarations leave these out
const settingKinds = {
  addSlider: 'value: 1, min: 0, max: 2, integer: false',
  addCheckbox: 'value: true',
  addText: "value: ''",
  addColor: 'value: new Vec3(1, 1, 1)',
  addCombo: "options: [{ label: '${First}', value: '${first}' }]",
}
const settings = Object.entries(settingKinds).map(([label, rest]) =>
  snippetCompletion(`${label}({ name: '\${name}', label: '\${Label}', ${rest} })`, {
    label,
    type: 'method',
    detail: ' script setting',
  }),
)
const declareSettings = snippetCompletion(
  "export const scriptProperties = createScriptProperties()\n\t.addSlider({ name: '${speed}', label: '${Speed}', value: 1, min: 0, max: 2, integer: false })\n\t.finish();\n",
  { label: 'createScriptProperties', type: 'function', detail: ' settings for this script' },
)

const WORD = /[\w$]*$/
const builtins = scopeCompletionSource({
  Math,
  JSON,
  Date,
  Number,
  String,
  Boolean,
  Array,
  Object,
  Map,
  Set,
  parseInt,
  parseFloat,
  isNaN,
  isFinite,
})

/** Completions for a script on a property that holds a `valueType`, such as `Vec3`. */
export function sceneScriptCompletions(api: SceneScriptApi, valueType: string) {
  const hooks = membersOf(api, 'IComponent').map((hook) => {
    const parameters = [...hook.signature.matchAll(/[(,]\s*(\w+)\??:/g)].map(([, name]) => name)
    const returns = ['init', 'update'].includes(hook.name) ? '${}return value;' : '${}'
    const body = `${hook.name}(${parameters.join(', ')}) {\n\t${returns}\n}`
    const shown = { label: hook.name, type: 'function', detail: ' event', info: hook.doc }
    return {
      named: snippetCompletion(body, shown),
      whole: snippetCompletion(`export function ${body}`, shown),
    }
  })
  const globals = [
    ...api.globals.map((entry) => ({ ...option(entry), type: 'variable' })),
    ...[...api.types].flatMap(([label, type]) => (type.class ? [{ label, type: 'class' }] : [])),
    declareSettings,
  ]

  const complete = (context: CompletionContext): CompletionResult | null => {
    const { state, pos } = context
    const node = syntaxTree(state).resolveInner(pos, -1)
    if (/Comment|RegExp|TemplateString/.test(node.name)) return null
    const from = pos - (WORD.exec(state.sliceDoc(Math.max(0, pos - 100), pos))?.[0].length ?? 0)
    const result = (options: Completion[], at = from): CompletionResult | null =>
      options.length ? { from: at, options, validFor: /^[\w$]*$/ } : null

    if (node.name === 'String') {
      if (node.parent?.name !== 'ImportDeclaration') return null
      return result(
        [...api.modules.keys()].map((label) => ({ label, type: 'namespace' })),
        node.from + 1,
      )
    }
    if (state.sliceDoc(from - 1, from) === '.') {
      const access = syntaxTree(state).resolveInner(from, -1)
      const object = access.name === '.' ? access.prevSibling : access.parent?.firstChild
      const source = state.doc.toString()
      if (object && state.sliceDoc(object.from, object.to) === 'scriptProperties') {
        const names = [...source.matchAll(/\bname:\s*(['"])([\w$]+)\1/g)].map(([, , name]) => name)
        return result([...new Set(names)].map((label) => ({ label, type: 'property' })))
      }
      if (object && /^createScriptProperties\s*\(/.test(state.sliceDoc(object.from, object.to)))
        return result([...settings, { label: 'finish', type: 'method', detail: '()' }])
      return result(offered(api, state, object ?? null, valueType).map(option))
    }
    if (from === pos && !context.explicit) return null
    if (/\bfunction\s+$/.test(state.sliceDoc(Math.max(0, from - 20), from)))
      return result(hooks.map(({ named }) => named))
    const topLevel = /^\s*$/.test(state.sliceDoc(state.doc.lineAt(from).from, from))
    const inside = node.name !== 'Script' && node.parent?.parent?.name !== 'Script'
    return result([...globals, ...(topLevel && !inside ? hooks.map(({ whole }) => whole) : [])])
  }
  return [complete, localCompletionSource, builtins]
}

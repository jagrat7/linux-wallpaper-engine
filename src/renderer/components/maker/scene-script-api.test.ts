import { CompletionContext } from '@codemirror/autocomplete'
import { javascriptLanguage } from '@codemirror/lang-javascript'
import { EditorState } from '@codemirror/state'
import { expect, it } from 'vite-plus/test'
import { readSceneScriptApi, sceneScriptCompletions } from './scene-script-api'

// Shaped like Wallpaper Engine's lib.sceneScript.d.ts, which stays in its install
const api = readSceneScriptApi(`
interface IComponent {
	/**
	 * Called every frame.
	 * @param value The current value.
	 */
	update?(value: Number | Vec3): Number | Vec3;
	cursorClick?(event: CursorEvent): void;
}
class CursorEvent { worldPosition: Vec3; }
interface ILocalStorage {
	static readonly LOCATION_GLOBAL: String = 'global';
	get(key: String): any;
	/** Stores a value. */
	set(key: String, value: any): void;
}
declare let localStorage: ILocalStorage;
class Vec3 {
	constructor(x?: Number, y?: Number, z?: Number);
	static fromString(source: String): Vec3;
	x: Number;
	add(value: Vec3): Vec3;
}
declare module 'WEMath' {
	/** Blends two values. */
	export function mix(a: Number, b: Number, value: Number): Number;
	export let deg2rad: Number;
}
interface IObject { name: String }
interface ILayer extends IObject {
	/** Position of the layer. */
	origin: Vec3;
	getParent(): ILayer;
	setParent(parent: ILayer): void;
	setParent(parent: ILayer, attachment: String): void;
}
/** The layer this script runs on. */
declare let thisLayer: ILayer;
`)

/** The labels offered at `|`. */
function complete(script: string, valueType = 'Vec3') {
  const pos = script.indexOf('|')
  const state = EditorState.create({
    doc: script.replace('|', ''),
    extensions: javascriptLanguage,
  })
  const [source] = sceneScriptCompletions(api, valueType)
  const result = source(new CompletionContext(state, pos, false))
  return result && !(result instanceof Promise) ? result.options : []
}
const labels = (script: string, valueType?: string) =>
  complete(script, valueType).map(({ label }) => label)

it('follows the API types through properties, calls, variables, imports and the event value', () => {
  const layer = ['name', 'origin', 'getParent', 'setParent']
  const vector = ['x', 'add']
  expect(labels('thisLayer.|').toSorted()).toEqual(layer.toSorted())
  expect(labels('thisLayer.or|').toSorted()).toEqual(layer.toSorted())
  expect(labels('thisLayer.getParent().getParent().origin.|')).toEqual(
    expect.arrayContaining(vector),
  )
  expect(labels('const at = thisLayer.origin\nat.|')).toEqual(expect.arrayContaining(vector))
  expect(labels('new Vec3(1, 2, 3).add(a).|')).toHaveLength(2)
  expect(labels('Vec3.|')).toEqual(['fromString'])
  expect(labels("import * as M from 'WEMath'\nM.|")).toEqual(['mix', 'deg2rad'])
  expect(labels("import * as M from '|'")).toEqual(['WEMath'])
  expect(labels('export function update(value) {\n  value.|\n}')).toHaveLength(2)
  expect(labels('export function update(value) {\n  value.|\n}', 'Number')).toEqual([])
  expect(labels('export function cursorClick(event) {\n  event.|\n}')).toEqual(['worldPosition'])
  expect(labels('localStorage.|').toSorted()).toEqual(['LOCATION_GLOBAL', 'get', 'set'])
  // The closest definition counts, not the first one in the file
  const scopes = 'function a() { const p = new Vec3() }\nfunction b() { const p = thisLayer; p.| }'
  expect(labels(scopes)).toContain('getParent')
})

it('describes entries and offers events and script settings where they fit', () => {
  const [origin] = complete('thisLayer.|').filter(({ label }) => label === 'origin')
  expect(origin).toMatchObject({ detail: ': Vec3', info: 'Position of the layer.' })
  const [setParent] = complete('thisLayer.|').filter(({ label }) => label === 'setParent')
  expect(setParent.detail).toBe('(parent: ILayer): void')
  expect(labels('export function u|').toSorted()).toEqual(['cursorClick', 'update'])
  expect(labels('u|')).toEqual(expect.arrayContaining(['update', 'thisLayer', 'Vec3']))
  expect(labels('export function init() {\n  u|\n}')).not.toContain('update')
  const declared = "createScriptProperties().addSlider({ name: 'speed', value: 1 }).finish()"
  expect(labels(`const scriptProperties = ${declared}\nscriptProperties.|`)).toEqual(['speed'])
  expect(labels('createScriptProperties().|')).toContain('addSlider')
  expect(labels('// thisLayer.|')).toEqual([])
  expect(labels("const word = 'thisLayer.|'")).toEqual([])
})

it('recovers when a variable refers to itself and without an install', () => {
  expect(labels('let a = a.b\na.|')).toEqual([])
  const [source] = sceneScriptCompletions(readSceneScriptApi(''), 'Number')
  const state = EditorState.create({ doc: 'cre', extensions: javascriptLanguage })
  expect(source(new CompletionContext(state, 3, false))).toMatchObject({
    options: [{ label: 'createScriptProperties' }],
  })
})

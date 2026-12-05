# Wallpaper Engine editor UI

Scope is the installed Windows 2.8.52 build running under Proton. **Confirmed** means visible in the matching JavaScript, native strings, or observed process state. **Inferred** means the source suggests behavior that was not observed at runtime. The [bridge inventory](editor-bridge.md) records the editor-facing interface.

## Evidence and reproduction

The app bundle `ui/dist/scripts/scripts.js` was 1,188,200 bytes with SHA-256 `64daf798981d268b00df096be882f665b376abf1dc864da46ba080ce8a0df7ad`. Line references below are to `dev/re/out/editor-js/scripts.beautified.js`, reproducible from that input with Prettier 3.10.2. The raw and formatted bundles are local evidence under the ignored output directory.

```sh
wpe="$HOME/.local/share/Steam/steamapps/common/wallpaper_engine"
mkdir -p dev/re/out/editor-js
cp "$wpe/ui/dist/scripts/scripts.js" dev/re/out/editor-js/scripts.original.js
bunx --package prettier@3.10.2 prettier --ignore-path /dev/null --parser babel \
  --print-width 100 dev/re/out/editor-js/scripts.original.js \
  > dev/re/out/editor-js/scripts.beautified.js
dev/re/rea.sh analyze-javascript-application "$wpe/ui/dist" \
  --artifact-format directory --source-path scripts/scripts.js \
  --semantic-analysis structure-only --detail summary \
  --evidence_output dev/re/out/editor-js-rea-structure --format json
```

REA 7.0.0 inventoried 63 files, identified one selected JavaScript source and reported a clean syntax parse. A second run selecting only `index.html` completed and recorded three static HTML findings. Both the structure-only and complete semantic runs selecting the app bundle stopped at the member-mutation alias limit (524,288 states for one source) before producing useful semantic coverage. The call-site and template findings come from independently inspecting the beautified bundle.

## Window and panels

`index.html` loads `vendor.js` and `scripts.js` and bootstraps the AngularJS `wallpaperbrowserApp` around a custom title bar and `ng-view`. `vendor.js` declares AngularJS 1.6.10. The app uses ngRoute, UI Bootstrap, Angular Translate and custom directives with jQuery DOM helpers. `/editor` resolves to `EditorCtrl` and `views/views/editor.html`. The Angular template cache contains the editor HTML and modal/directive templates. The editor process was observed as `wallpaperui.exe -messagehandler WPEhandlerEditor -weuimain -window editor -buildv 20000800000052 …`. [Module and route](../../dev/re/out/editor-js/scripts.beautified.js#L193) · [Editor template](../../dev/re/out/editor-js/scripts.beautified.js#L31745)

| UI area | Data and behavior | Evidence |
| --- | --- | --- |
| File menu and toolbar | Menu actions depend on project type and state. The scene toolbar exposes gizmos, undo/redo, grid and selection box, stats, phone/desktop previews and script preview. | `EditorCtrl` 8099, 8879–10045, template 31746 |
| Layers and files | `treeView` receives `project.tree`. Scene mode uses a draggable hierarchy and selection, visibility, remove and context-menu actions. The simple layout uses a files tree. | `treeView` 14192, editor template 31746 |
| Scene options and inspector | Two `propertyList` instances render native-provided property descriptors for scene globals and the selected resource. The inspector can navigate to subresources and shows a breadcrumb. | `propertyList` 17394, selection navigation 10447, template 31746 |
| Effects and asset selection | Effects appear in the selected object's inspector, with an Add Effect modal. The same modal controller handles categorized asset selection, Workshop assets, and related helper flows. Particle, model and material editors have their own modals. | `addPropertyEffect` 10468, modal 19950, particle 20836, model 21116, material 21387 |
| Project assets | A directory-mode tree backed by `project.availableassets` lets the editor select, drag and act on imported items. The native drop directive lets the preview accept supported input. | `nativeDropTarget` 20362, template 31746 |
| Preview | JavaScript sends bounds and input to the host. `window.previewCtrl.onPreviewSizeChanged({handle})` uses the nonstandard WebGL 2 method `texImage2DShared(handle)` and draws triangles in a request-animation-frame loop. This is evidence of a shared native texture. | `preview` 14942, resize and shared texture 14969–15032 |
| Timeline and animation | Camera paths have a hidden-by-default list and a preview-overlay timeline. Curve and bone animation panels open dynamically. The curve editor handles tracks/frames and has animation options and event modals. | Camera list 10428, timeline 18399, layout opening 10953 and 11290, `curveEditor` 25883 |
| User properties | A docked preview exposes the user-facing controls. A modal lists binding targets or manages project settings, and a details modal edits a definition. | `userProperties` 23349, modal controllers 29042 and 29185, template 31746 |
| Script and shader tools | Monaco supplies the code editor. It has SceneScript autocomplete declarations. A separate dock contains the script console and can jump to source locations. | Code panes 8691 and 10647, `codeEditor` 24695, autocomplete 25012, `scriptConsole` 25711 |
| Brush and overlays | A closable scene brush panel exposes the mode, size, opacity, hardness and related options. The preview also overlays stats and editing indicators. | Paint state 13226–13239, template 31746 |

The default scene layout groups Layers, Scene Options, Camera Paths and Brush in the left split. The right split nests the main preview over Assets, Log, User Properties and Animation, with Properties in a separate column. Camera Paths and Brush start hidden. Animation is added dynamically. Non-scene projects use Files and Preview. The dock stores movable, resized and floating panel state in `editorSettings.savedlayouts`, persisted via `saveEditorSettings`. [Layout definitions](../../dev/re/out/editor-js/scripts.beautified.js#L23589) · [Settings persistence](../../dev/re/out/editor-js/scripts.beautified.js#L10046)

## CEF inspection

On Dec 5, 2026, the running editor process and its CEF children showed no remote-debugging argument. `ss -ltnp` showed no listener owned by `wallpaperui.exe`. The editor cache and Proton prefix had no `DevToolsActivePort`; `ui/uicache/editor/base/chrome_debug.log` contained no DevTools listener announcement. This is a read-only snapshot of the running instance.

`bin/libcef.dll` contains Chromium's `remote-debugging-port` and `remote-debugging-pipe` switch strings. The host executable `bin/wallpaperui.exe` contains the substring `remote-debugging` alongside an error stating that remote-debugging arguments must be removed to continue. It also contains a separate `CEF DevTools` string. The resulting inference is that stock remote-debug command-line switches are explicitly rejected by the host. No usable editor debug flag or configuration was verified. The process was left running, and no CDP traffic was captured.

## Project and inspector model

`EditorCtrl.f` stores the whole `openProject` result as `project`. `project.data` carries project metadata and `data.general.properties` holds user property definitions. `project.scene.is2d` switches several creation and preview behaviors. `scenegeneraldata` holds scene settings sent back on save, while `scenegeneralproperties.properties` contains inspector descriptors for those settings. Project open fills in absent `general`, `general.properties` and `objectproperties`, and initializes missing scheme color with `{value: "0 0 0"}`. [Project opening](../../dev/re/out/editor-js/scripts.beautified.js#L8188) · [Save watches](../../dev/re/out/editor-js/scripts.beautified.js#L12891)

`project.tree` is a flat ordered list. The tree treats string `"0"` as the root parent sentinel. It uses `id`, `parent` and `indentation` for nesting and keeps the collapse state in the UI. Parenting can refer to a named attachment. The UI rejects parents with `blockchildhierarchy`; for composition nesting it uses `supportsprerendering`, `preventprerendering` and a limit of three levels. The tree owns the main `renderable` resources. The inspector resolves other resources through `project.objectproperties[key][id]`. A descriptor can redirect a nested edit using `overrideresourceid` and `overrideresourcekey`. [Resource lookup and nested rows](../../dev/re/out/editor-js/scripts.beautified.js#L8990) · [Parent validation](../../dev/re/out/editor-js/scripts.beautified.js#L10310) · [Tree expansion](../../dev/re/out/editor-js/scripts.beautified.js#L14324) · [Attachments](../../dev/re/out/editor-js/scripts.beautified.js#L12583)

### Layer kinds and defaults

The creation dialog merges native presets with JS-created choices. The second column below is confirmed by the JS switch and the English locale. The third column gives source or fixture evidence for field names and types. Fixture values are examples of saved content. Comprehensive per-class inspector keys, legal ranges and defaults are supplied by the native host and cannot be recovered from the JS bundle alone. [Add Layer choices](../../dev/re/out/editor-js/scripts.beautified.js#L12058) · [Creation dispatch](../../dev/re/out/editor-js/scripts.beautified.js#L12158) · Installed `locale/ui_en-us.json`

| Kind | Creation UI and confirmed initial choices | Property evidence |
| --- | --- | --- |
| Image Layer | `imagelayer` runs the image import flow. The imported image may resize the 2D projection and be moved to half its width/height. | Transform edit code uses `origin`, `angles`, `scale` and `locktransforms`. The shipped `assets/effects/blendgradient/preview/scene.json` object 26 has numeric `alpha: 1` and `brightness: 1`, vector/color strings `size: "256.00000 256.00000"`, `color`, and `parallaxDepth`, booleans `visible`, `perspective`, `copybackground` and `solid`, a relative `image` path and an `effects` list. |
| Solid Layer and Solid Placeholder | `solidlayer` and `replaceablesolidlayer` both default to white `"1 1 1"`, 256 × 256. The latter sets `instanced: true` in `addSolidLayer`. | Color and dimensions are explicit creation inputs. Image material, texture and effects controls are native descriptors. |
| Adjustable Composition Layer | `composelayer` calls `addCompositionLayer({width,height})` with a 512 × 512 initial size. Its children can be composited into a texture. | Inspector can refer to a composite through the render-target name `_rt_imageLayerComposite_<id>_a`. Parent validation bounds prerender nesting. |
| Post-processing Layer | `fullscreenlayer` calls `addCompositionLayer()` with no dimensions. Locale describes a fullscreen surface that affects earlier draws. | Effect material and target resource descriptors drive the inspector. No fullscreen numeric default is specified in JavaScript. |
| Full Composition Layer | `projectlayer` is offered in 2D and calls `addCompositionLayer({projectlayer: true})`. The locale describes covering the whole wallpaper. | Width and height are inherited from scene/project behavior by this creation route. No explicit size fields are sent. |
| Transform / grouping parent | `transformlayer` calls `addTransformLayer()`. The locale describes an empty layer for attaching layers or scripts. | The JS offers no separate `group` layer in its built-in choices. Grouping is evidenced by `parent` links, tree indentation, and parent editing. Group is also a separate **user property** type. |
| Text Layer | `textlayer` seeds `addTextLayer({text: "Text Layer"})`. | `projects/defaultprojects/dino_run/scene.json` object 231 shows string `text`, `font`, `anchor`, `horizontalalign`, `verticalalign`, `color` and `backgroundcolor`, numeric `pointsize`, `padding`, `maxrows`, `maxwidth`, `backgroundbrightness` and bools for row/width limits, ellipsis, alignment block and opaque background. JS implements font import and generic controls. |
| Particle System | `particle` defaults to name `new particle system` and the first basic preset for the active dimension. `createParticle` is followed by `addParticle` and its editor modal. | Basic 2D and 3D preset files shipped at `assets/particles/example.json` and `example3d.json` specify `maxcount: 500`, `starttime: 0`, a material path and `emitter`, `initializer`, `operator` arrays. The editor consumes native `elementGroups` and mapped properties and supports context-specific elements. |
| Sound | `sound` picks/imports a file and calls `addSound`. A sound can also be attached to an existing object's sound list. | `projects/defaultprojects/dino_run/scene.json` object 34 shows `sound: string[]`, `playbackmode: "single"`, `volume: 1`, `mintime: 1`, `maxtime: 5` and bools `muteineditor`, `startsilent`. No per-sound limits appear in the add flow. |
| 3D Model | `model` opens a picker/importer. Model import metadata supplies model/material paths, configurables and shader presets to the modal. | `projects/defaultprojects/arsenal/scene.json` object 1 shows a `.mdl` path and transform strings. The model editor consumes native `bones`, `clips`, `attachments` and `animations`; it edits clip root motion, attachment bone, events and constraint settings. |
| Light | `light` calls `addLight({color})`, defaulting to white `"1 1 1"`. | The model-editor scene's `lpoint` light uses `color`, numeric `intensity` and `radius`, plus transforms and visibility. English locale has labels for attenuation, light source size and shadow controls; those labels alone do not establish which subtype exposes each field. |
| Camera | `camera` calls `addCamera()`. Its paths are managed in a tree and played or edited using the camera and curve timelines. | Camera transforms are inserted by path id and time. Shipped scene-level data includes vector-string `camera.eye`, `center` and `up`, plus numeric `general.fov`, `nearz`, `farz` and `zoom`. `fov: 50`, `nearz: 0.1`, `farz: 10000` and `zoom: 1` are values in `assets/scenes/modeleditor/scene.json`, rather than an identified new Camera layer preset. |
| Post-processing control, local preset, Workshop asset | The dispatch also handles native-supplied `postprocessingctrl`, `preset` and `asset` choices. | The resulting layer/inspector data comes back from the native host and can depend on the selected asset. |

Sources for the layer behavior above include `importImage`/model import at 8840–8907 and 16875–17005, texture targets at 12050–12054, particle defaults at 12869–12889 and particle controller at 20836–21110, sound/effect list mutations at 10522–10560, transform context at 12379–12466, the model controller at 21116–21384, and camera timeline at 18399–18687. Fixture paths are relative to the Wallpaper Engine installation.

### Descriptor schema and visible ranges

A typical inspector row consumes `{key, name, type, value, min?, max?, options?, condition?, disabled?, disabledcondition?, changeevent?, …}`. `propertyList` renders ordered rows from `pList` and evaluates descriptor conditions with the supplied Angular scope. A `link` row can resolve another resource's descriptor by id and name. `itemlist`, `flatlist`, `constlist` and `multilist` can resolve children via `subkey` and `subid`. The actual set of types and custom metadata is best read from the cached template. [Descriptor evaluation](../../dev/re/out/editor-js/scripts.beautified.js#L17394) · [Property template](../../dev/re/out/editor-js/scripts.beautified.js#L31690)

| Descriptor types | Value and controls |
| --- | --- |
| `slider`, `sliderHighPrecision`, `sliderint` | Numbers. Slider ends come from the descriptor's `min/max`. Float UI uses steps 0.01 or 0.001 and precision 2 or 3, with step enforcement disabled. The regular slider also has a text/number input with its own behavior, so the slider limit cannot establish native validation. |
| `number`, `numberdial`, `knob` | Numeric input or increment/decrement control. The knob wraps its angle in radians around ±π, displays degrees and snaps to 45° with Shift. |
| `vec2`, `uvec2`, `vec3`, `vec4`, `vec3-slider-z` | Space-separated component strings from the vector control, with integer mode for `uvec2`. Some modes expose linked scaling, the viewport position picker, or angle conversion between UI degrees and the model's radians. |
| `color`, `hue`, `colorlist`, `huesteps` | Color controls convert between hex UI values and normalized RGB component strings, or 0–255 strings when explicitly configured. Hue has its own converter. Growing a color list initializes additional entries to `"1 1 1"`. |
| `checkbox`, `checkboxbit`, `checkboxbit3`, `hiddenbool` | Booleans or packed flags. Bit switches modify the specified bit and `hiddenbool` is used in binding logic. |
| `combo`, `comboup`, `font`, `horizontalalign`, `verticalalign`, `anchor`, `alignment` | Choices, often driven by descriptor `options`. The font control allows dropping a supported font. |
| `string`, `paragraph`, `editablefile`, `readonly`, `readonlycolor` | Single- or multiline text, read-only display, or a path that opens an editor. |
| `texturePreview`, `texture`, `rendertarget`, `texturevariant`, `materiallink`, `nestedlink` | A resource reference or nested content. Texture actions can preview, import, duplicate, reset, paint or bind depending on the descriptor. |
| `effects`, `sounds`, `particle`, `particleinstancereset`, `itemlist`, `flatlist`, `constlist`, `multilist` | Subresources, drag/reorder lists and item-specific actions. |
| `titleVisibleLock`, `titleEdit`, `filler`, `divider`, `alert`, `navigate`, `button`, `buttonrow`, `radiobuttonrow` | Display structure, buttons and contextual actions. |
| `boneweights`, `bonedepth`, `puppetreferenceoverlay`, `matrixselector` | Specialized editors driven by puppet resource descriptors. |

Property drags send `options: {save: false, disableCurveEditorSave: true}` for intermediate events. Final updates clear the descriptor's `lastValue` cache and commit the edit. Direct edits to a resource's `visible` and `locktransforms` use the same bridge call as the inspector. [Change staging](../../dev/re/out/editor-js/scripts.beautified.js#L18083) · [Vector conversion](../../dev/re/out/editor-js/scripts.beautified.js#L18795) · [Knob](../../dev/re/out/editor-js/scripts.beautified.js#L25810) · [Tree buttons](../../dev/re/out/editor-js/scripts.beautified.js#L14447)

### Effects

The selected renderable carries an `effects` property listing effect instances. `EditorCtrl.Oe` attaches each instance's nested properties from its material id. The Add Effect dialog loads native choices with `listAvailableEffects`, runs compatibility checks and calls `addEffect`; the reply replaces the list, merges the property map and opens the new material. The descriptor types above then drive the material inspector. A context menu supports copying, pasting, applying and duplicating effect configuration. [Resolution at selection](../../dev/re/out/editor-js/scripts.beautified.js#L8990) · [Add Effect](../../dev/re/out/editor-js/scripts.beautified.js#L10468) · [Effect context menu](../../dev/re/out/editor-js/scripts.beautified.js#L11997)

The shipped effect definitions explain some native descriptor inputs. Pulse chains `assets/effects/pulse/effect.json` to `materials/effects/pulse.json` and then to its vertex/fragment shaders. The shader annotations provide property keys, labels, types and ranges. Both stages give Pulse speed default 3 over [0, 10] and amount default 1 over [0, 2]. The vertex audio bins are integer [0, 15], with initial min/max 0 and 1. The fragment shader labels the editable opacity mask and defaults its noise texture to `util/noise`. The stages declare different ranges for `phase`, [0, 1] in the vertex shader and [0, 6.282] in the fragment shader. Which bound the native inspector takes was not measured. [Effect metadata catalog](data/effects-catalog.json)

### User properties and bindings

Definitions are keyed by lowercased identifiers in `project.data.general.properties`. The details modal derives a key from the label, strips non-word characters and prefixes a leading digit with `_`. Empty keys become `newproperty` and creation adds a suffix to resolve collisions. A definition has `text`, `type`, `value`, optional `condition` and an `order` assigned from 100 when the directive writes back its list. The default allowed type is the first permitted entry, usually Color. The scheme-color row is treated specially by the editor. [User properties directive](../../dev/re/out/editor-js/scripts.beautified.js#L23349) · [Type defaults and validation](../../dev/re/out/editor-js/scripts.beautified.js#L29042) · [Details template](../../dev/re/out/editor-js/scripts.beautified.js#L31582)

| User property | Allowed by creation dialog | Confirmed default and options |
| --- | --- | --- |
| Slider `slider` | Scene and non-scene | Numeric `value: 1`, `min: 0`, `max: 1`, fractional mode on. Stored precision clamps to 1–4 and computes step 1, 0.1, 0.01 or 0.001. Integer mode drops step/precision. The modal also exposes `editable`. |
| Checkbox `bool` | Scene and non-scene | Boolean `true`. |
| Combo `combo` | Scene and non-scene | Empty `options` until the author adds `{label,value}` entries. Saving requires at least one entry. If the selected default is absent, save selects the first entry. |
| Color `color` | Scene and non-scene | Normalized RGB string `"1 0 0"`. |
| Text `textinput` | Scene and non-scene | Empty string. |
| File `file` | Non-scene | Empty string. `fileType` selector offers `image` and `video`. |
| Directory `directory` | Non-scene | Empty string, `mode: "ondemand"`. The other fetch mode is `fetchall`; shares the `fileType` selector. |
| Texture `scenetexture` | Scene | Empty string from type reset. Editor has a texture test and supports binding a scene texture input to it. |
| User Shortcut `usershortcut` | Scene | Empty string from type reset. The editor provides a shortcut test. |
| Group `group` | Scene and non-scene | Empty string from type reset. The list displays a header-style row for the definition. |

A property binding stores a `linkUser` on the descriptor. The type picker filters compatible targets, e.g. color → `color`, scalar/vector → `slider`, paragraph → `textinput`, and bool-ish controls → `bool` or `combo`. A normal binding sends the key as a string. Combo conditions become `{name,condition}`; shortcut bindings become `{name,type:"usershortcut"}`. Texture links also allow native system resources using `{type:"system",name}`. Unbinding clears the link and resends the property. [Binding picker](../../dev/re/out/editor-js/scripts.beautified.js#L17631) · [Texture bindings](../../dev/re/out/editor-js/scripts.beautified.js#L17924) · [Combo and shortcut forms](../../dev/re/out/editor-js/scripts.beautified.js#L29212)

### SceneScript and property animations

- The inspector opens a Monaco instance for the selected property. Its editor identity combines resource id and key. Applying nonempty code stores a string in `linkScript`, clears `lastValue` and sends `sendAssetPropertyChange`; an empty script clears the link. Monaco loads `monaco/autocomplete/lib.sceneScript.d.ts` and assets under `monaco/snippets/`. The code editor derives script types such as Number, Vec2, Vec3, Vec4, String and Boolean from the descriptor and offers lifecycle snippets such as `init(value)` and `update(value)`. [Apply script](../../dev/re/out/editor-js/scripts.beautified.js#L10614) · [Script types](../../dev/re/out/editor-js/scripts.beautified.js#L24750) · [Monaco init](../../dev/re/out/editor-js/scripts.beautified.js#L24978)
- Native-provided `linkScriptProperties` supply nested checkbox, integer/float slider, paragraph, combo and color controls. The wire keys are `script` and `scriptproperties`. A script property becomes a raw value, or `{value,user,condition?}` if separately bound. The payload can also include `user` or `animation` on the parent property. [Serialization](../../dev/re/out/editor-js/scripts.beautified.js#L10365) · [Nested controls](../../dev/re/out/editor-js/scripts.beautified.js#L31678)
- `runScriptPreview` delegates execution to the native host. During preview, changes to existing user-property values use `applyTemporaryProjectData`; stopping the preview restores the earlier user property values. Incoming script messages include the property identity and diagnostics so the console can reopen the corresponding editor. [Preview switch](../../dev/re/out/editor-js/scripts.beautified.js#L10707) · [Temporary property changes](../../dev/re/out/editor-js/scripts.beautified.js#L12891)
- The curve editor attaches a `linkAnimation` with `options` and per-channel keyframes such as `c0`, `c1`, `c2`. For a new property animation, JS initializes 30 fps, 60 frames, loop mode and `wraploop: true`. Relative animation reads original values from the native host, and properties can share a parent animation. Puppet-animation and camera-path edits call separate scene actions with their own channel records. [Property animation](../../dev/re/out/editor-js/scripts.beautified.js#L10987) · [Saving keyframes](../../dev/re/out/editor-js/scripts.beautified.js#L11181) · [Puppet channel payload](../../dev/re/out/editor-js/scripts.beautified.js#L10778)

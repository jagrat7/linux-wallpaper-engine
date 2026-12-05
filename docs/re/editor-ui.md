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

REA 7.0.0 inventoried 63 files, identified one selected JavaScript source and reported a clean syntax parse. Both the structure-only and complete semantic runs stopped at the member-mutation alias limit (524,288 states for one source) before producing useful semantic coverage. The call-site and template findings come from independently inspecting the beautified bundle.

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

# Editor parity gaps

Large gaps between WallpaperX's Create page and Wallpaper Engine's own editor, plus features we deliberately leave out. Renderer paths are under `dev/re/renderer/src/WallpaperEngine/`.

## Keyframe animation and a timeline

The editor has no timeline or keyframe animation. Wallpaper Engine provides a curve editor for animating property channels ([editor-ui.md](editor-ui.md#scenescript-and-property-animations), "SceneScript and property animations").

The renderer already plays keyframes on image `origin`, `scale`, `angles`, `visible`, `alpha`, `color`, `parallaxDepth`, and on effect values, but not on `brightness` (`Render/Wallpapers/CScene.cpp:381-500, 541-563`; `Render/Objects/CImage.cpp:150-156`).

This is large because it needs a timeline and curve editor UI, per-channel keyframe editing and storage in the maker document, and playback/scrubbing controls in the preview.

## Painting masks

The editor has no brush tool for painting effect masks directly on the canvas. Wallpaper Engine exposes a closable brush panel with mode, size, opacity and hardness controls ([editor-ui.md](editor-ui.md#window-and-panels), table "Brush and overlays").

The renderer already draws mask textures on effects.

This is large because it needs an interactive canvas painting tool, stroke rasterization and undo history into mask image files, and brush overlays over the preview.

## 3D models and puppets

The editor has no 3D model or puppet import, rigging or animation controls.

In the renderer, puppets skin and play animations, but IK stops parsing early and there is no bone physics (`Render/Objects/PuppetModel.cpp:175-191`). Standalone 3D models draw only their rest pose (`Render/Objects/CModel.cpp:412-424, 582-590`).

This is large because it needs a model import pipeline (meshes, materials, skeletons and clips) and model/puppet authoring tools, on top of the missing renderer support.

## SceneScript

The editor has no script editor, script test run or error console.

The renderer runs SceneScript on layer properties and text with QuickJS (`Scripting/ScriptEngine.cpp:618-770`), but not on effect values.

This is large because it needs a code editor, a test-run mode for previewing scripts without overwriting saved values, an error console that points back to the failing property, and effect-value scripting in the renderer.

## Text layout

The editor has no controls for multi-line text layout, padding, row limits, anchor, background colour or opaque backgrounds.

The renderer draws single-line text only. Padding and row limits are parsed but unused, and anchor, background colour and opaque background are absent (`Render/Objects/CText.cpp:320-437`).

This is large because the engine layout and rendering work comes before the editor controls.

## Decision: scene gravity and wind

We intentionally leave out the scene's `gravitydirection`, `gravitystrength`, `windenabled`, `winddirection` and `windstrength` options. Wallpaper Engine's editor still shows a Physics section for them, but Wallpaper Engine 2.8.52 stores these values and never reads them during playback:

- The five names are referenced only from the settings-registration function `FUN_140195850` (string references at `0x140197387`–`0x14019755d`).
- The two other functions touching those offsets use them as stack locals.
- No precomputed FNV-1a hash of any of the five names appears.
- The scripting typings (`IScene` in Wallpaper Engine's `ui/dist/monaco/autocomplete/lib.sceneScript.d.ts`) do not list them.
- The 141 surveyed scenes holding them use only plain values ([data/scene-frequency.json](data/scene-frequency.json)).

See [renderer-fork.md](renderer-fork.md#scene-general-options) ("Scene general options") for the original evidence.

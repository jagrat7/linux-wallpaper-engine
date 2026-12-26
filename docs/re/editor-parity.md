# Editor parity gaps

Gaps between WallpaperX's Create page and Wallpaper Engine's own editor, plus features we deliberately leave out. Renderer paths are under `dev/re/renderer/src/WallpaperEngine/`.

## Checklist

The full list from the December 2026 parity review: open items first, then partly done, then done. Within each group, most important first. "Done" means merged into `create`.

| # | Gap | Status |
|---|---|---|
| 1 | Animation over time (keyframes) | [ ] Open, large; see [Keyframe animation and a timeline](#keyframe-animation-and-a-timeline) |
| 2 | 3D models and puppets | [x] Adding puppets and picking their animations, and adding still 3D models, done in #280. [ ] Rigging, IK, bone physics and moving 3D models are still open; see [3D models and puppets](#3d-models-and-puppets). |
| 3 | Scripts | [ ] Open, large; see [SceneScript](#scenescript) |
| 4 | More text options (several lines, background, padding) | [ ] Open, large; see [Text layout](#text-layout) |
| 5 | Tint's Hue, Saturation, Color and Luminosity modes ignore the low-quality setting in HDR scenes | [ ] Open, skipped: neither the app nor the renderer has a quality setting to read yet |
| 6 | Masks, or a second picture for effects that need one | [x] Picture inputs done in #229, which un-hides 8 effects. Refraction stays hidden. [ ] Painting masks is still open; see [Painting masks](#painting-masks). |
| 7 | Rotate a layer, or change its opacity, tint, brightness or blend mode | [x] Done in #230. Tilting a layer isn't possible, because the renderer doesn't support it. |
| 8 | Mouse-driven effects (parallax, Cursor Ripple, X-Ray, Depth Parallax) never move in the preview | [x] Done in #224 |
| 9 | Zoom the preview with the scroll wheel, and drag to pan | [x] Done in #225 |
| 10 | Parallax depth per layer | [x] Done in #231 |
| 11 | Sound-reactive effects (Pulse, Shake) don't move in the preview | [x] Done in #223 |
| 12 | The editor's labels for which effects work are out of date | [x] Done in #228 |
| 13 | Particle settings beyond picking a preset | [x] Done in #233 |
| 14 | An applied wallpaper ignores the mouse under windows on Hyprland | [x] Done in #236 |
| 15 | Solid colour layer | [x] Done in #232 |
| 16 | Sound layer | [x] Done in #238 |
| 17 | Groups (move several layers together) | [x] Done in #239, with hiding in #235 and #242 |
| 18 | Composition layers (apply an effect to several layers at once) | [x] Done in #244 and #245. Known limits: clicking a layer inside a composition selects the composition, and its blend mode mixes with its own contents rather than with what's behind it. |
| 19 | More user setting types (dropdown, text box) | [x] Done in #237 and #241 |
| — | Scene gravity and wind | Left out on purpose; see [Decision: scene gravity and wind](#decision-scene-gravity-and-wind) |

Fixes made along the way: layer Y positions now match the renderer (#240), and the app warns when the renderer on your PATH is too old (#246).

## Keyframe animation and a timeline

The editor has no timeline or keyframe animation. Wallpaper Engine provides a curve editor for animating property channels ([editor-ui.md](editor-ui.md#scenescript-and-property-animations), "SceneScript and property animations").

The renderer already plays keyframes on image `origin`, `scale`, `angles`, `visible`, `alpha`, `color`, `parallaxDepth`, and on effect values, but not on `brightness` (`Render/Wallpapers/CScene.cpp:381-500, 541-563`; `Render/Objects/CImage.cpp:150-156`).

This is large because it needs a timeline and curve editor UI, per-channel keyframe editing and storage in the maker document, and playback/scrubbing controls in the preview.

## Painting masks

The editor has no brush tool for painting effect masks directly on the canvas. Wallpaper Engine exposes a closable brush panel with mode, size, opacity and hardness controls ([editor-ui.md](editor-ui.md#window-and-panels), table "Brush and overlays").

The renderer already draws mask textures on effects.

This is large because it needs an interactive canvas painting tool, stroke rasterization and undo history into mask image files, and brush overlays over the preview.

## 3D models and puppets

**Puppets work.** Add takes a compiled `.mdl` from the project folder it was made in, and brings the picture its material names. A puppet is a picture layer with a `puppet` (`packages/contracts/src/maker.ts`), so effects, blend modes and groups work on it. Its animations are read from the file (`src/main/utils/mdl.ts`); each has a speed, a strength, and whether it adds to the ones before it, which become scene.json's `animationlayers`. All 64 rigged puppets in the local Workshop library, versions 13 to 23, read the same as `dev/re/tools/mdl.py` reads them.

**3D models are partly there.** They get a layer kind of their own, drawn from a scene object's `model`, with a size and three rotations. What the renderer takes limits them (`Render/Objects/CModel.cpp`):

- Only files of version 17 or later with normals and tangents (formats `0xf` and `0x180000f`), and with several meshes only before version 21. It steps over neither other formats nor the fields version 21 added after each mesh. Of the 28 models in the Wallpaper Engine install, 2 pass. The app refuses the others, as it does a model with a shader of its own.
- They draw their rest pose, so a skinned one does not move.
- Nothing but the scene's Ambient colour lights them, as Create has no light layers.

Still open:

- Rigging: making a mesh, bones and animations for a picture. Only compiled files can be added, not the editor's `_puppet.json` source, an OBJ or FBX file, or a puppet inside a `scene.pkg`.
- IK and bone physics in the renderer. A puppet with IK plays its animations without it, because the reader stops at the IK records (`Render/Objects/PuppetModel.cpp:182-191`).
- `blendin`, `blendout` and `blendtime` of an animation, which the renderer doesn't read, and scrubbing.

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

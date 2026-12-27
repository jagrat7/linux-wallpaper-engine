# Editor parity gaps

Gaps between WallpaperX's Create page and Wallpaper Engine's own editor, plus features we deliberately leave out. Renderer paths are under `dev/re/renderer/src/WallpaperEngine/`.

## Checklist

The full list from the December 2026 parity review: open items first, then partly done, then done. Within each group, most important first. "Done" means merged into `create`.

| # | Gap | Status |
|---|---|---|
| 1 | Animation over time (keyframes) | [ ] Open, large; see [Keyframe animation and a timeline](#keyframe-animation-and-a-timeline) |
| 2 | 3D models and puppets | [ ] Open, large; see [3D models and puppets](#3d-models-and-puppets) |
| 3 | Scripts | [ ] Open, large; see [SceneScript](#scenescript) |
| 4 | More text options (several lines, background, padding) | [ ] Open, large; see [Text layout](#text-layout) |
| 5 | Tint's Hue, Saturation, Color and Luminosity modes ignore the low-quality setting in HDR scenes | [ ] Open, skipped: neither the app nor the renderer has a quality setting to read yet |
| 6 | Masks, or a second picture for effects that need one | [x] Picture inputs done in #229, which un-hides 8 effects. Refraction stays hidden. [x] Painting masks with a brush done; see [Painting masks](#painting-masks). |
| 7 | Rotate a layer, or change its opacity, tint, brightness or blend mode | [x] Done in #230, and tilting a picture (Tilt X, Tilt Y, Perspective) in #288, and rotating and tilting captions, solids, particles and groups in #297; both need a renderer release after 1.3.3. See [Layer tilt](renderer-fork.md#layer-tilt). |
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

Every texture slot whose shader annotation has `"mode": "opacitymask"` can be painted on the preview: opacity masks, Cursor Ripple's collision mask, Blend Gradient's gradient mask and the time offsets. The brush has the Paint, Erase and Smooth modes, amount, size, opacity and hardness, and a tint shows the mask over the preview. A stroke lands where the pointer is on a moved, scaled, rotated or zoomed picture.

Each stroke writes a new R8 texture to `materials/masks/<effect>_mask_<sha1>`, the folder and naming Wallpaper Engine uses, so the editor's undo only has to name the one before. Those no longer used are deleted at the project's first edit after the app starts. The PNG beside it is what the brush paints on next time. The preview restarts after a stroke, as it does after any change of texture.

Amount is the grey level Paint leaves, from 0 to 255, and the eyedropper (I) picks one up from the mask. Smooth blurs the mask under the brush, up to 5 pixels at full Amount, close to Wallpaper Engine's brush (`editorpaintbrush.frag`, `BLUR`: four samples spread over `10 × Amount / 255` pixels). While a mask is painted the preview plays without the scene's camera shake, so a stroke lands where the pointer is.

The brush also paints Wallpaper Engine's other three kinds (the catalog's `paint`), and saves each in the format its editor and installed Workshop scenes use:

| Kind | Slots | Format | What a stroke leaves |
| --- | --- | --- | --- |
| `flowmask` | Water Flow, Fire, Shake's direction | RG88 | `0.5 − 0.5 × strength × direction` in red (right) and green (down); 127 is still |
| `rgbmask` | Blend and Blend Gradient's blend textures | RGBA8888 | The picked colour |
| `depth` | Depth Parallax | R8 | The amount, on black |

A flow stroke moves the picture the way the brush goes. Fixed, Spin, Spread and Pinch follow the same shader and the stroke function in `wallpaperui.exe` (`0x1402a6ea0`), which also turns the direction over the last 20 texels. Two things differ: Erase is ours, as Wallpaper Engine paints with a strength of 0 instead, and a stroke that crosses itself stops at its opacity. Depth maps can't be generated: that needs Wallpaper Engine's Editor Extensions DLC.

Isolate Effect is left out because Wallpaper Engine 2.8.52 doesn't have it either: its button is commented out of the brush panel's template, and `togglePaintIsolateEffect` only logs the effect list.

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

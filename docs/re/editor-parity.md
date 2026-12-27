# Editor parity gaps

Gaps between WallpaperX's Create page and Wallpaper Engine's own editor, plus features we deliberately leave out. Renderer paths are under `dev/re/renderer/src/WallpaperEngine/`.

## Checklist

The full list from the December 2026 parity review: open items first, then partly done, then done. Within each group, most important first. "Done" means merged into `create`.

| # | Gap | Status |
|---|---|---|
| 1 | Animation over time (keyframes) | [ ] Open, large; see [Keyframe animation and a timeline](#keyframe-animation-and-a-timeline) |
| 2 | 3D models and puppets | [ ] Open, large; see [3D models and puppets](#3d-models-and-puppets) |
| 3 | Scripts | [ ] Open, large; see [SceneScript](#scenescript) |
| 4 | More text options (several lines, background, padding) | [x] Done in #281; styles on top of it; see [Text layout](#text-layout) for what is left |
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

A caption can have several rows, a wrap width, a row limit, horizontal and vertical alignment, a screen anchor and an opaque background with padding. The renderer lays them out by the rules of `wallpaper64.exe` 2.8.52 (`Render/Objects/TextLayout.cpp`, `Render/Objects/CText.cpp`):

| Field | What the engine does | Read from |
|---|---|---|
| `pointsize` | Pixels are `points × 300 / 72` whatever the canvas size, from 1 to 256 points. The editor's saved `size` in about 340 installed Workshop text layers agrees. | `FUN_1401ac4e0`, `FUN_1401a8bc0` |
| `size` | The measured size of the text, written by the editor. It is not a box to wrap in. | `FUN_1402549e0` |
| `limitwidth`, `maxwidth` | Wraps at the last blank before the limit, or inside a word wider than a row | `FUN_1401ac4e0` |
| `limitrows`, `maxrows`, `limituseellipsis` | Drops the rows past the limit, and ends the last one with `…` if asked | `FUN_1401ac4e0`, `FUN_1401ac430` |
| `opaquebackground`, `backgroundcolor`, `padding` | Fills a box `padding` pixels (at most 512) past the text on each side. Padding does nothing without the background or an effect, and never moves the text. | `FUN_140253d10`, `FUN_140253e50` |
| `anchor` | A *screen* anchor: moves the text by what the screen crops off the canvas, so it keeps its distance from that edge. `none` is the default. | `0x1402546a0` |

### Text styles

| Setting | What it does | Evidence |
|---|---|---|
| `spacing` | Pixels added after every glyph, and between rows | `FUN_1401ac4e0` |
| `blockalign` | "Justify text": shares what a wrapped row lacks to `maxwidth` over its blanks. The last row of a line keeps its width. | `FUN_1401ac4e0` |
| `msdf` | "Smooth font scaling": draws glyphs from distance fields of 32 pixels per em that reach 12 pixels past the glyph | `FUN_1401aa150`, `assets/shaders/font.frag` |
| `outline`, `outlinethickness` (4), `outlinecolor` | Font effect | `FUN_1401afc30`; defaults from `FUN_140252bc0` |
| `blur`, `blursize` (6) | Font effect | same |
| `dropshadow`, `dropshadowsize` (6), `dropshadowopacity` (1), `dropshadowcolor`, `dropshadowoffset` (4 4, right and down) | Font effect | same |

Font effects are part of the text object, not layer effects, and any of them turns the distance fields on. Their sizes are text pixels, limited to what a field holds: an outline to 5.1/32 em, less the blur, and the rest to 6/32 em. The renderer makes its fields with FreeType, as one channel at 64 pixels per em instead of three at 32.

### Effects on text

A text with effects or a blend mode is drawn into a layer of its own, `padding` pixels larger than the text on each side, and that layer goes through the same effect passes as a picture's (`FUN_140254d80`, `FUN_140253e50`). The layer starts as a see-through copy of what is behind the text (`composelayer_clearalpha.json`), or cleared to `backgroundcolor` with an opaque background (`FUN_140253d10`). Both the text into the layer and the layer into the scene use plain translucent blending (`0x140099eb0`, `0x140254660`), so half see-through text gets fainter once it has an effect.

Still missing, in the editor and the renderer: `backgroundbrightness`, which only HDR scenes use. The renderer does not kern. The editor has no switch for `msdf` alone, as it can't scale a caption.

## Decision: scene gravity and wind

We intentionally leave out the scene's `gravitydirection`, `gravitystrength`, `windenabled`, `winddirection` and `windstrength` options. Wallpaper Engine's editor still shows a Physics section for them, but Wallpaper Engine 2.8.52 stores these values and never reads them during playback:

- The five names are referenced only from the settings-registration function `FUN_140195850` (string references at `0x140197387`–`0x14019755d`).
- The two other functions touching those offsets use them as stack locals.
- No precomputed FNV-1a hash of any of the five names appears.
- The scripting typings (`IScene` in Wallpaper Engine's `ui/dist/monaco/autocomplete/lib.sceneScript.d.ts`) do not list them.
- The 141 surveyed scenes holding them use only plain values ([data/scene-frequency.json](data/scene-frequency.json)).

See [renderer-fork.md](renderer-fork.md#scene-general-options) ("Scene general options") for the original evidence.

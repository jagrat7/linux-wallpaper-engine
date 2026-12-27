# Editor parity gaps

Gaps between WallpaperX's Create page and Wallpaper Engine's own editor, plus features we deliberately leave out. Renderer paths are under `dev/re/renderer/src/WallpaperEngine/`.

## Checklist

The full list from the December 2026 parity review: open items first, then partly done, then done. Within each group, most important first. "Done" means merged into `create`.

| # | Gap | Status |
|---|---|---|
| 1 | Animation over time (keyframes) | [x] Property clocks, smooth loops, relative keys, links and events for every layer the canvas shows. See [Keyframe animation and a timeline](#keyframe-animation-and-a-timeline) |
| 2 | 3D models and puppets | [ ] Open, large; see [3D models and puppets](#3d-models-and-puppets) |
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

Open **Timeline** in Create and choose a channel. Add a diamond or edit Value to key the current frame. The first edit after frame zero also keys the original value at zero. Drag a diamond along the track to change its frame. Select one to move it by typing a frame, remove it, or adjust its incoming and outgoing easing. The desktop live preview supports scrubbing and playback. Each property has its own length, frame rate and mode (Loop, Mirror or Once). Its axes share those settings. Older tracks keep their scene clock until edited. The selected property sets the ruler. Scrubbing seeks the scene to that many seconds, and playback samples each property at the elapsed time, even after the selected loop restarts. Once stops playback at the selected property's end.

New animations loop over 60 frames at 30 fps. With a renderer advertising `wraploop`, Smooth loop is on by default. It eases from the last key back to the first, removing keys at or beyond the length. Without it the last value holds. [Position, rotation and scale](https://docs.wallpaperengine.io/en/scene/timeline/introduction.html) start relative. The Offset field adds to the property's base value. Switching Relative converts every axis without moving the animation.

Pictures support position, scale, rotation, opacity, tint, visibility, parallax depth (while camera parallax is on) and active effect values. Solids support position, tint, visibility and parallax depth. Moving a layer or group offsets its whole path. The eye hides a layer even when it has visibility keys. A user property binding takes precedence. Captions support position, size and color. Groups support position, scale and rotation, and the canvas shows, picks and drags their layers where the first frame puts them. Particles support position, scale, rotation, parallax depth and every number and color in their settings. Scrubbing changes the settings but does not rewind the particles. As in the editor's menu, a caption's words and font cannot be keyed. Caption color and particle position need a renderer that lists `layer-keyframes`. So does brightness. Cursor Ripple's settings can be keyed too, but its ripples build on the frames before, so scrubbing changes the settings while the ripples keep moving.

Choose an animated sibling under **Clock** to combine properties on one layer or effect. Editing timing through any member updates them all. Independent detaches a property and keeps the current timing. Each property keeps its own values, handles and Relative setting. The saved scene has reciprocal `parent` and `children` references by property key and the same timing on every member, as in the [editor](editor-ui.md#scenescript-and-property-animations).

**Events** name a frame of an animation. Type a name to add one at the current frame. When the animation passes it, the renderer calls [`animationEvent(event, value)`](https://docs.wallpaperengine.io/en/scene/scenescript/reference/event/animationEvent.html) in every script on the same layer, and what the function returns becomes that script's property. Linked properties keep their events on the parent. Events need a renderer that lists `animation-events`, and they do nothing until a script listens. The live preview samples values instead of running the animation, so events run only in the saved wallpaper. If several cycles pass in one frame, an event runs once.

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

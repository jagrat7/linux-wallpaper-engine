# Editor parity gaps

Gaps between WallpaperX's Create page and Wallpaper Engine's own editor, plus features we deliberately leave out. Renderer paths are under `dev/re/renderer/src/WallpaperEngine/`.

## Checklist

The full list from the December 2026 parity review: open items first, then partly done, then done. Within each group, most important first. "Done" means merged into `create`.

| # | Gap | Status |
|---|---|---|
| 1 | Animation over time (keyframes) | [x] Property clocks, smooth loops, relative keys, links and events for every layer the canvas shows. See [Keyframe animation and a timeline](#keyframe-animation-and-a-timeline) |
| 2 | 3D models and puppets | [x] Rigging, Photoshop files, cutting up pictures, and physics and morphs on 3D models. Adding puppets and picking their animations, and adding still 3D models, done in #280. Every 3D model format, moving models, IK, bone physics and fades done on top of it. Light layers too. So are models from scene packages, the editor's own puppets, OBJ and FBX. So are bones placed on a picture in Create. [ ] What is left is small; see [3D models and puppets](#3d-models-and-puppets). |
| 3 | Scripts | [x] Scripts on layers, groups, sounds, particles, effects and the scene, with their settings, test runs, errors, logs and autocomplete; see [SceneScript](#scenescript) |
| 4 | More text options (several lines, background, padding) | [x] Done in #281; styles on top of it; see [Text layout](#text-layout) for what is left |
| 5 | Tint's Hue, Saturation, Color and Luminosity modes ignore the low-quality setting in HDR scenes | [ ] Open, skipped: neither the app nor the renderer has a quality setting to read yet |
| 6 | Masks, or a second picture for effects that need one | [x] Picture inputs done in #229, which un-hides 8 effects. Refraction takes normal maps, stored as the RG88 its shader reads. [x] Painting masks with a brush done; see [Painting masks](#painting-masks). |
| 7 | Rotate a layer, or change its opacity, tint, brightness or blend mode | [x] Done in #230, and tilting a picture (Tilt X, Tilt Y, Perspective) in #288, and rotating and tilting captions, solids, particles and groups in #297; both need renderer 1.4.0. See [Layer tilt](renderer-fork.md#layer-tilt). |
| 8 | Mouse-driven effects (parallax, Cursor Ripple, X-Ray, Depth Parallax) never move in the preview | [x] Done in #224 |
| 9 | Zoom the preview with the scroll wheel, and drag to pan | [x] Done in #225 |
| 10 | Parallax depth per layer | [x] Done in #231 |
| 11 | Sound-reactive effects (Pulse, Shake) don't move in the preview | [x] Done in #223 |
| 12 | The editor's labels for which effects work are out of date | [x] Done in #228 |
| 13 | Particle settings beyond picking a preset | [x] Settings on top of a preset done in #233. Building a system from scratch or from any preset, with 2.9's new elements; see [Particle systems](#particle-systems) |
| 14 | An applied wallpaper ignores the mouse under windows on Hyprland | [x] Done in #236 |
| 15 | Solid colour layer | [x] Done in #232 |
| 16 | Sound layer | [x] Done in #238 |
| 17 | Groups (move several layers together) | [x] Done in #239, with hiding in #235 and #242 |
| 18 | Composition layers (apply an effect to several layers at once) | [x] Done in #244 and #245. Known limits: clicking a layer inside a composition selects the composition, and its blend mode mixes with its own contents rather than with what's behind it. |
| 19 | More user setting types (dropdown, text box) | [x] Done in #237 and #241 |
| 20 | Paths and path-following | [x] Create draws editable cubic paths, supports handles, reverse, close/open, path transforms, follower alignment, offset and progress animation, keys on its points, and bending pictures, solids and captions along it. A renderer that lists `paths` evaluates them itself; 1.4 receives baked position channels. Wallpaper Engine export keeps native path links. |
| 21 | Animated GIF and TGA imports | [x] GIFs are composited into a TEXS0003 sprite sheet and play in the live renderer. TGA files are decoded through three.js and imported as PNG pixels. |
| 22 | Flag template and native export | [x] New projects include a Flag template. File → Export for Wallpaper Engine writes an independent native project with no maker.json. |
| 23 | 3D scenes | [x] A 3D template, cameras and camera paths, lighting, state machines, sprites and materials; see [3D scenes](#3d-scenes). Workshop publishing is left out: since 2.9, uploads made outside Wallpaper Engine get the uploader banned. |
| 24 | Render a project to a video file (File → Render Video) | [x] MP4, WebM, GIF, AVI or a PNG sequence at an exact frame rate; see [Rendering to video](#rendering-to-video) |
| 25 | Open projects not made in Create | [x] A copy of an editor project or an installed Workshop scene opens as editable layers; see [Opened wallpapers](#opened-wallpapers) |
| 26 | Whole-screen layers | [x] Post-processing and full composition layers; see [Whole-screen layers](#whole-screen-layers) |
| 27 | Writing and importing effects | [x] An editor for an effect's shaders and materials, with its settings read from them; see [Effects of your own](#effects-of-your-own) |
| 28 | Light, reflections and native blending on pictures | [x] For pictures with a material of their own; see [Picture materials](#picture-materials). [ ] Puppets keep the material they came with |
| 29 | Quick Effects from the library | [x] 11 of the 12 presets; see [Quick effects and depth maps](#quick-effects-and-depth-maps). [ ] Reactive fog |
| 30 | Generated depth maps | [x] With the model in the user's own install |
| 31 | Every type of user setting, layout between them, conditions and translations, in Create and in the library | [x] See [User settings](#user-settings) |
| 32 | Your own fonts, videos as pictures, every way a sound layer plays, and album covers | [x] See [Media](#media). Album covers and the sound modes need a renderer that lists `scene-media` |
| — | Scene gravity and wind | Gravity moves ropes in the renderer; Create doesn't offer either. See [Decision: scene gravity and wind](#decision-scene-gravity-and-wind) |

Fixes made along the way: layer Y positions now match the renderer (#240), and the app warns when the renderer on your PATH is too old (#246).

## Paths, sprite sheets and native export

The **Path** asset adds a native path object. Its points use the same Auto, Mirror, Independent and Corner modes as Wallpaper Engine. The scene overlay edits positions and handles directly, while the inspector adds and removes points, reverses or closes the curve, and changes sampling quality. A picture, solid, caption, particle or group can follow a path when it has no parent or position script. Progress is the same 0–1 property channel used by the Global timeline. **Align to path** turns the layer along the tangent. Removing the animation leaves the follower at its first pose; detaching leaves that pose and removes only path-owned keys.

The follower's own position becomes its **Offset** from the path. As in Wallpaper Engine 2.9 the path carries what follows it like a group does, so turning or scaling the path turns and scales the follower too.

**Bend along path** lays a picture, solid or caption along the curve instead: at a fixed length, stretched from the start, or revealed. Captions can also place whole characters or words. Width, length, a soft end, and sliding in or out past an open path's ends are the same fields Wallpaper Engine saves. A layer inside a group and a puppet can't bend here.

**Animate path** keys the path's own points and handles. With the timeline open, dragging a point keys it at the playhead. All points of a path share one clock.

A renderer that lists `paths` under "Scene animation features" in `--help` evaluates all of this (`Render/Objects/PathCurve.cpp`, `CPath.cpp`, `PathStrip.cpp`), and Create saves the native fields for it. For an older one, saving still samples the follower's position and rotation into `scene.json`, along the shape the path starts with; bent layers are drawn flat there, and the inspector says so. A native export always has the native fields. `packages/maker-path` and the renderer follow the same rules, read from `wallpaper64.exe` 2.9.74:

| Rule | Read from |
|---|---|
| Handles of an automatic point | `FUN_140295890` |
| Curves split until flat enough for `pathquality` | `FUN_140295470`, `FUN_1402978a0` |
| Position and heading by distance; a closed path wraps, an open one stops at its ends | `FUN_140298070` |
| The stretch of path a bent layer covers | `FUN_140297f90` |
| Revealing with a soft end | `FUN_140249990` |
| Characters and words along a path | `FUN_1401c1040` |

A caption laid out by characters or words shows no effects or opaque background in our renderer.

Animated GIF imports use WebCodecs to composite each frame, then write one atlas with a `TEXS0003` frame table. The original frame durations remain in the texture. The editor marks the layer as a sprite sheet and the renderer's `SPRITESHEET` material combo plays it. TGA imports are decoded in the renderer process through three.js's `TGALoader` and stored as ordinary PNG/TEX pixels.

Create offers a Flag template that imports a still image and copies Wallpaper Engine's flag normal and cloth textures into the new project. **File → Export for Wallpaper Engine** copies a project into a fresh `wpx-*` folder, writes native `scene.json` and `project.json`, and omits `maker.json` so future Create saves cannot rewrite the exported wallpaper. It does not publish to Workshop.

## Rendering to video

**File → Render video** writes the saved project to a video file, off screen and at an exact frame rate. Length, frame rate, size, bitrate, format and loop blend can be set, and it can be cancelled.

What Wallpaper Engine 2.9.74 does, read from its install:

- The dialog (`editorexportmodal.html`, `EditorExportModalCtrl` in `ui/dist/scripts/scripts.js`) has a format, width, height, FPS, bitrate, duration and blend time. The defaults are the scene's size, 30 FPS, 8 Mbit/s, 5 s and 1 s. Ours are the same.
- **It writes no sound.** `ui_editor_export_modal_audio_hint` says so: "export a video without audio or interactive elements".
- Besides its Windows encoders it writes through the user's own `ffmpeg.exe` (`externalpathffmpeg`): H.264, H.265, VP8, VP9, GIF, three AVI pixel formats and PNG frames. `wallpaperui.dll` holds the arguments, such as `-c:v libx264 -pix_fmt yuv420p -b:v`.
- **The menu item is hidden in the released build.** `shouldHide` has `!isDebugRuntime`, so only its developers see it in 2.9.74. The dialog, its strings and the encoder all ship.

How ours works (`src/main/utils/maker-video.ts`):

- linux-wallpaperengine runs with `--headless --frame-stream` and `LWE_FIXEDSTEP=<1 / fps>`, which moves its clock by exactly one frame a frame. A slow machine takes longer and drops nothing. All releases since 1.2.0 have it, so no new renderer is needed. A renderer that does not log that it took the fixed clock is refused.
- The frames are piped to the `ffmpeg` on PATH, whose `-encoders` says which formats to offer. Without it the dialog says so. The video is built in a hidden folder beside the result and moved into place once it is complete.
- Blend renders that much longer: the video starts `blend` seconds in, and its end fades into the frames before its start. How Wallpaper Engine blends was not checked.

Limits: `g_Daytime`, the clock scripts read, and the clock a video texture plays by still follow real time.

## Opened wallpapers

Create opens a scene made elsewhere as a new project: a folder with a `scene.json`, or a Workshop item whose files are in a `scene.pkg`. The original is only read. `src/main/utils/maker-open.ts` copies its files, and `src/main/utils/maker-import.ts` reads the scene into a document with one layer for every object.

**Nothing Create doesn't know is lost.** `maker-source.json` keeps the wallpaper's own `scene.json` and `project.json`, and the document they were read as. A save generates the files twice, for that document and for the one being edited. What differs between the two is what the user changed, and only that is written over the original (`src/main/utils/maker-source.ts`). So:

- A document nobody edited gives back the same `scene.json`, field by field. `bun dev/maker/open-roundtrip.ts` checks this for every installed Workshop scene.
- Create can learn a new field without a migration. Older projects simply go on keeping it.
- A layer or effect names the original it stands for (`source`), so a duplicate takes the unknown data along.
- A project whose `maker-source.json` is gone refuses to save.

Layers of a kind Create has no settings for become `kept` layers, which can be hidden, moved, renamed, reordered or removed. Effects outside the catalog keep their own `effect.json` and can be hidden, reordered or removed. Each layer, effect and scene lists what can't be edited (`limits`), as sentences.

| In 158 installed scenes | Count |
|---|---|
| Layers, of which `kept` | 2,320, 20 (18 shapes, 2 cameras) |
| Effects, of which not in the catalog | 2,026, 559 |

Not editable yet: links from a user property to anything but visibility, opacity, a caption's text and color, effect values and scene options; keyframes with sloped handles; pictures an effect takes from a setting; settings that pick a file, folder, picture or shortcut; which path a layer follows; and which of a puppet's animations are on.

The copy's `project.json` drops `workshopid`, `workshopurl`, `visibility`, `approved` and `monetization`, as the copy is not that item. Its Workshop id, title and author stay in `maker.json`.

## Video and web projects

**New from template** makes a project from a video or an HTML file, as Wallpaper Engine's editor does. A video is copied alone and a page with its folder. `project.json` gets the type `video` or `web` and there is no `scene.json`; in `maker.json` the document has `media` and no layers. A page's settings are edited by key, name, type and starting value (`src/renderer/components/maker/web-properties.tsx`), and the page reads them through `wallpaperPropertyListener.applyUserProperties`. Installed video and web wallpapers open as copies too.

linux-wallpaperengine up to 1.4.0 crashes at a web page without a Workshop id, in Create and on the desktop, as its browser helper only knew the pages of the Workshop library. The fork's `parity/open-projects` registers the page being shown as well and lists `local-web` in its help. Without that, Create leaves out the preview and Apply for a page and says why.

Not there yet: settings that pick a file or folder, group headings and conditions, and an editor for the page's own files.

## Keyframe animation and a timeline

Open **Timeline** in Create and choose a channel. Add a diamond or edit Value to key the current frame. The first edit after frame zero also keys the original value at zero. Drag a diamond along the track to change its frame. Select one to move it by typing a frame, remove it, or adjust its incoming and outgoing easing. The desktop live preview supports scrubbing and playback. Each property has its own length, frame rate and mode (Loop, Mirror or Once). Its axes share those settings. Older tracks keep their scene clock until edited. The selected property sets the ruler. Scrubbing seeks the scene to that many seconds, and playback samples each property at the elapsed time, even after the selected loop restarts. Once stops playback at the selected property's end.

New animations loop over 60 frames at 30 fps. With a renderer advertising `wraploop`, Smooth loop is on by default. It eases from the last key back to the first, removing keys at or beyond the length. Without it the last value holds. [Position, rotation and scale](https://docs.wallpaperengine.io/en/scene/timeline/introduction.html) start relative. The Offset field adds to the property's base value. Switching Relative converts every axis without moving the animation.

Pictures support position, scale, rotation, opacity, tint, visibility, parallax depth (while camera parallax is on) and active effect values. Solids support position, tint, visibility and parallax depth. Moving a layer or group offsets its whole path. The eye hides a layer even when it has visibility keys. A user property binding takes precedence. Captions support position, size and color. Groups support position, scale and rotation, and the canvas shows, picks and drags their layers where the first frame puts them. Particles support position, scale, rotation, parallax depth, every number and color in their settings, and the control points of a system edited in Create. Scrubbing changes the settings but does not rewind the particles. As in the editor's menu, a caption's words and font cannot be keyed. Caption color and particle position need a renderer that lists `layer-keyframes`. So does brightness. Cursor Ripple's settings can be keyed too, but its ripples build on the frames before, so scrubbing changes the settings while the ripples keep moving.

Choose an animated sibling under **Clock** to combine properties on one layer or effect. Editing timing through any member updates them all. Independent detaches a property and keeps the current timing. Each property keeps its own values, handles and Relative setting. The saved scene has reciprocal `parent` and `children` references by property key and the same timing on every member, as in the [editor](editor-ui.md#scenescript-and-property-animations).

**Shared clocks** put properties of several layers on one animation. Pick **New shared clock** under Clock, then choose it on any other layer. Changing its length, rate or mode changes it for all of them. They are saved as the scene's `globalanimations`, as in 2.9, with a copy of the timing on each property for renderers that don't list `global-animations`. A smooth loop, Mirror and Once work as before, and **Time of day** goes through the frames once a day.

**All keyframes** shows every keyed channel of the layer in a row of its own. Click keys, Shift-click more or drag a box around them, then drag them all, remove them, or make them straight or smooth. They stop where one would leave its animation or land on a key that stays.

**Events** name a frame of an animation. Type a name to add one at the current frame. When the animation passes it, the renderer calls [`animationEvent(event, value)`](https://docs.wallpaperengine.io/en/scene/scenescript/reference/event/animationEvent.html) in every script on the same layer, and what the function returns becomes that script's property. Linked properties keep their events on the parent. Events need a renderer that lists `animation-events`, and they do nothing until a script listens. The live preview samples values instead of running the animation, so events run only in the saved wallpaper. If several cycles pass in one frame, an event runs once.

## Particle systems

**Add asset → Particle system** starts one from scratch, and **Edit particle system** opens any of the shipped presets. The inspector then edits the whole definition: the material (picture, sprite sheet, blending, refraction, lighting), the system's settings, its renderer, emitters, initializers, operators, eight control points and child systems, four levels deep. The preset's own files stay as they are, and **Back to the preset** drops the changes.

One table describes every element kind, `PARTICLE_ELEMENTS` in `packages/contracts/src/maker-particles.ts`: 49 kinds with each field's label, control, default and the condition it is shown under. The inspector, the files the app writes and the tests all read it, so a new kind is a new entry. Names, labels and defaults come from Wallpaper Engine 2.9.74's `wallpaper64.exe`, its editor's locale and descriptors, its shipped particle files and installed Workshop scenes. A test opens all shipped presets and fails when one holds an element the table lacks.

A system is kept in `maker.json` and written as `particles/wpx-<layer>.json` with its material beside it, children included. A project's own picture can be the particle texture. Its frames go into the picture's `.tex-json` as `spritesheetsequences`, the way Wallpaper Engine keeps them. Layer path, Layer image, Move along path and Force along path take their path or picture from another layer, saved as the object's `dependencies`.

The layer's settings stay keyable and scriptable. So do control points that don't follow the pointer: Wallpaper Engine has them as `controlpoint1` to `controlpoint7` in `instanceoverride`. An element's own fields can be neither in Wallpaper Engine.

Many elements need a renderer that lists `particle-elements` in `--help`. With an older one, Add leaves those out and the panel says so. Every setting shown is written to the particle file, because Wallpaper Engine and each renderer version fill in different defaults.

Left out, because they could not work in a scene Create makes:

| Wallpaper Engine has | Why not here |
| --- | --- |
| Soft particles (`SOFTBLENDING`) and depth offset | They compare a particle with the depth of 3D models. [Wallpaper Engine's documentation](https://docs.wallpaperengine.io/en/scene/particles/component/general.html) keeps them to 3D scenes, and Create makes 2D ones |
| Colliding with a 3D model or a puppet's hitboxes | Create's models have no hitboxes |
| `orientation: upright`, and fog | Only a 3D camera shows a difference |
| Alpha to coverage blending | Needs a multisampled target, which the renderer doesn't have |
| Update emission bitmap periodically | The renderer reads a picture layer's pixels once |
| Layer time as a remap input | The renderer has no clock per layer to read |

## Painting masks

Every texture slot whose shader annotation has `"mode": "opacitymask"` can be painted on the preview: opacity masks, Cursor Ripple's collision mask, Blend Gradient's gradient mask and the time offsets. The brush has the Paint, Erase and Smooth modes, amount, size, opacity and hardness, and a tint shows the mask over the preview. A stroke lands where the pointer is on a moved, scaled, rotated or zoomed picture.

Only pictures can be painted. The renderer stretches an effect's textures over a caption's text as its font measures it (`CText::drawLayer`), and the editor only estimates that box: with the bundled fonts at 50 points it is off by up to 43% in width and 27% in height. Another text or font also moves the letters out from under what was painted. Painting captions needs the renderer to report their boxes first, so there the brush and the depth map wand are hidden, and a slot takes a picture from a file.

Each stroke writes a new R8 texture to `materials/masks/<effect>_mask_<sha1>`, the folder and naming Wallpaper Engine uses, so the editor's undo only has to name the one before. Those no longer used are deleted at the project's first edit after the app starts. The PNG beside it is what the brush paints on next time. The preview restarts after a stroke, as it does after any change of texture.

Amount is the grey level Paint leaves, from 0 to 255, and the eyedropper (I) picks one up from the mask. Smooth blurs the mask under the brush, up to 5 pixels at full Amount, close to Wallpaper Engine's brush (`editorpaintbrush.frag`, `BLUR`: four samples spread over `10 × Amount / 255` pixels). While a mask is painted the preview plays without the scene's camera shake, so a stroke lands where the pointer is.

The brush also paints Wallpaper Engine's other three kinds (the catalog's `paint`), and saves each in the format its editor and installed Workshop scenes use:

| Kind | Slots | Format | What a stroke leaves |
| --- | --- | --- | --- |
| `flowmask` | Water Flow, Fire, Shake's direction | RG88 | `0.5 − 0.5 × strength × direction` in red (right) and green (down); 127 is still |
| `rgbmask` | Blend and Blend Gradient's blend textures | RGBA8888 | The picked colour |
| `depth` | Depth Parallax, Depth Shimmer | R8 | The amount, on black |

A flow stroke moves the picture the way the brush goes. Fixed, Spin, Spread and Pinch follow the same shader and the stroke function in `wallpaperui.exe` (`0x1402a6ea0`), which also turns the direction over the last 20 texels. Two things differ: Erase is ours, as Wallpaper Engine paints with a strength of 0 instead, and a stroke that crosses itself stops at its opacity. Depth maps can also be made from the picture; see [Quick effects and depth maps](#quick-effects-and-depth-maps).

Isolate Effect is left out because Wallpaper Engine 2.8.52 doesn't have it either: its button is commented out of the brush panel's template, and `togglePaintIsolateEffect` only logs the effect list.

## Whole-screen layers

**Post-processing** and **Full composition** cover everything, so their effects apply to all that is drawn below them. They are image objects of `models/util/fullscreenlayer.json` and `models/util/projectlayer.json`, and picture layers with `covers` in the document. The first follows the screen, whatever part of the canvas it shows, and the second the canvas, which painted masks need. Both are written at the canvas's centre and size with a parallax depth of `0 0`, like the 59 of them in the installed Workshop scenes. They can't be moved, take no clicks on the canvas, and hold no layers.

## Effects of your own

**Add effect → + → Write a new effect** starts from a copy of Wallpaper Engine's `_empty`, as its own editor does. **Edit a copy** on a shipped effect starts from that one. The editor holds the effect's `effect.json`, materials, shaders and includes. **Test** plays the wallpaper with the edited files from a temporary copy, and shader errors are marked at their lines. That needs a renderer that lists `shader-errors`.

`src/main/utils/effect-source.ts` reads what the shaders declare: uniforms with an annotation and `// [COMBO]` lines, the `#if`s they are in, and what a sampler is painted with. `scripts/maker-catalog.ts` uses the same reader for the shipped effects, so both get the same settings, which can be keyed, scripted and exposed. The definitions are kept in the document's `effects`.

**Import effects** lists the effects in the Workshop items Steam has downloaded, or in any folder, and copies one with the materials, shaders, includes and textures that come with it. Those get names of their own in the project, under `workshop/<item>/<name>/` or `effects/<name>/`, so no import writes over another or over an edited one. No asset item was installed to try this on; the layout is that of the effects inside installed scenes.

## Picture materials

**Material** on a picture sets the shader pictures are drawn with (`assets/shaders/genericimage4.frag`): lighting, reflection, a normal map, roughness, metal, specular tint, and glow. Wallpaper Engine packs the metal, roughness, reflection and glow maps in the channels of one texture. Create takes a painted or picked mask for each and puts them together when it saves (`joinChannels` in `src/main/utils/tex.ts`). A reflection needs a normal map to show, as in the shader.

**Blending** is the material's own `blending`, a blend state of the graphics card, and not the layer's blend mode. This is where 2.9 added subtractive, modulate 2×, negative tint, inverse multiply and modulated additive: they are not in `common_blending.h`, but in the table of material modes in `wallpaper64.exe` 2.9.74 (`0x1405de250`). The function at `0x140328ac0` makes the states, which the renderer copies:

| Mode | Source | Below | Operation |
| --- | --- | --- | --- |
| `screen` | 1 | 1 − source | add |
| `multiply` | below | 1 − source alpha | add |
| `subtractive` | source alpha | 1 | below − source |
| `exclusion` | 1 − below | 1 − source | add |
| `lighten`, `darken` | 1 | 1 | largest, smallest |
| `modulate2x` | below | source | add |
| `negativetint` | 1 − below | 1 − source alpha | add |
| `inversemultiply` | 0 | 1 − source | add |
| `modulatedadditive` | below | 1 | add |

They leave the alpha as it is, and need a renderer that lists `material-blending`.

## Quick effects and depth maps

A PNG or JPEG in the library has a **Quick effects** button. It makes a project beside the picture and shows Wallpaper Engine 2.9's presets (`assets/quickeffects/quickeffects.json`) next to a live preview, each with its own settings and ranges. **Continue in Create** opens the result as ordinary layers and effects. The button goes once a project holds anything the presets did not put there, as they make its layers anew. Settings a user property can drive are also in the wallpaper's own settings; particle settings are only in the dialog.

What differs from Wallpaper Engine:

- Reactive fog is missing. It is a fluid simulation run by a script on a mesh made from the depth map.
- Cloud motion moves the sky with the effect of that name. Wallpaper Engine cuts the sky out, fills in what was in front of it with a third model, and scrolls that.
- Snow and rain fall in front of the picture. Wallpaper Engine collides them with a mesh made from the depth map, and tilts the rain.

Depth, water and sky are worked out on the user's computer with the models in Wallpaper Engine's `assets/datasets` (Depth Anything V2 Small and EfficientViT on ADE20K), run by `onnxruntime-web` in a worker. Nothing is downloaded or sent. The runtime adds a 15 MB WebAssembly file to the app. A depth map takes about 3 seconds and 500 MB of memory, which is freed after. How Wallpaper Engine smooths and grows its maps was not read from its binary; Create grows what is near by 0.5% of the longer side.

## 3D models and puppets

**Puppets work.** Add takes a compiled `.mdl` from the project folder it was made in, or one inside a `scene.pkg` (`src/main/utils/pkg.ts`), or the `_puppet.json` Wallpaper Engine's editor saves, which the app compiles itself (`packages/puppet/`). It brings the picture its material names, and the material as it is: its shader, combos, values and other pictures. A puppet is a picture layer with a `puppet` (`packages/contracts/src/maker.ts`), so effects, blend modes and groups work on it. Its animations are read from the file (`src/main/utils/mdl.ts`); each has a speed, a strength, and whether it adds to the ones before it, which become scene.json's `animationlayers`. All 64 rigged puppets in the local Workshop library, versions 13 to 23, read the same as `dev/re/tools/mdl.py` reads them.

**3D models work.** They get a layer kind of their own, drawn from a scene object's `model`, with a size, three rotations and the animations in the file. The renderer reads versions 4 to 26, several meshes, and meshes without normals or tangents, which it works out itself (`Render/Objects/PuppetModel.cpp`, one reader for puppets and models). A shader the model's project has comes along with the files it includes. The app asks the renderer about a file with `--check-model`; a renderer without that option (1.3.3 and before) only gets the models it could already draw. All 28 models in the Wallpaper Engine install are read, and 26 can be added; the other two name files their projects don't have.

**Bones move as in `wallpaper64.exe` 2.8.52**, whose steps the renderer follows in the puppet's plane:

- Springs, rigid drag and gravity (`FUN_1401fa060`, settings read by `FUN_140261cd0`). The tip of a bone stays behind as the bone moves, which turns it by up to `900 × dt` units' worth a frame; stiffness pulls it back, friction slows it, and `lamin`, `lamax`, `ltmax` and `tm` limit it. A puppet that moves across the scene drags its bones too.
- Joint limits (`ikce`) keep the angle between two bones of a chain within `ikrminl` and `ikrmaxl`. Ropes (`ikm`) are chains of weights: friction `(tf / 100)²`, the scene's gravity times each weight, and ten rounds that keep the distances, give or take `ikse`.
- Ties between bones pull a bone towards where another took it, wholly or only its place, by an amount each motion sets.
- Shapes, opacity, drawing order, clipping masks and attachments. A bone's opacity counts for the ones that hang on it too.
- 3D models swing in space with the same settings, and blend their morphs.
- IK (`FUN_14026d9b0`): FABRIK in ten rounds. A controller of kind 0 is the target, one of kind 1 the side the joints bend to, and the last bone takes the target's angle.
- `blendin`, `blendout` and `blendtime` (`FUN_140268950`): linear, over at most half the clip. A clip that repeats fades in once, but out at every end.

**Lights are layers** of a kind of their own: scene.json's `lpoint`, `lspot`, `ldirectional` and `ltube`, with a colour, a strength, a reach and what each shape has besides. They light 3D models only: a picture takes light in Wallpaper Engine when its material turns `LIGHTING` on, which Create doesn't offer. Shadows, light in the air and projected pictures are under [3D scenes](#3d-scenes).

**OBJ and FBX files become 3D models** (`src/main/utils/model-scene.ts`). three.js reads them, and `src/main/utils/mdl-writer.ts` writes the `.mdl`: version 19 for one that stands still, which every version of the renderer draws, and 23 for one with bones. An FBX brings its bones and animations, sampled 30 times a second. Each material gets its picture (PNG, JPEG or TGA, beside the file or inside it) or its plain colour. three.js 0.183 misreads turns whose X, Y and Z have different keys, which is how Blender writes them, so `src/main/utils/fbx-keys.ts` evens them out first.

**A picture can be rigged in Create**, in two ways. "Add bones" (`src/main/utils/skeleton.ts`) drags bones onto it and gives each a swing. "Make a puppet" opens the puppet editor (`src/renderer/components/maker/puppet/`), which also goes on from those bones, and opens puppets the Wallpaper Engine editor saved. It has a step for each part of the work:

| Step | What it does |
|---|---|
| Mesh | Makes a mesh from the picture's outline, and moves, adds, joins, cuts off and removes points |
| Bones | Places bones, what they hang on, springs, IK chains and ropes, joint limits, and ties to other bones |
| Weights | Paints which bone moves what, or shares it out again |
| Motions | Several motions, each with keys for moving, turning, scaling, fading and ordering bones, for targets, ties, shapes and drawings, and their curves |
| Pose | Puts the parts of a character sheet together |
| Shapes | Blend shapes, and what blends to them |
| Drawings | Drawings that take each other's place (puppet appearances, new in 2.9) |
| Masks | Clipping masks, painted |
| Points | Attachments, which a layer's **Moves with** then follows. Its own position keys don't play while it does |

It works on the `_puppet.json` itself (`packages/contracts/src/puppet.ts`), so fields it doesn't know stay in the file, and saves it beside the `.mdl` it compiles (`packages/puppet/`). The compiler was checked against `resourcecompiler64.exe` 2.9.74: key curves, softness, chains, limits, ties, controllers, shapes and opacity come out the same to three decimals ([formats/puppet-source.md](formats/puppet-source.md#what-29-compiles)). Drawings, masks, shapes and points need a renderer that lists `puppet-rigs` in its help; with an older one the editor leaves those steps out, and a puppet's masks are not drawn.

**Photoshop files** (`src/main/utils/psd.ts`) become one picture, a layer for each of theirs, or a puppet. The puppet follows Wallpaper Engine 2.9's convention: a top-level `Rig` group holds a group for each joint, one inside the other; `Artwork` holds a joint's drawing, `Appearances` its alternatives, and a painted layer whose name starts with `joint` marks where it turns. **Update from Photoshop file** reads the file again: layers keep their effects and place, puppets their motions, and the page says what changed. Shapes, masks, painted weights and changes to the mesh or pose can't be carried over, and it says so. A picture that was made a puppet in Create is left as it is.

**Cut up** takes parts out of a picture, as layers or as a puppet (`src/renderer/lib/cutout/`), and fills in what was behind them. Clicks and boxes are answered by the models that come with Wallpaper Engine 2.9, read from the user's own install and run on this computer: `sam2.1_hiera_tiny` picks and `inpainting_lama_2025jan` fills. Neither leaves the computer. Without them, parts are painted or lassoed and the background is filled in with the colours around it. The first pick takes about ten seconds and the fill about twenty, as the app's page is not isolated and so runs them on one thread. Character sheets are made as in Wallpaper Engine's Character Sheet Creation: limb by limb, each with what it hangs on and what it turns around. Under the limb in front, a part is painted on in its own colours rather than by the model.

Holding an animation on one frame is for looking at a pose in Create's preview. Scenes have no field for it, so it is not saved in scene.json.

Still open:

- Wind on ropes. Wallpaper Engine 2.9 adds the scene's wind to them, but how was not found, so ropes hang still in it.
- The outline and the handles of a puppet made from a character sheet are the sheet's size, not the character's.

## 3D scenes

**File → New → 3D scene** starts from a cube on a floor with a light and a camera. It is ours: Wallpaper Engine 2.9 builds its own template in code (`USE_TEMPLATE_3D` in `wallpaperui.dll`) and ships no files for it. A 3D scene has `orthogonalprojection: null`, and every layer has a `place` in `maker.json`: position, rotation and scale on three axes, in scene units with Y up.

| In the view | What it does |
|---|---|
| Right-drag, with W A S D Q E | Looks around and flies. The wheel then sets the speed, as in Wallpaper Engine |
| Alt-drag, middle-drag, wheel | Circles what is looked at, slides, goes nearer |
| Move, Rotate, Scale | Handles along the scene's axes or the layer's own |

The renderer draws the scene and the editor only its outlines and handles over it, from the same view. Layers go in groups, and groups in groups. Particles do not, as the renderer draws them apart from their group.

**Cameras** (`CameraSequence.cpp`) follow the [2.9 documentation](https://docs.wallpaperengine.io/en/scene/models/camera.html): the topmost visible one has the view; its paths play at random or in order, repeat or not, and can switch the camera off at the end. A path is written to `scripts/camera_paths_<id>.json` with the channels `center`, `eye`, `up`, `fov` and `zoom` beside shared `options`, as `wallpaper64.exe` 2.9.74 reads it (`0x1402508d0`). The older form with timed `transforms` (`0x14018e0ef`), which the installed default projects use, plays too. Between its timestamps we go straight; how Wallpaper Engine eases there was not read.

**Lighting.** The shaders and their light functions come from the install. What they leave to the engine is `Render/SceneLighting.cpp` and the generated `LightingV1`:

| Feature | Here |
|---|---|
| Lights | 32 of each shape at once (was 4). Wallpaper Engine sorts its lights into clusters, which changes speed and not the picture |
| Shadows | Points, spots and directionals. Softer with the distance to what casts them (PCSS), up to 12 texels, as the shader's third quality has it |
| Ambient occlusion | Our own horizon-based pass, read by the materials' own `SCENESSAO` code |
| Light in the air | Points, spots and directionals, with shadows, by the formula of `volumetricsfront.frag` |
| Projected pictures | One spot light at a time, as in Wallpaper Engine |
| Fog | Distance and height, which the renderer already drew |

`--lighting-quality low|medium|high|ultra` sets how much work these may take. Wallpaper Engine keeps the same choice in its Performance settings; the app has no setting for it yet.

**Motion of 3D models** (`MotionPlayer.cpp`): state machines, blends by one or two values, synchronization markers and root motion, by the [2.9 documentation](https://docs.wallpaperengine.io/en/scene/models/statemachines.html). Scripts have `requestTarget`, `getTarget`, `getState`, `getAvailableTargetRequests` and the four blend parameter functions on `thisLayer.getAnimationLayer(…)`, and get a state's events in `animationEvent`.

**Materials** offer the options annotated in `generic4.vert` and `generic4.frag`, and how pictures repeat, mirror or stop, as flags in the `.tex` (bits 7 to 10, read from `resourcecompiler64.exe` `0x14006c140`). The file as it came stays beside the changed one as `.original`. Vertex colours are `a_Color4u`, bit 0x8000000 of a mesh's format.

**Sprites** use `billboard4` and the fields of `wallpaper64.exe`'s sprite (`0x1402861b0`). How much of one shows is measured against the models' depth.

Still open:

- State machines, blends, markers and the root bone are saved beside the model as `lwemotion`. Wallpaper Engine keeps them inside the `.mdl` (section `MDLA0007`), so an export plays the plain animation instead, and those a model file brings are not read. No installed Workshop scene has any to check a reader against.
- Easing curves, random transitions and root motion follow the documentation, not a comparison with Wallpaper Engine on Windows.
- Reflections: the material option is not offered.
- A camera path on a global timeline or the time of day.

## SceneScript

**Create → Scripts** lists every property that takes a script: those of layers, groups, sounds and particles, active effects and whether they are shown, and the scene options. **Test scripts** plays the draft from a temporary copy of the project, with its own `localStorage`. Its console lists errors and `console.log` output, each linked to its property. Nothing is saved until **Save scripts**, which is one undo step. Clearing a script detaches it.

The code field is CodeMirror, loaded with the dialog. Its completions follow the types in Wallpaper Engine's own `ui/dist/monaco/autocomplete/lib.sceneScript.d.ts`, read from the user's install because the file carries no licence to ship it (`src/renderer/components/maker/scene-script-api.ts`). Without that file only JavaScript's own names are completed. It suggests the whole Wallpaper Engine API; [what the renderer runs of it](#what-the-renderer-runs) is listed below, and a test reports the rest as errors.

A test also reports what a script declares with `createScriptProperties`, and the editor shows a control for each value. Changing one restarts a running test. Only changed values are saved. The button beside a value shows it in the wallpaper's settings: a user property then drives it, saved as `{ user, value }` in `scriptproperties`.

Scripts are kept in `maker.json` and written to `scene.json` as `{ value, script, scriptproperties }`, next to a user binding if the property has one (`src/main/utils/maker-scripts.ts`).

The renderer runs scripts in `Scripting/ScriptEngine.cpp`. On v1.3.3 and older, scripts on effects, brightness, groups, sounds and scene options do nothing, and script settings and `console.log` output do not reach the editor.

### What the renderer runs

A renderer that lists `scene-script` has the API of Wallpaper Engine 2.9.74's `lib.sceneScript.d.ts`, as far as it applies to what it draws. The script side is `Scripting/resources/scene-api.js`, and `SceneBridge.cpp` reaches the scene for it. Older renderers have a layer's own properties, `size` and `getTextureAnimation`.

| Part | Runs | Doesn't |
|---|---|---|
| Layers | Lasting objects that keep a script's own fields; every property the renderer reads, `getParent`, `setParent`, `getChildren`, `getTransformMatrix`, `rotateObjectSpace`, `lookAt` and its variants | Attachments of puppets. `perspective` and `copybackground` can't be changed |
| `thisScene` | `getLayer`, `getLayerByID`, `enumerateLayers`, `getLayerIndex`, `sortLayer`, `createLayer`, `duplicateLayer`, `destroyLayer`, `getInitialLayerConfig`, `getAnimation`, all scene options including HDR and HDR bloom | |
| Camera | `getCameraTransforms`, `setCameraTransforms` with zoom, in 2D and 3D. Camera layers show the scene from their place, zoom and `fov`; `getActiveCamera`, `setActiveCamera`, and `cameraEvent` when one takes over or stops | Camera paths, the list of moves inside a camera layer. The two installed scenes with a camera layer have none |
| Effects | `getEffect`, `getEffectCount`, `getMaterial`, shader values the scene doesn't set, `visible` | `executeMaterialFunction` |
| Animations | `getAnimation` on layers, materials and the scene; play, pause, stop, rate, frame, events | |
| Animation layers | Puppets and 3D models: reading, `createAnimationLayer`, `playSingleAnimation`, `destroyAnimationLayer`, ended callbacks | State machines, blend parameters, blend shapes, bones |
| Textures | `getTextureAnimation` with rate, stop and join; `getVideoTexture` | |
| Sound, particles | play, pause, stop, `isPlaying` | `emitParticles` |
| `engine` | `animate`, timers, `registerAsset`, `userProperties`, `screenResolution`, `canvasSize`, device checks, audio buffers (mono), `openUserShortcut` | |
| `localStorage` | Both locations, with the 100,000-byte limit | Each location is kept once per wallpaper, not per screen |
| Modules | `WEMath`, `WEColor`, `WEVector`, checked against Wallpaper Engine's own files | |
| Events | `init`, `update`, `destroy`, `resizeScreen`, `applyUserProperties`, `applyGeneralSettings`, cursor events through `solid` and `disablepropagation`, `animationEvent`, `cameraEvent` for a camera that starts or stops, media events | `cameraEvent` for paths |

Media colours come from the cover's most common colours. Wallpaper Engine's own way of picking them wasn't read, so they can differ from its.

A script names files as they were in its own asset. Publishing moves the files of a Workshop asset to `models/workshop/<id>/`, so names that aren't found are looked for where the files of the script's layer are.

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

Wallpaper Engine 2.9 shapes text with HarfBuzz (`FUN_1401bd2f0`), and the renderer takes the kerning between characters from it. Characters are still placed one by one, so ligatures and scripts whose letters join are not shaped. `backgroundbrightness` multiplies the background's colour in HDR scenes only (`FUN_140288bf0`); the renderer reads it, from scripts too, and the editor has no field for it. The editor has no switch for `msdf` alone, as it can't scale a caption.

## User settings

**Create → User properties** lists the settings people get, in order. **Add setting** offers every type Wallpaper Engine 2.9 has for a scene. `file` and `directory` are for web wallpapers, so they are not offered there, but the library shows them.

| Setting | `project.json` | In the library |
|---|---|---|
| Picture or video | `scenetexture` | Picks a file, which the renderer crops to the layer |
| Shortcut | `usershortcut` | Picks an app, file, folder, website or command. Only what the user assigns ever opens: the renderer ignores one a wallpaper or a preset holds, and a script can open one per click |
| File, folder | `file`, `directory` | Picks one. A page gets a file's path URL-encoded, and a folder's files one at a time or all at once, by its fetch mode |
| Group, group end | `group`, `groupend` | Folds what is between them |
| Title, description | `title`, `text` with `alerttype` | Markdown (bold, italic, strikethrough, links) as text. HTML is never rendered: older wallpapers' tags are dropped |
| Image | `image` in `assets/`, `alignment`, `url` | At most 1000 × 1000 pixels and 1 MB |
| Divider | `divider` with `style`, `color` or `hue` | All 22 styles are read. They are drawn as eight looks, not copies of Wallpaper Engine's |

Any of them can have a `condition`. It is read by a small parser with the operators Wallpaper Engine allows, never run as code, and one it cannot read is ignored (`src/renderer/lib/property-condition.ts`). String methods, `.length` and indexes, which Wallpaper Engine's parser also takes, are not read. No installed wallpaper uses them.

**Translations** edits the texts in any of Wallpaper Engine's 38 languages, takes its own phrases where it has one, and copies and pastes all languages in its format. They are written to `general.localization` under `user_...` tokens. The library shows the system's language, then English.

Still open:

- A web page is told what is in a folder when the wallpaper starts or the folder changes, not when a file is added to it later.
- `applyGeneralSettings`, which tells scripts the user's language.

## Media

- **Fonts.** A caption's **Import font** copies a TTF or OTF into the project's `fonts/` folder. `maker.json` lists them, so every caption can use them.
- **Videos.** An MP4 becomes a picture layer, and effects work on it. The texture is the MP4 file itself behind a `.tex` header with flag `0x20` ([tex.md](formats/tex.md)). Create writes it as `TEXB0003`, which Wallpaper Engine 2.8 and every linux-wallpaperengine play. Version 1.4.0 and older cannot play the `TEXB0004` ones newer Workshop wallpapers have. Video textures have no sound, as in Wallpaper Engine.
- **Sounds.** A layer holds several files and plays one of them, picked at random, each time. It loops, plays once, or plays again after a random pause between `mintime` and `maxtime` seconds. It can start silent and wait for a script's `play()`, and a mono file can come from where the layer is. The rules are those in [Wallpaper Engine's guide](https://docs.wallpaperengine.io/en/scene/assets/sound.html). How fast a sound fades with distance is our reading of `attenuation` and `mindistance` as the usual inverse law, not checked against Wallpaper Engine. Older renderers play every file at once, from the start.
- **What a picture shows.** A picture, a solid color or an effect's picture slot can show the cover of the music playing or the one before it (`{ name: "$mediaThumbnail", type: "system" }`), a picture setting (its key), or the icon of a shortcut setting (`{ name, type: "usershortcut" }`). It is written to `usertextures`, beside the slot's own texture, which shows while there is nothing else. A solid color then takes the place of Wallpaper Engine's Solid Placeholder. The **Album cover** and **Song** presets come ready made.

**Mute in editor** is left out, since Create's preview never plays sound.

## Decision: scene gravity and wind

Create leaves out the scene's `gravitydirection`, `gravitystrength`, `windenabled`, `winddirection` and `windstrength` options. We first took them for unused, as in Wallpaper Engine 2.8.52 only the function that registers settings names them. Decompiling 2.9's rope physics showed otherwise: ropes (`ikm`) fall by gravity's direction times its strength, and wind pushes them. Nothing else reads the five.

The renderer now applies gravity to ropes, so scenes that set it look right. Create doesn't offer it because a rope's weights set how it hangs, and none of the 141 surveyed scenes that hold these options changes them from a script. Wind is not played; its formula was not found.

See [renderer-fork.md](renderer-fork.md#scene-general-options) ("Scene general options") for the original evidence.

# Editor parity gaps

Gaps between WallpaperX's Create page and Wallpaper Engine's own editor, plus features we deliberately leave out. Renderer paths are under `dev/re/renderer/src/WallpaperEngine/`.

## Checklist

The full list from the December 2026 parity review: open items first, then partly done, then done. Within each group, most important first. "Done" means merged into `create`.

| # | Gap | Status |
|---|---|---|
| 1 | Animation over time (keyframes) | [x] Property clocks, smooth loops, relative keys, links and events for every layer the canvas shows. See [Keyframe animation and a timeline](#keyframe-animation-and-a-timeline) |
| 2 | 3D models and puppets | [x] Adding puppets and picking their animations, and adding still 3D models, done in #280. Every 3D model format, moving models, IK, bone physics and fades done on top of it. Light layers too. So are models from scene packages, the editor's own puppets, OBJ and FBX. So are bones placed on a picture in Create. [ ] What is left is small; see [3D models and puppets](#3d-models-and-puppets). |
| 3 | Scripts | [x] Scripts on layers, groups, sounds, particles, effects and the scene, with their settings, test runs, errors, logs and autocomplete; see [SceneScript](#scenescript) |
| 4 | More text options (several lines, background, padding) | [x] Done in #281; styles on top of it; see [Text layout](#text-layout) for what is left |
| 5 | Tint's Hue, Saturation, Color and Luminosity modes ignore the low-quality setting in HDR scenes | [ ] Open, skipped: neither the app nor the renderer has a quality setting to read yet |
| 6 | Masks, or a second picture for effects that need one | [x] Picture inputs done in #229, which un-hides 8 effects. Refraction stays hidden. [x] Painting masks with a brush done; see [Painting masks](#painting-masks). |
| 7 | Rotate a layer, or change its opacity, tint, brightness or blend mode | [x] Done in #230, and tilting a picture (Tilt X, Tilt Y, Perspective) in #288, and rotating and tilting captions, solids, particles and groups in #297; both need renderer 1.4.0. See [Layer tilt](renderer-fork.md#layer-tilt). |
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
| 20 | Paths and path-following | [x] Create draws editable cubic paths, supports handles, reverse, close/open, path transforms, follower alignment, offset and progress animation, keys on its points, and bending pictures, solids and captions along it. A renderer that lists `paths` evaluates them itself; 1.4 receives baked position channels. Wallpaper Engine export keeps native path links. |
| 21 | Animated GIF and TGA imports | [x] GIFs are composited into a TEXS0003 sprite sheet and play in the live renderer. TGA files are decoded through three.js and imported as PNG pixels. |
| 22 | Flag template and native export | [x] New projects include a Flag template. File → Export for Wallpaper Engine writes an independent native project with no maker.json. |
| 23 | Steam 3D and Workshop templates | [ ] Open. Create imports OBJ, FBX, scene.pkg, puppets and compiled models, though it does not clone Steam's 3D starter wizard or Workshop publishing flow. |
| — | Scene gravity and wind | Left out on purpose; see [Decision: scene gravity and wind](#decision-scene-gravity-and-wind) |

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

## Keyframe animation and a timeline

Open **Timeline** in Create and choose a channel. Add a diamond or edit Value to key the current frame. The first edit after frame zero also keys the original value at zero. Drag a diamond along the track to change its frame. Select one to move it by typing a frame, remove it, or adjust its incoming and outgoing easing. The desktop live preview supports scrubbing and playback. Each property has its own length, frame rate and mode (Loop, Mirror or Once). Its axes share those settings. Older tracks keep their scene clock until edited. The selected property sets the ruler. Scrubbing seeks the scene to that many seconds, and playback samples each property at the elapsed time, even after the selected loop restarts. Once stops playback at the selected property's end.

New animations loop over 60 frames at 30 fps. With a renderer advertising `wraploop`, Smooth loop is on by default. It eases from the last key back to the first, removing keys at or beyond the length. Without it the last value holds. [Position, rotation and scale](https://docs.wallpaperengine.io/en/scene/timeline/introduction.html) start relative. The Offset field adds to the property's base value. Switching Relative converts every axis without moving the animation.

Pictures support position, scale, rotation, opacity, tint, visibility, parallax depth (while camera parallax is on) and active effect values. Solids support position, tint, visibility and parallax depth. Moving a layer or group offsets its whole path. The eye hides a layer even when it has visibility keys. A user property binding takes precedence. Captions support position, size and color. Groups support position, scale and rotation, and the canvas shows, picks and drags their layers where the first frame puts them. Particles support position, scale, rotation, parallax depth and every number and color in their settings. Scrubbing changes the settings but does not rewind the particles. As in the editor's menu, a caption's words and font cannot be keyed. Caption color and particle position need a renderer that lists `layer-keyframes`. So does brightness. Cursor Ripple's settings can be keyed too, but its ripples build on the frames before, so scrubbing changes the settings while the ripples keep moving.

Choose an animated sibling under **Clock** to combine properties on one layer or effect. Editing timing through any member updates them all. Independent detaches a property and keeps the current timing. Each property keeps its own values, handles and Relative setting. The saved scene has reciprocal `parent` and `children` references by property key and the same timing on every member, as in the [editor](editor-ui.md#scenescript-and-property-animations).

**Shared clocks** put properties of several layers on one animation. Pick **New shared clock** under Clock, then choose it on any other layer. Changing its length, rate or mode changes it for all of them. They are saved as the scene's `globalanimations`, as in 2.9, with a copy of the timing on each property for renderers that don't list `global-animations`. A smooth loop, Mirror and Once work as before, and **Time of day** goes through the frames once a day.

**All keyframes** shows every keyed channel of the layer in a row of its own. Click keys, Shift-click more or drag a box around them, then drag them all, remove them, or make them straight or smooth. They stop where one would leave its animation or land on a key that stays.

**Events** name a frame of an animation. Type a name to add one at the current frame. When the animation passes it, the renderer calls [`animationEvent(event, value)`](https://docs.wallpaperengine.io/en/scene/scenescript/reference/event/animationEvent.html) in every script on the same layer, and what the function returns becomes that script's property. Linked properties keep their events on the parent. Events need a renderer that lists `animation-events`, and they do nothing until a script listens. The live preview samples values instead of running the animation, so events run only in the saved wallpaper. If several cycles pass in one frame, an event runs once.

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

**Puppets work.** Add takes a compiled `.mdl` from the project folder it was made in, or one inside a `scene.pkg` (`src/main/utils/pkg.ts`), or the `_puppet.json` Wallpaper Engine's editor saves, which the app compiles itself (`src/main/utils/puppet-source.ts`). It brings the picture its material names, and the material as it is: its shader, combos, values and other pictures. A puppet is a picture layer with a `puppet` (`packages/contracts/src/maker.ts`), so effects, blend modes and groups work on it. Its animations are read from the file (`src/main/utils/mdl.ts`); each has a speed, a strength, and whether it adds to the ones before it, which become scene.json's `animationlayers`. All 64 rigged puppets in the local Workshop library, versions 13 to 23, read the same as `dev/re/tools/mdl.py` reads them.

**3D models work.** They get a layer kind of their own, drawn from a scene object's `model`, with a size, three rotations and the animations in the file. The renderer reads versions 4 to 26, several meshes, and meshes without normals or tangents, which it works out itself (`Render/Objects/PuppetModel.cpp`, one reader for puppets and models). A shader the model's project has comes along with the files it includes. The app asks the renderer about a file with `--check-model`; a renderer without that option (1.3.3 and before) only gets the models it could already draw. All 28 models in the Wallpaper Engine install are read, and 26 can be added; the other two name files their projects don't have.

**Bones move as in `wallpaper64.exe` 2.8.52**, whose steps the renderer follows in the puppet's plane:

- Springs, rigid drag and gravity (`FUN_1401fa060`, settings read by `FUN_140261cd0`). The tip of a bone stays behind as the bone moves, which turns it by up to `900 × dt` units' worth a frame; stiffness pulls it back, friction slows it, and `lamin`, `lamax`, `ltmax` and `tm` limit it. A puppet that moves across the scene drags its bones too.
- IK (`FUN_14026d9b0`): FABRIK in ten rounds. A controller of kind 0 is the target, one of kind 1 the side the joints bend to, and the last bone takes the target's angle.
- `blendin`, `blendout` and `blendtime` (`FUN_140268950`): linear, over at most half the clip. A clip that repeats fades in once, but out at every end.

**Lights are layers** of a kind of their own: scene.json's `lpoint`, `lspot`, `ldirectional` and `ltube`, with a colour, a strength, a reach and what each shape has besides. `general.lightconfig` counts them, as Wallpaper Engine picks its shaders by it. They light 3D models only: a picture takes light in Wallpaper Engine when its material turns `LIGHTING` on, which Create doesn't offer. Shadows, volumetric light and light cookies are left out.

**OBJ and FBX files become 3D models** (`src/main/utils/model-scene.ts`). three.js reads them, and `src/main/utils/mdl-writer.ts` writes the `.mdl`: version 19 for one that stands still, which every version of the renderer draws, and 23 for one with bones. An FBX brings its bones and animations, sampled 30 times a second. Each material gets its picture (PNG, JPEG or TGA, beside the file or inside it) or its plain colour. three.js 0.183 misreads turns whose X, Y and Z have different keys, which is how Blender writes them, so `src/main/utils/fbx-keys.ts` evens them out first.

**A picture can be rigged in Create** (`src/main/utils/skeleton.ts`). Bones are dragged onto it; the app lays a grid over the picture, lets each bone move what is within its reach, less towards the edge, and writes a puppet with one motion in which every bone swings by its own angle, count and delay. A bone can also spring or hang, with Wallpaper Engine's own settings for those. This is a simpler tool than Wallpaper Engine's puppet editor, whose output it shares.

Holding an animation on one frame is for looking at a pose in Create's preview. Scenes have no field for it, so it is not saved in scene.json.

Still open:

- In rigging: drawing the mesh and painting weights by hand, keyframes per bone, several motions, and IK.
- Joint limits (`ikce`), ropes (`ikm`) and rules that tie one bone to another. No puppet at hand has them; the renderer steps over them.
- In a puppet the editor saved: blend shapes, clipping masks, controllers, IK sets, attachments, and the curves of its keys, which are followed in straight lines.
- Bone physics on 3D models, morphs, and bone opacity.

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

## Decision: scene gravity and wind

We intentionally leave out the scene's `gravitydirection`, `gravitystrength`, `windenabled`, `winddirection` and `windstrength` options. Wallpaper Engine's editor still shows a Physics section for them, but Wallpaper Engine 2.8.52 stores these values and never reads them during playback:

- The five names are referenced only from the settings-registration function `FUN_140195850` (string references at `0x140197387`–`0x14019755d`).
- The two other functions touching those offsets use them as stack locals.
- No precomputed FNV-1a hash of any of the five names appears.
- The scripting typings (`IScene` in Wallpaper Engine's `ui/dist/monaco/autocomplete/lib.sceneScript.d.ts`) do not list them.
- The 141 surveyed scenes holding them use only plain values ([data/scene-frequency.json](data/scene-frequency.json)).

See [renderer-fork.md](renderer-fork.md#scene-general-options) ("Scene general options") for the original evidence.

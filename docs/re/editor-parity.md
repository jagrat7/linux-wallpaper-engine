# Editor parity gaps

Gaps between WallpaperX's Create page and Wallpaper Engine's own editor, plus features we deliberately leave out. Renderer paths are under `dev/re/renderer/src/WallpaperEngine/`.

## Checklist

The full list from the December 2026 parity review: open items first, then partly done, then done. Within each group, most important first. "Done" means merged into `create`.

| # | Gap | Status |
|---|---|---|
| 1 | Animation over time (keyframes) | [ ] Open, large; see [Keyframe animation and a timeline](#keyframe-animation-and-a-timeline) |
| 2 | 3D models and puppets | [x] Adding puppets and picking their animations, and adding still 3D models, done in #280. Every 3D model format, moving models, IK, bone physics and fades done on top of it. Light layers too. So are models from scene packages, the editor's own puppets, OBJ and FBX. So are bones placed on a picture in Create. [ ] What is left is small; see [3D models and puppets](#3d-models-and-puppets). |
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

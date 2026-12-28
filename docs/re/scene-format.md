# Wallpaper Engine scene JSON

A loose scene that plays in Linux Wallpaper Engine consists of `project.json`, a scene JSON file, and the assets reached from its layers. A static image adds one model JSON, one material JSON, and one `.tex`. The renderer can reuse core assets from the Steam installation and read Workshop archives mounted alongside the loose project files.

These notes cover the Wallpaper Engine 2.8.52 installation on this machine. Renderer requirements and source references target the installed Arch build `r627.b016d7d1-1` ([upstream revision](https://github.com/Almamu/linux-wallpaperengine/tree/b016d7d1fdcf4e5fd2f9c9fa420a8aaa07fee02d)). The corpus shows what was serialized. The renderer's parser and the screenshot tests establish a narrower set of playback guarantees.

## Corpus and counts

| Source | Project manifests | Scene documents |
| --- | ---: | ---: |
| Workshop | 182 | 159 |
| Default projects | 18 | 16 |
| Editor templates | 2 | 2 |
| Local editor projects | 1 | 1 |
| Global effect previews | 45 | 45 |
| Global preset previews | 74 | 74 |
| Other global scenes and particle element previews | 51 | 53 |
| **Total** | **373** | **350** |

The survey read 159 Workshop packages, including two named `gifscene.pkg`. It also counted 780 model-related JSON files, 3,221 material files, 974 effect definitions including copies, and 907 particle definitions. It scanned every loose JSON file under the configured installation's project and asset roots. For Workshop video and web entries it read the manifests. Asset preview copies count separately because they are separate serialized files. The lone `myprojects` example was an empty project, so most authored-layer examples come from Workshop releases and the bundled projects.

[scene-frequency.json](data/scene-frequency.json) gives every observed field path, occurrence count by value shape, selected discriminator and enum values, and document totals by source. It uses slash-separated escaped keys, `[]` for individual array elements, `*` for dynamic property keys, and `@movement`-style paths for particle component fields grouped by their `name`. Paths under arrays count elements, so their counts can exceed the number of documents. A missing field has no count, while an explicit `null` has its own count. Numeric strings are still strings. For example `"1 1 1"` has shape `numeric string (3)`.

The corpus parsed completely with a permissive fallback for 36 JSON files with comments or trailing commas. The generator emits strict JSON. The archive survey observed 19 PKGV versions and one file name repeated in an archive. The custom unpacker takes the first entry for that path, as the renderer does. The tested package layout is a little-endian uint32 header length, the header bytes such as `PKGV0024`, and a uint32 entry count. Each entry contains a uint32 name length, the UTF-8 path, a uint32 offset relative to the end of the entry table, and a uint32 byte count. [Package adapter](https://github.com/Almamu/linux-wallpaperengine/blob/b016d7d1fdcf4e5fd2f9c9fa420a8aaa07fee02d/src/WallpaperEngine/FileSystem/Adapters/Package.cpp#L14-L38)

```sh
python3 -I dev/re/tools/survey_scene_json.py
python3 -I dev/re/tools/catalog_scene_effects.py
python3 -I dev/re/tools/scene_pkg.py /path/to/scene.pkg --extract-to dev/re/out/unpacked
```

Both survey commands accept `--installation` and `--output`. The corpus script also accepts `--workshop`. The unpacker lists the table when run without `--extract-to` and refuses to overwrite extracted paths.

## Project manifest

The Linux parser requires string `title`, string `type`, and the main `file` reference. Emit all three for loose scenes. The renderer lowercases `type` and recognizes `scene`, `video`, and `web`. The filename can be `scene.json`, `gifscene.json`, or another path such as `audiophile.json`. Optional launch fields include `workshopid` and `general`. The tested samples omit all publication fields. [ProjectParser](https://github.com/Almamu/linux-wallpaperengine/blob/b016d7d1fdcf4e5fd2f9c9fa420a8aaa07fee02d/src/WallpaperEngine/Data/Parsers/ProjectParser.cpp#L14-L62)

| Field | Count | On-disk shape and role |
| --- | ---: | --- |
| `file` | 371 | Main file path relative to the project root |
| `title` | 371 | Display title |
| `type` | 332 | String. 284 `scene`, 25 `Scene`, 20 `video`, 1 `Video`, 2 `web` |
| `general` | 360 | Object with `properties` in all 360. Audio/video flags described below |
| `version` | 252 | Integer project metadata. Values span 0 to 31, with 0 in 176 manifests |
| `preview` | 200 | Preview path, commonly an image or animated GIF |
| `tags` | 184 | Array of strings used in listing metadata |
| `contentrating` | 180 | String, `Everyone` throughout this corpus |
| `description` | 142 | String, including 12 empty descriptions |
| `ratingsex`, `ratingviolence` | 131 each | String content rating details |
| `visibility` | 109 | `public` 106, `private` 1, `friends` 1, `unlisted` 1 |
| `workshopid` | 89 | 85 decimal strings and 4 integers. Prefer a decimal string to preserve large Steam IDs |
| `workshopurl` | 80 | String URL |
| `approved` | 39 | Boolean, always `true` in the corpus |
| `official` | 18 | Boolean, always `true` in the corpus |
| `authorsteamid` | 11 | Decimal string |
| `templateoptions` | 5 | Array of editor replacement instructions |
| `timestamp` | 3 | Integer. Units and consumers were unverified |
| `monetization` | 3 | Boolean, always `false` in the corpus |
| `dependency`, `preset` | 2 each | Parent Workshop ID string and a property-value map on preset entries |
| `snapshotformat`, `snapshotoverlay` | 2 each | Integer and empty string respectively, on the two preset entries |
| `templatewizardshownonce` | 2 | Boolean, `true` in the corpus |

Of 41 manifests without `type`, 34 are asset previews, five are local, template, or legacy bundled projects, and two are Workshop presets. The presets also omit `file` and resolve their underlying wallpaper through `dependency` in the editor's format. Treat an editor source project, a preview stub, and a Workshop preset as separate import cases.

`general.supportsaudioprocessing` is `true` in 68 manifests. `supportsvideo` is `true` in 16, each alongside integer `supportsvideoflags`. The six `templateoptions` entries are all `replacetexture` and have string `name`, `description`, and `destination`. Optional fields include source or guidance strings `last` and `guide`, booleans `configured`, `adjustprojection` and `animated`, `parameters.animatedonly`, and `options[]` with `key`, `label`, `texture`, `type`, `value`, `min`, and `max` for template controls.

### User properties

`general.properties` is a map keyed by the authored property ID. Within an entry, `text` is a label or a localization key. `order` and `index` are ordering metadata. A string `condition` in a property descriptor controls whether the editor shows the setting. The independent condition inside a scene field's `user` binding selects a value from a combo. `schemecolor` is a common reserved property ID. [Designer user property documentation](https://docs.wallpaperengine.io/en/scene/userproperties/overview.html)

| Property `type` | Count | Payload |
| --- | ---: | --- |
| `color` | 485 | `value` is an RGB vector string. Two entries include `shadername` |
| `bool` | 416 | Boolean `value` in 415 cases, string in one |
| `slider` | 164 | Number `value`, `min`, and `max`. One recorded `value` is a numeric string. Other controls include `step`, `precision`, `fraction`, and `editable` |
| `combo` | 43 | String `value` plus `options[]` of `{label, value}`. Thirty defaults and 110 option values are strings containing a number. Linux also accepts numeric combo values |
| `text` | 43 | Display row. `value` is absent in eight cases, false in 34, and empty in one |
| `textinput` | 34 | User-editable string `value` |
| `group` | 31 | Control grouping with a label and an empty `value` |
| `scenetexture` | 4 | Replacement texture property. All four defaults are empty strings |
| Missing | 11 | Group-like descriptors with labels and ordering fields |

The Linux parser also recognizes `file`, `directory`, and `usershortcut` with zero examples in this installation. It skips `group` and missing-type entries during property construction. [PropertyParser](https://github.com/Almamu/linux-wallpaperengine/blob/b016d7d1fdcf4e5fd2f9c9fa420a8aaa07fee02d/src/WallpaperEngine/Data/Parsers/PropertyParser.cpp#L7-L50)

```json
{
  "title": "Image with an option",
  "type": "scene",
  "file": "scene.json",
  "general": {
    "properties": {
      "show_image": { "type": "bool", "text": "Show image", "value": true },
      "scheme": {
        "type": "combo",
        "text": "Scheme",
        "value": "0",
        "options": [{ "label": "Original", "value": "0" }, { "label": "Warm", "value": "1" }]
      }
    }
  }
}
```

## Scene root and camera

`general` and `objects` occur in all 350 scenes. The top-level `camera` occurs in 348 and `version` in 233, with integer versions 0, 1, 3, 4, and 5. A normal 2D scene for the Linux renderer needs that top-level `camera`, its three vector strings `center`, `eye`, and `up`, and an `orthogonalprojection` under `general` with integer `width` and `height`. The renderer also accepts `{"auto": true}` for auto projection. The camera block contains `paths` (array of string paths) in six source scenes. Some 3D scenes omit the projection or serialize it as `null`. The local empty editor project omits `camera`. Use explicit 2D projection and camera values for generated scenes. [WallpaperParser](https://github.com/Almamu/linux-wallpaperengine/blob/b016d7d1fdcf4e5fd2f9c9fa420a8aaa07fee02d/src/WallpaperEngine/Data/Parsers/WallpaperParser.cpp#L24-L79)

| `general` fields | Count | Shape and use |
| --- | ---: | --- |
| `orthogonalprojection` | 343 | 337 explicit dimensions, two auto projections, four nulls |
| `clearcolor` | 350 | RGB vector string |
| `ambientcolor`, `skylightcolor` | 345 each | RGB vector strings |
| `clearenabled` | 299 | True in 247, null in 52 |
| `bloom` | 348 | 314 false, 24 true, 10 user bindings |
| `bloomstrength`, `bloomthreshold` | 335 each | Numbers, nullable values, or bindings. The strength also has script wrappers |
| `hdr`, `bloomhdrthreshold`, `bloomhdrfeather`, `bloomhdrscatter`, `bloomhdrstrength` | 232 each, except strength 233 | HDR toggle and numeric settings. The installed Linux parser implements the earlier bloom fields |
| `bloomhdriterations`, `bloomtint` | 223, 182 | Integer and RGB vector string respectively |
| `camerafade`, `camerapreview` | 262, 334 | Booleans |
| `cameraparallax`, `cameraparallaxamount`, `cameraparallaxdelay`, `cameraparallaxmouseinfluence` | 334 each | Toggle, strength, delay and mouse influence. Some are user bindings |
| `camerashake`, `camerashakeamplitude`, `camerashakeroughness`, `camerashakespeed` | 334 each | Toggle and numeric controls. Some are user bindings |
| `fov`, `nearz`, `farz`, `perspectiveoverridefov`, `zoom` | 249, 247, 247, 175, 237 | Numeric camera controls, with bindings and scripts on `zoom`. Linux reads `fov`, `nearz`, and `farz` from `camera` and uses defaults 50, 0, and 1000 when absent there |
| `gravitydirection`, `gravitystrength`, `winddirection`, `windstrength`, `windenabled` | 141 each | Three-component direction strings, numeric strengths, and boolean wind toggle |
| `norecompile`, `spritesheetrefreshsync`, `transparentsorting` | 16, 5, 4 | Boolean serialized flags |
| `lightconfig`, `supportsaudioprocessing` | 2 each | Light counts `point` and optional `pointshadow`, and boolean audio flag respectively |

### Value encodings

- Literal booleans and numbers use JSON primitives. Most vectors use space-separated strings. `origin`, `scale`, and `angles` are usually three-component strings. `origin` is in canvas pixels with Y counted up from the bottom edge, for images, text and particles alike: in headless renders with the fork at `692001ab`, a solid, a caption and a particle emitter at Y 80 all draw 80 pixels above the bottom of a 360-pixel canvas. A child's `origin` is relative to its parent's. Image `size` and `parallaxDepth` use two components. `general.clearcolor` and user `color` properties use unit-range RGB. Particle initializer `colorrandom.min` and `.max` use RGB components in 0–255 in the bundled examples. Type the destination field before decoding a string.
- Scalar and vector fields can be wrapped with `value` as their fallback. A `user` string selects the project property by ID. A `user` object holds `name` and a string `condition` matching a combo value. Among 1,280 layer visibility fields, 654 were literal booleans, 545 carried `value` and `user`, 67 carried `value` and `script`, and 14 carried both modifiers. Of the 559 `user` bindings, 127 were conditional objects. [UserSettingParser](https://github.com/Almamu/linux-wallpaperengine/blob/b016d7d1fdcf4e5fd2f9c9fa420a8aaa07fee02d/src/WallpaperEngine/Data/Parsers/UserSettingParser.cpp#L11-L53)
- Scripts frequently live inline in `script` as SceneScript text with an exported `update(value)` function. `scriptproperties` is a map of configured values, including nested user bindings. Equivalent scene fields can hold a script and a user binding together. The Linux parser reads both and attaches a script source and settings to the value. Evaluation depends on whether the renderer registers that field as scriptable. [DynamicValueParser](https://github.com/Almamu/linux-wallpaperengine/blob/b016d7d1fdcf4e5fd2f9c9fa420a8aaa07fee02d/src/WallpaperEngine/Data/Parsers/DynamicValueParser.cpp) · [SceneScript overview](https://docs.wallpaperengine.io/en/scene/scenescript/introduction.html)
- Timeline wrappers use `{value, animation}`. `animation.c0`, `.c1` and `.c2` are component curves. Their keys include integer `frame`, numeric `value`, `back` and `front` tangent objects with `enabled`, `magic`, `x`, and `y`, and booleans `lockangle`, `locklength`. `animation.options` includes `fps`, `length`, `mode` (observed `loop`, `single`), and optional `wraploop`, `startpaused`, `smoothing`, `name`, `parent`, `children`, and `events`. `relative: true` accompanies offset curves. The dynamic value parser reads the fallback without evaluating these timeline curves. The exact handle units and cross-timeline synchronization rules remain unverified.
- Puppet `animationlayers[]` is a separate structure on 63 objects, with 102 layer entries. It selects an `animation` index and carries `id`, `name`, `rate`, `blend`, `visible`, `additive`, and sometimes `blendin`, `blendout`, and `blendtime`. Linux parses a subset including `id`, `animation`, `rate`, `blend`, and `visible`. [ObjectParser](https://github.com/Almamu/linux-wallpaperengine/blob/b016d7d1fdcf4e5fd2f9c9fa420a8aaa07fee02d/src/WallpaperEngine/Data/Parsers/ObjectParser.cpp#L265-L291)

```json
{
  "visible": { "value": true, "user": "show_image" },
  "alpha": { "value": 1, "script": "export function update(value) { return value; }" },
  "brightness": { "value": 1, "user": { "name": "scheme", "condition": "1" } }
}
```

The conditional shape is especially useful for boolean visibility. For portable numeric controls, use a straight slider binding. An abridged timeline matching the corpus structure is below.

```json
{
  "alpha": {
    "value": 1,
    "animation": {
      "c0": [
        {
          "frame": 0,
          "value": 1,
          "back": { "enabled": true, "magic": true, "x": -1, "y": 0 },
          "front": { "enabled": true, "magic": true, "x": 1, "y": 0 },
          "lockangle": true,
          "locklength": true
        }
      ],
      "options": { "fps": 30, "length": 60, "mode": "loop", "wraploop": true }
    }
  }
}
```

## Layers and references

The `objects` array is flat. The marker key usually determines a layer's role. Several older records carry other marker keys set to `null`. For example a light with `"particle": null` is an authored light, while the Linux dispatch order checks presence of `particle` before `light`. Emit only the relevant marker on new objects.

| Marker | Count | Fields and behavior |
| --- | ---: | --- |
| `image` | 1,104 | Model JSON path. Typical fields include `origin`, `size`, `alignment`, `scale`, `angles`, `alpha`, `brightness`, `color`, `colorBlendMode`, `parallaxDepth`, `visible`, `effects`, and `animationlayers`. Editor flags include `clampuvs`, `copybackground`, `castshadow`, `perspective`, `solid`, and `locktransforms`. `instance` can supply per-layer texture slots. `config.passthrough` was true in 45 images |
| `particle` | 1,027 | Particle definition path in the observed files. Linux also reads an inline definition. `instanceoverride` supplies values for this layer. `particlesrc` and `attachment` also occur |
| `text` | 351 | String or dynamic text, with `font`, `pointsize`, `size`, `padding`, `horizontalalign`, `verticalalign`, plus optional `color`, `alpha`, `anchor`, `blockalign`, `spacing`, `opaquebackground`, `backgroundcolor`, `backgroundbrightness`, `limitrows`, `maxrows`, `limitwidth`, `maxwidth`, `limituseellipsis`, and `effects`. Rare fields include the `dropshadow*` family and `msdf`. Linux implements a subset of the layout and styling fields |
| `sound` | 75 | Array of audio paths plus `playbackmode` (64 `loop`, 6 `single`, 5 `random`), `volume`, `mintime`, `maxtime`, `muteineditor`, and usually `startsilent`. Linux's sound data parser reads the path array and mode |
| `model` | 30 | Standalone 3D model marker, typically referencing a `.mdl`. Transform fields and occasional `reflected` or `skin`. This is separate from the model JSON passed under `image`. Standalone model rendering is outside this renderer's dispatch |
| `shape` | 21 | `quad` in the corpus, often with light-shaft effects. Linux treats these as unsupported volumetric objects |
| `light` | 9 | Six `point` and three `lpoint`. Fields include `color`, `intensity`, `radius`, transforms, and optional shadow/cascade or volumetric parameters. Standalone lights lack a light renderer in this revision |
| `camera` | 2 | `default` camera layer with transform, `fov` and either `path` or `zoom`. Distinct from the root camera block |
| `sprite` | 1 | Legacy material path in `ricepod`, with transforms |
| No recognized marker | 15 | Transform or parent nodes, eight with `solid: true`. No literal `group` or `composition` marker was observed |

Image variants select their role with a utility model path. The corpus has 81 references to `models/util/composelayer*.json`, 61 to `models/util/fullscreenlayer.json`, five to `models/util/projectlayer.json`, and 126 to `models/util/solidlayer*.json`. The global compose and fullscreen models set `passthrough: true`. Fullscreen also sets `fullscreen: true`, which gives the object projection-sized geometry and centers it. The renderer copies prior scene content for effect passes on passthrough layers and skips drawing a bare passthrough layer. [ObjectParser](https://github.com/Almamu/linux-wallpaperengine/blob/b016d7d1fdcf4e5fd2f9c9fa420a8aaa07fee02d/src/WallpaperEngine/Data/Parsers/ObjectParser.cpp#L20-L94) · [CImage](https://github.com/Almamu/linux-wallpaperengine/blob/b016d7d1fdcf4e5fd2f9c9fa420a8aaa07fee02d/src/WallpaperEngine/Render/Objects/CImage.cpp)

Use a unique positive integer `id` and a string `name` per generated object. The corpus had 2,635 objects, 2,625 with integer IDs and zero duplicate or nonpositive object IDs within a scene. The smallest ID was 1 in only eight scenes and 2 in only three, with gaps in 171 scenes and out-of-order IDs in 127. IDs are references and remain stable across a reorder. Allocate a fresh integer for each new object and preserve existing IDs. The exact Windows editor allocation policy remains unverified.

`parent` is a scalar object ID and links transforms. The Linux image renderer resolves position, scale, and Z rotation through the parent chain; our fork resolves all three axes. `dependencies` is an array of object IDs. The renderer follows dependencies before constructing objects and building draw order, then follows the scene's array order for the rest. The survey found 315 `parent` and 49 dependency references, all resolving inside their scenes. Use acyclic links and retain `objects` order for layering. `visible` is a per-layer setting and defaults true in Linux. Exact editor behavior for `disablepropagation` and inherited visibility across layer kinds remains unverified. [CScene](https://github.com/Almamu/linux-wallpaperengine/blob/b016d7d1fdcf4e5fd2f9c9fa420a8aaa07fee02d/src/WallpaperEngine/Render/Wallpapers/CScene.cpp#L182-L295) · [Image parent transforms](https://github.com/Almamu/linux-wallpaperengine/blob/b016d7d1fdcf4e5fd2f9c9fa420a8aaa07fee02d/src/WallpaperEngine/Render/Objects/CImage.cpp#L115-L156)

## Model, material, and effect chain

```text
project.json  file -> scene.json
scene object  image -> models/background.json
image model  material -> materials/background.json
material pass  shader -> shaders/genericimage2.vert and .frag
material pass  textures[0] -> materials/background.tex
layer effect  file -> effects/pulse/effect.json
effect pass  material -> materials/effects/pulse.json
```

### Models

Of 780 model-related JSON documents, 764 have string `material`, 731 set `autosize: true`, 112 contain vector-string `cropoffset`, 67 specify a `puppet` path, 22 each have integer `width` and `height`, and 19 set `nopadding`. Specialized keys include `fullscreen` (2), `solidlayer` (7), `passthrough` (4), `projectlayer` (1), `instanced` (5), `normals` (12), `tangentspace` (9), `seconduvchannel` (6), and `skins` (3). The directory also contains companion metadata with `passes` and files associated with 3D models. A simple `material` pointer satisfies the Linux image model parser. For the tested image sample, the texture supplies dimensions when the layer omits `size`. [ModelParser](https://github.com/Almamu/linux-wallpaperengine/blob/b016d7d1fdcf4e5fd2f9c9fa420a8aaa07fee02d/src/WallpaperEngine/Data/Parsers/ModelParser.cpp#L12-L34)

```json
{ "material": "materials/background.json" }
```

### Materials and overrides

All 3,221 material files have `passes`, with 3,221 shader-bearing passes across the corpus. A pass requires string `shader`. `blending` is `normal`, `translucent`, or `additive` (3,159 passes). `cullmode` is `nocull` or `normal` (3,145). `depthtest` (3,167) and `depthwrite` (3,177) take `enabled` or `disabled`. The Linux defaults are `normal`, `nocull`, and disabled depth test and write. Rarer material fields include `alphawriting`, `usershadervalues`, and legacy names `culling`, `depthtesting`, and `depthwriting`. [MaterialParser](https://github.com/Almamu/linux-wallpaperengine/blob/b016d7d1fdcf4e5fd2f9c9fa420a8aaa07fee02d/src/WallpaperEngine/Data/Parsers/MaterialParser.cpp#L22-L121)

- `textures[]` is an indexed sampler array. Each string is a texture stem or renderer target. `null` preserves the next slot's index and lets input bindings or defaults supply this slot. Linux's texture parser also extracts `name` from an object slot. `usertextures[]` contains objects such as `{name, type}` to refer to user-configurable textures. [TextureParser](https://github.com/Almamu/linux-wallpaperengine/blob/b016d7d1fdcf4e5fd2f9c9fa420a8aaa07fee02d/src/WallpaperEngine/Data/Parsers/TextureParser.cpp#L125-L153)
- `combos` is a map of option or preprocessor names to integers. `constantshadervalues` maps material parameter IDs from shader annotations to literals or dynamic values. The renderer applies shader defaults, then material constants, then instance override constants. [CPass](https://github.com/Almamu/linux-wallpaperengine/blob/b016d7d1fdcf4e5fd2f9c9fa420a8aaa07fee02d/src/WallpaperEngine/Render/Objects/Effects/CPass.cpp#L971-L1002)
- Each layer `effects[]` entry requires `file`, with optional `id`, `name`, `visible`, and `passes`. The corpus has 2,165 effect instances, every one with `file` and `passes`. `id` and `name` each appear 2,051 times, `visible` 2,105, `username` 54, and effect-level `combos` twice. Per-pass overrides hold `id` (2,797), `combos` (813), `constantshadervalues` (2,657), `textures` (1,316), and `usertextures` (42). The installed renderer advances the override array once per material-bearing effect pass and skips command passes. Empty override objects can preserve positions. [Effect instances and overrides](https://github.com/Almamu/linux-wallpaperengine/blob/b016d7d1fdcf4e5fd2f9c9fa420a8aaa07fee02d/src/WallpaperEngine/Data/Parsers/ObjectParser.cpp#L193-L264) · [Image effect application](https://github.com/Almamu/linux-wallpaperengine/blob/b016d7d1fdcf4e5fd2f9c9fa420a8aaa07fee02d/src/WallpaperEngine/Render/Objects/CImage.cpp#L657-L716)

```json
{
  "effects": [
    {
      "file": "effects/waterripple/effect.json",
      "passes": [{ "constantshadervalues": { "ripplestrength": 0.25 } }]
    },
    {
      "file": "effects/pulse/effect.json",
      "passes": [{ "constantshadervalues": { "tintlow": "0.2 0.4 1", "tinthigh": "1 0.5 0.2" } }]
    }
  ]
}
```

### Effect definitions

All 974 `effect.json` documents have an array of `passes`, string `group`, and array of path strings `dependencies`. Other fields are `name` (973), `description` (862), `version` (886), `replacementkey` (851), `preview` (836), `fbos` (163), `gizmos` (137), `performance` (127), `editable` (95), and `functions` (3). Localization keys and plain strings both occur in titles and descriptions. Typical groups include `animate`, `blur`, `colorize`, `distort`, and `interactive`.

- A material pass points to `material` (1,518 occurrences). It can write to `target` and `bind[]` sampler inputs by `{index, name}`, where `name` may be `previous` or a named render target. A command pass uses `command` (`copy` or `swap`) plus `source` and `target` (18 command passes). The installed image renderer implements command-only `copy` and skips `swap`.
- `fbos[]` declares intermediate render targets by `name`, with `format`, optional `scale`, `unique`, and newer options including `fit`, `clear`, `width`, `height`, `uvs`, and `conditions`. The installed parser reads `name`, `format`, `scale`, and `unique`. Advanced conditional passes, binds, gizmos and effect functions need separate renderer tests.
- `assets/effects/<id>/effect.json` is the authoring template. `passes[].material` and `dependencies` are project-root paths as deployed. Export places the effect definition at `effects/<id>/effect.json` and flattens the template's `materials/` and `shaders/` subtrees into the project's corresponding directories. Fonts, core shader includes, and shared textures may come from global assets. [EffectParser](https://github.com/Almamu/linux-wallpaperengine/blob/b016d7d1fdcf4e5fd2f9c9fa420a8aaa07fee02d/src/WallpaperEngine/Data/Parsers/EffectParser.cpp)

### Path resolution

The installed renderer looks at its virtual filesystem first, then the loose project directory, `scene.pkg`, `gifscene.pkg`, the global `assets` directory, and finally the renderer's working directory. Values such as `model.material` and `image` carry their full project-root JSON path. Texture stems expand to `materials/<stem>.tex` and shader stems to `shaders/<stem>.<vert|frag|h>`. A workshop shader can have a replacement under `zcompat/scene/shaders`. Effect definitions stored in the global library can be found by their `effects/<id>/effect.json` paths, but the nested template payload has to be provided at the paths referenced by those definitions. Water Ripple uses `effects/waterripplenormal` at sampler index 2. Its template includes source PNG and `.tex-json`, and its preview supplies the compiled `.tex` used in the render test. [Container lookup](https://github.com/Almamu/linux-wallpaperengine/blob/b016d7d1fdcf4e5fd2f9c9fa420a8aaa07fee02d/src/WallpaperEngine/FileSystem/Container.cpp#L66-L105) · [Mount order](https://github.com/Almamu/linux-wallpaperengine/blob/b016d7d1fdcf4e5fd2f9c9fa420a8aaa07fee02d/src/WallpaperEngine/Application/WallpaperApplication.cpp#L78-L107) · [AssetLocator](https://github.com/Almamu/linux-wallpaperengine/blob/b016d7d1fdcf4e5fd2f9c9fa420a8aaa07fee02d/src/WallpaperEngine/Assets/AssetLocator.cpp#L12-L78)

## Particle definitions

A particle layer references a file such as `particles/sparks.json`. This file links directly to a material. The singular keys `emitter`, `initializer`, `operator`, `renderer`, and `controlpoint` hold arrays. Component `name` selects a schema and each component can have an integer `id`. The per-name paths under `particle` provide variant fields and shape counts. [Scene frequencies](data/scene-frequency.json) · [Designer particle system components](https://docs.wallpaperengine.io/en/scene/particles/introduction.html) · [Linux particle parser](https://github.com/Almamu/linux-wallpaperengine/blob/b016d7d1fdcf4e5fd2f9c9fa420a8aaa07fee02d/src/WallpaperEngine/Data/Parsers/ObjectParser.cpp#L291-L878)

| Field | Count | Payload |
| --- | ---: | --- |
| `material`, `maxcount` | 907 each | Material JSON path and integer particle cap |
| `starttime` | 905 | Initial simulated time |
| `animationmode`, `sequencemultiplier` | 531, 456 | Sprite sequence settings. `animationmode` can be null |
| `flags` | 733 | Integer flags |
| `emitter[]` | 907 files, 912 entries | `sphererandom` 731, `boxrandom` 180, `layerimage` 1. Uses fields such as `rate`, `origin`, `directions`, `distancemin`, `distancemax`, `sign`, speed bounds, and optional control point, timing or audio settings |
| `initializer[]` | 907 files, 3,911 entries | E.g. `lifetimerandom`, `sizerandom`, `colorrandom`, `velocityrandom`, `rotationrandom` and `turbulentvelocityrandom`. Common fields are scalar or vector `min` and `max`, plus component-specific `exponent`, `offset`, `scale`, `speedmin` and `speedmax` |
| `operator[]` | 907 files, 2,808 entries | E.g. `movement` with `gravity` and `drag`, `alphafade` with `fadeintime` and `fadeouttime`, and size, color, oscillation, control-point, vortex, and collision operators |
| `renderer[]` | 891 files, 885 entries | `sprite` 643, `spritetrail` 142, `rope` 54, `ropetrail` 46. Options include `length`, `minlength`, `maxlength`, `subdivision`, `segments`, `uvscale`, `uvscrolling`, and `uvsmoothing`. Linux falls back to a sprite renderer for an empty array |
| `controlpoint[]` | 811 files | Indexed attachment and interaction anchors. Common fields include `id`, `flags`, `offset`, `angles`, `locktopointer`, and `parentcontrolpoint` |
| `children[]` | 748 files | Child particle systems. Entries can carry `name` (particle reference), `type` (`static`, `eventspawn`, `eventdeath`, `eventfollow`), `id`, `origin`, `angles`, `scale`, `controlpointstartindex`, `probability`, and `maxcount` |

`instanceoverride` belongs on the scene layer. Of 970 occurrences, 128 are null and two are empty objects. In the installed renderer, parsed override fields include `enabled`, `alpha`, `size`, `lifetime`, `rate`, `speed`, `count`, `color` and `colorn`. The corpus also contains numbered `controlpointN` and `controlpointangleN` values, sometimes animated, and `brightness`. Component names and parameters in the survey include cases outside Linux's implemented operators. The first tested particle preset can use `sphererandom`, the size/color/lifetime/velocity randomizers, `movement`, `alphafade`, and `sprite`.

## Built-in effect catalog

[effects-catalog.json](data/effects-catalog.json) includes all 46 top-level `assets/effects/*/effect.json` templates, including the internal `_empty` effect. It records localized names and descriptions when provided, dependency paths, 83 material passes, and shader properties and texture slots with source files and line numbers.

Effect properties come from the JSON annotations on shader `uniform` declarations and `[COMBO]`-style directives. The catalog preserves the raw metadata, stage-specific defaults, conditional preprocessor branches, ranges, labels, and option values. The effective catalog default uses the material's value where the material supplies an exact matching parameter key. Vertex and fragment declarations can carry different metadata for the same parameter. The catalog retains both so a UI can choose its source explicitly.

Texture entries distinguish material references, shader defaults, pipeline inputs, render target bindings, and slots that can be supplied by a user or the pipeline. `enabling_combos`, the raw annotation's `require`, and `preprocessor_branches` describe when a texture is used or exposed. A mask's `paintdefaultcolor` specifies the initial fill when the editor creates a mask. `resolved_default_tex` gives a template, global, or preview path when a compiled texture is available. Renderer target and alias names are runtime inputs.

| Effect | Texture bindings to carry into an export |
| --- | --- |
| Pulse | Slot 0 receives the layer input. Slot 1 defaults to `util/noise`. Slot 2 is the optional `MASK` slot |
| Shake | Slot 0 receives the layer input. Slot 1 is the direction map with neutral default `util/noflow`. A nonneutral flow map produces visible displacement. Slot 2 is optional `TIMEOFFSET` with default `util/black`. Slot 3 is the optional `MASK` |
| Water Ripple | Slot 0 receives the layer input. Slot 1 is the optional opacity `MASK`. Slot 2 needs the built-in normal map supplied by the material's `effects/waterripplenormal` reference |

## Hand-built samples and render results

`python3 -I dev/re/tools/make_scene_samples.py` creates the four loose samples under `dev/re/out/samples/`. All use this camera and projection. The sample generator copies placeholder compiled textures and two effect payloads from the existing installation.

```json
{
  "camera": { "center": "0 0 -1", "eye": "0 0 0", "up": "0 1 0" },
  "general": {
    "clearcolor": "0.03 0.06 0.1",
    "orthogonalprojection": { "width": 256, "height": 256 }
  },
  "objects": [
    { "id": 1, "name": "Background", "origin": "128 128 0", "image": "models/background.json" }
  ]
}
```

The image material is `{"passes":[{"shader":"genericimage2","textures":["background"]}]}`. The effects sample adds the two override entries above and vendor dependencies. The particle sample adds one object with `"particle":"particles/sparks.json"` and a compact particle definition using the global translucent halo material. The text sample uses one `text` object with `"text":"Hello!"`, `"font":"fonts/RobotoMono-Regular.ttf"`, and `"pointsize":28`. Its project directory contains just the manifest and scene.

Reproduce a capture with the following command. The installed version writes a screenshot from the preview window's framebuffer and keeps running until closed.

```sh
assets="$HOME/.local/share/Steam/steamapps/common/wallpaper_engine/assets"
linux-wallpaperengine --window 0x0x256x256 --silent --no-audio-processing \
  --no-fullscreen-pause --assets-dir "$assets" \
  --screenshot "$PWD/dev/re/out/image.png" --screenshot-delay 10 \
  "$PWD/dev/re/out/samples/image"
```

| Sample | Result on the installed renderer |
| --- | --- |
| Static image | Visible 256×256 image with 1,889 distinct RGB colors |
| Water Ripple and Pulse | Visible output with both effects. Captures at frame delays 10 and 45 differed in 58,667 pixels. Test variants with each effect alone also changed pixels compared with the image baseline |
| Particles over the image | Visible halo sprites. The frame-45 capture differed in 943 pixels from the same static image |
| Text | Visible `Hello!` with 118 distinct RGB colors. Substituting literal `Hello, scene!` held the frame at the one-color background. Omitting `font` also produced the background because the renderer's fallback font paths were absent on this machine |

The text parser uses ASCII spaces to decide whether a string is a vector before checking what the text field expects. In this revision, use a single nonnumeric token for a portable literal-text smoke test. Real caption support needs text-specific decoding or a verified script path. [DynamicValueParser](https://github.com/Almamu/linux-wallpaperengine/blob/b016d7d1fdcf4e5fd2f9c9fa420a8aaa07fee02d/src/WallpaperEngine/Data/Parsers/DynamicValueParser.cpp#L25-L55) · [VectorBuilder](https://github.com/Almamu/linux-wallpaperengine/blob/b016d7d1fdcf4e5fd2f9c9fa420a8aaa07fee02d/src/WallpaperEngine/Data/Builders/VectorBuilder.h#L34-L53)

Raw captures and process logs are in the ignored `dev/re/out/scene-survey-renders/` directory. [scene-sample-results.json](data/scene-sample-results.json) records the evidence paths and measurements. These playback results establish the loose-file format for the four cases. Windows editor reimport, exact ID allocation, keyframe interpolation, full 3D support, and behavior of the remaining effects remain unverified.

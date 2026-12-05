# Wallpaper Engine editor: native side

What the native binaries of Wallpaper Engine 2.8.52 do when a wallpaper is authored: how images become `.tex`, how projects are packed, what the engine needs to load a project. Byte layouts live in [formats/tex.md](formats/tex.md), [formats/pkg.md](formats/pkg.md) and [formats/mdl.md](formats/mdl.md). What the editor wrote for each UI action is in [live-editor.md](live-editor.md).

Evidence comes from three places, and each claim below says which:

- **code**: Ghidra decompile of the named function (`dev/re/tools/ghidra/query.sh <program> fn:<addr>`).
- **run**: the real `resourcecompiler64.exe` executed under Wine in a private prefix (`dev/re/tools/rc.sh`).
- **files**: real files on disk (2,216 `.tex`, 159 `.pkg`, 182 workshop items, the bundled `assets/`, and three projects the editor wrote in `projects/myprojects/`).

Confidence: **high** means code and run/files agree, **medium** means one source only, **low** means inferred.

## Who does what

| Binary | Role in authoring |
|---|---|
| `wallpaper64.exe` | The renderer. Loads `project.json`, the scene, `.tex`, `.pkg`. Recompiles stale textures and models when it loads them. |
| `bin/resourcecompiler64.exe` | Command-line converter: image → `.tex`, model → `.mdl`, `.tex` → mobile `.tex`, depth maps, `.tex` → PNG. Uses `FreeImage64.dll` and `assimp-vc143-mt64.dll`. |
| `bin/wallpaperui.exe` | CEF host for the browser and editor UI. Holds the import handler, the compile queue, the publish step and the `.pkg` writer. |
| `bin/resourceutil64.dll` | Image helpers for the UI (`LoadUnknownImageBitsFromPath`, `GetDominantColor`, `OpenGIF`, `SaveRGBAToJPEG`, …). Not needed to build a project. |

There is no `.pkg` code in `resourcecompiler64.exe` that does anything: `-pkg` prints "package encoder" and returns -1 (code `FUN_140064fa0`, run).

## 1. Importing an image (question 3)

### What ends up on disk

Importing `gradient8.png` (1920x1080, RGB) and `shape8.png` (512x512, RGBA) as image layers in the real editor produced this (files, `projects/myprojects/re-test-retry`):

```
materials/gradient8.png        copy of the source
materials/gradient8.tex-json   {"bleedtransparentcolors":true,"clampuvs":true,"format":"rgba8888","halfmip":true,"nonpoweroftwo":true}
materials/gradient8.tex        TEXV0005, format 0, flags 0x2, embedded PNG, 4 mip levels
materials/gradient8.json       {"passes":[{"blending":"translucent","combos":{},"cullmode":"nocull","depthtest":"disabled","depthwrite":"disabled","shader":"genericimage4","textures":["gradient8"]}]}
models/gradient8.json          {"autosize":true,"material":"materials/gradient8.json"}
```

The scene object then points at `models/gradient8.json`. Both test images got the same sidecar. The normal map that ships with the Water Ripple effect has its own: `{"format":"rgba8888","nomip":true}`.

`nonpoweroftwo` is written by the UI but the 2.8.52 compiler never reads it (the string is absent from `resourcecompiler64.exe`). It can be left out.

### The flow

1. The editor JS calls a native handler in `wallpaperui.exe` (`FUN_140097a60`, registered from `FUN_14007e720`). It refuses with `'Compiler is busy.'` while the compile queue is not empty. Confidence: medium (code).
2. The handler reads a JSON argument: `file` (source path) and `config` with `subdirectory`, `textureonly`, `ismodeltexture`, `croptransparent`, `croppadding`, `cropandresize`, `cropandresizestr`, `importAsImageSequence`, `imageList`, `imageListDuration`.
3. It copies the source into `<project>/materials/[<subdirectory>/]` (`'Failed copying texture %s to %s.'`), writes the `.tex-json` sidecar (`'Failed writing texture config %s.'`), writes the material JSON (`'Failed writing material for: %s.'`) and, unless `textureonly`, the model JSON (`'Failed writing image model metadata to %S.'`). Model sources (`.obj`, `.fbx`, `.gltf` + `.bin`, `.mtl`) go to `models/` with their own sidecar (`normals`, `tangentspace`, `skinning`).
4. It queues compile jobs. A tick function (`FUN_140088ad0`) runs one job at a time: output path is the source path with the extension replaced by `.tex` (or `.mdl`), and it starts the compiler with

   ```
   resourcecompiler64.exe -tex -i "<source>" -o "<output>.tex"
   resourcecompiler64.exe -mdl -i "<source>" -o "<output>.mdl"
   ```

   via `CreateProcessW` with `CREATE_NO_WINDOW` (`FUN_1404a57c0`, command builders `FUN_1404a5e60` and `FUN_1404a5ff0`). The UI gets `compilerService.onCompileStarted({file, mode: "texture"|"model", current, total})`, then `onCompileFinished` or `onCompileFailed('Compile error %i: %s.')`. Confidence: high for the command line (same code in `wallpaper64.exe`, and the run results match), medium for the events.

The compiler takes no options on the command line for `-tex` besides `-nolz4`. Everything else comes from a sidecar next to the source, named after the source with its extension replaced: `gradient8.png` → `gradient8.tex-json` (files, run). The compiler derives that name from the input path itself (`FUN_14005db70`).

### Recompile on load

Both `wallpaper64.exe` (`FUN_140275830`) and `wallpaperui.exe` (`FUN_1404a6180`) recompile a texture when they are about to use it. For `materials/<name>.tex` they look for a source `<name>` + one of `.png .tga .jpeg .jpg .jfif .bmp .psd .ico .gif .dds .tif .tiff .mp4`, and run the compiler when:

- the newest of (source mtime, `.tex-json` mtime) is newer than the `.tex`, or
- the `.tex` does not start with `TEXV0005`.

It logs `Recompiling texture: %S`. Models work the same way with a `MDLV0023` check (`FUN_140276300`, `FUN_1404a6fc0`). A scene option `norecompile` exists (`FUN_14040b270`, not traced further).

Consequence for a Linux maker: if the project folder keeps sources next to the `.tex` files, Wallpaper Engine on Windows will rebuild any `.tex` that looks older than its source. Write the `.tex` after the source and sidecar, or do not ship sources. Published packages never contain sources (see section 3). Confidence: high (code in both binaries; files show the editor's `.tex` is newer than its `.tex-json`).

### Built-in effects and presets are copied into the project

A built-in effect is a bundle: `assets/effects/<name>/effect.json` plus its own `materials/` and `shaders/` trees inside that folder (all 46 bundled effects have this shape). Those inner paths are not reachable through the engine's file lookup (section 4), which only sees `assets/` itself. So when an effect is added, the editor copies files into the project. For Water Ripple (files, and the diff recorded in [live-editor.md](live-editor.md)):

- `assets/effects/waterripple/effect.json` → `<project>/effects/waterripple/effect.json` (identical bytes)
- every entry of the effect's `dependencies` array, relative to the bundle → the same path under the project root: `materials/effects/waterripple.json`, `materials/effects/waterripplenormal.png`, `materials/effects/waterripplenormal.tex-json`, `shaders/effects/waterripple.frag`, `shaders/effects/waterripple.vert` (identical bytes)
- `materials/effects/waterripplenormal.tex` is then compiled inside the project from the copied `.png` and sidecar. The bundle ships no `.tex` outside its `preview/` folder.

The bundle's `preview/` folder is not copied. Presets work the same way: `assets/presets/<group>/preset.json` lists `variants[].dependencies`, and adding the DNA preset copied `materials/presets/dna.json`, `particles/presets/dna.json` and `presets/abstract/preset.json`.

A maker has to do this copy itself. It is also why packages are full of effect JSON and `.vert`/`.frag` files even for wallpapers that only use stock effects. Confidence: high for the observed files, medium for "every dependency entry is copied" (two bundles checked).

## 2. `resourcecompiler64.exe`

### Command line

Parsed by `FUN_140064fa0` into a map: an argument starting with `-` takes the next argument as its value unless that also starts with `-`. Confidence: high (code, run).

| Mode | Arguments | What it does |
|---|---|---|
| `-tex` | `-i <image> -o <out.tex>` `[-nolz4]` | Image, GIF or video → `.tex` (`FUN_14005db70`) |
| `-mdl` | `-i <model> -o <out.mdl>` | Model or puppet → `.mdl` (`FUN_140020260`) |
| `-pkg` | | Nothing. Returns -1. |
| `-transcode` | `-i <in.tex> -o <out.tex>` `-f <ETC2, ETC1 or RGBA8>` `[-c force]` `[-shrink <n>]` `[-maxmipmaps <n>]` | Re-encodes an existing `.tex`, used for the Android export (`FUN_140063c70`) |
| `-generateDepthMap` | `-src <image> -dst <image>` `-blurSize` `-outlineCompensationPercent` `-autoContrast` `-invertDepth` `-quality` `[-dlc]` | Depth map for the depth parallax effect |
| `-pngExport` | `-src <in.tex> -out <out.png>` | `.tex` → PNG. Swaps red and blue in the output (run). |

It prints `Starting compiler: <mode>`, the two paths, and `result: <code>`. The process exit code is the result.

### Exit codes

From the table the UI uses to turn the exit code into a message (`wallpaperui.exe` `FUN_14020af30`, code). Codes 9 and 10 were also seen from failed `slice3d` runs (run).

| Code | Meaning | Code | Meaning |
|---|---|---|---|
| 0 | none | 13 | model_too_many_bones |
| 1 | io_open_failed | 14 | model_too_many_morph_meshes |
| 2 | io_decode_failed | 15 | model_too_many_morph_vertices |
| 3 | io_write_failed | 16 | model_missing_positions |
| 4 | io_file_empty | 17 | model_inconsistent_positon_count |
| 5 | io_unknown_extension | 18 | model_inconsistent_texcoord_count |
| 6 | texture_cannot_open_freeimage | 19 | model_inconsistent_normal_count |
| 7 | texture_not_power_of_2 | 20 | model_inconsistent_tangentspace |
| 8 | texture_too_large | 21 | model_inconsistent_blend_values |
| 9 | texture_layout_failure | 22 | assimp_exception |
| 10 | texture_layout_resolution_failure | 23 | assimp_missing_uv_channel_1 |
| 11 | model_no_material_set | 24 | puppet_wrong_editor_version |
| 12 | model_too_many_vertices | 25 | warning_texture_cropped |

Confirmed by running `-tex`: a missing input returns 1; an empty file, a file with garbage content and a file with an unknown extension all return 6 (FreeImage cannot open it), not 4, 2 or 5.

### The input must sit under a `materials` folder

`-tex` walks up the folders of the input path until it finds one named `materials` (`FUN_14005db70`, the loop right after the sidecar name is built). If the path has folders and none of them is `materials`, the loop never ends and the process spins at 100% CPU without output. Confidence: high (code, run).

| Input path | Result (run) |
|---|---|
| `grad.png` (bare name, working directory set) | compiles |
| `proj\materials\grad.png` | compiles |
| `sub\grad.png`, `Z:\…\rcwork\grad.png`, `dev/re/out/rcwork/grad.png` | spins forever |

The output path has no such rule (`-o sub\t3.tex` works). The editor never hits this because imports are copied into `<project>/materials/` first. A maker that calls the compiler must do the same, or set the working directory and pass bare file names, and should still run it with a timeout.

`-mdl` has the same loop with a folder named `models`, and there a bare file name spins too: `-i models\tri.obj` works, `-i tri.obj` does not (run).

### `.tex-json` options

Read with jsoncpp in `FUN_14005db70`. Strings are compared without case. Confidence: high for the ones marked run, medium for the rest (code only).

| Key | Type | Effect |
|---|---|---|
| `format` | string | `dxt5` (default), `dxt3`, `dxt1`, `bc7`, `rg88`, `r8`, `rgba8888`, `rgb888`. The last two both give format 0. (run: default, rgba8888, bc7, dxt1) |
| `nointerpolation` | bool | Sets flag 0x1 |
| `clampuvs` | bool | Sets flag 0x2 (files) |
| `nomip` | bool | Only the base level (run) |
| `halfmip` | bool | Keeps the first half of the mip chain, rounded down (run: 512x512 8 → 4 levels, 1920x1080 9 → 4, 300x200 6 → 3) |
| `forcerawcompression` | bool | Never embed the original PNG/JPEG; store raw pixels (run) |
| `ignoresizefornativecompression` | bool | Allow embedding for small images too |
| `bleedtransparentcolors` | bool | Replaces the RGB of every pixel with alpha 0 by a smooth blend of the nearest visible colours; alpha stays 0 and pixels with any alpha are untouched (run, see below) |
| `alphachannelpriority` | bool | Sets flag 0x80000 |
| `croptoaspectratio` | number | Crop to this aspect ratio. Non-zero disables embedding. |
| `croptransparent`, `croppadding`, `cropx0`, `cropx1`, `cropy0`, `cropy1` | bool, numbers | Crop away transparent borders |
| `cropandresize`, `cropresizewidth`, `cropresizeheight` | bool, numbers | Crop and resize to a fixed size |
| `bilateralfilterkernel`, `bilateralfilterstrength` | numbers | Bilateral filter before encoding |
| `normalmapflipx`, `normalmapflipy` | bool | Flip normal map channels |
| `slice3d` | | 3D texture from slices, sets flag 0x40. Failures return 9 or 10. |
| `imagesequence` | array of strings or `{file, duration}` | Animated texture from separate images |
| `frameduration` | number | Default frame time for a sequence |
| `wildcard` | | Sequence by file name pattern |
| `spritesheetsequences` | array (`component`, `width`, `height`, `frames`) | Sprite sheet layout, sets flag 0x4 |
| `variants` | object with `options[]` (`file`, `blend`, `variantcondition`) | Texture variants |

Behaviour confirmed by running the compiler:

- No sidecar: DXT5 with mips, texture padded to a power of two (200x120 → 256x128).
- `{"format":"rgba8888"}`: the image is embedded as PNG or JPEG, one encoded image per mip level, when the source is PNG or JPEG, there is a single frame, `croptoaspectratio` is 0, `forcerawcompression` is off, and the image has more than 16,384 pixels (or `ignoresizefornativecompression`).
- `{"format":"rgba8888","forcerawcompression":true,"nomip":true}`: raw RGBA, byte-identical to `tex.py from-rgba` except flags and the colour field.
- `bleedtransparentcolors` on a 64x64 test image (an opaque red square and a half-transparent blue square on fully transparent black): without the option the transparent pixels stay `0, 0, 0, 0`; with it they become red near the red square, blue near the blue one and a gradient in between, all still with alpha 0. The two squares are unchanged. This is what stops dark fringes when the texture is filtered or mip-mapped, and it is on in every image the editor imports. A writer that skips the compiler should fill transparent pixels from their nearest visible neighbours to get the same result.
- GIF input: flag 0x4 plus a `TEXS0003` frame table. `.mp4` input: flag 0x20.
- The mip chain stops early. For RGBA the last level is the last one whose smaller side is still 4 px or more (512x512 ends at 4x4, 1920x1080 at 7x4, 300x200 at 9x6). The one DXT5 test, 256x128, ended at 16x8. LZ4 is tried only on levels of 16,384 bytes or more and dropped when it does not shrink.

## 3. Packing and publishing (question 4)

### What a published scene contains

All 157 workshop scene items on this machine contain exactly `scene.pkg`, `project.json` and `preview.*` (files). Across 159 packages the entries are only `.json` (4,689), `.tex` (1,776), `.vert` and `.frag` (1,109 each), `.mp3` (88), `.otf` (80), `.mdl` (67), `.ttf` (48), `.wav` (2), `.flac` (1). No source images, no `.tex-json`, no compiled shader blobs.

`project.json` keeps `"file": "scene.json"` even though only `scene.pkg` exists. The engine handles that itself (section 4).

### Who writes the package

`wallpaperui.exe`, not the compiler. Confidence: high (code; 15 corpus packages carry the same `PKGV0024` magic).

- `FUN_14020a420(fileList, outPath, "PKGV0024")` writes the file: it drops entries with size 0, writes the header and table, then the bodies in table order. Errors: `Pkg file list empty for %s`, `Failed opening package file %s for write`, `Failed opening input file %s for packing`.
- `FUN_140209960` builds the list. The output path is the project's `file` with the extension replaced by `pkg`; an existing file there is deleted first. It walks the scene (`FUN_140207380`), then an extra file list from the caller (`FUN_140208d80`, dispatching on the first path part: `models`, `materials`, `particles`, `sounds`, `fonts`), sorts and removes duplicates, and writes the package.

### The dependency walk

`FUN_140207380` reads the scene JSON and follows references. For every referenced file the rule is the same (`FUN_140204440`, `FUN_140203350`, `FUN_140202dd0`):

1. If the file exists in the project folder, add it to the package and parse it for more references.
2. Otherwise, if it exists under `<install>/assets/`, skip it. It is a built-in asset and is not packed.
3. Otherwise fail: `Failed loading material from %s`, `Failed loading texture from %s`, `Failed loading model from %s`, `Missing sound file: %S`, and so on. The editor shows `ui_editor_modal_project_files_invalid_toast`.

What it follows:

| From | Keys | Leads to |
|---|---|---|
| scene | `objects[]`, `camera.paths[]` | everything below |
| object | `image` | image model JSON → `material`, `puppet` (`.mdl`) |
| object | `model` (+ `skin`) | 3D model |
| object | `particle` | particle JSON → `material`, `children` |
| object | `sprite` | material |
| object | `sound[]` | sound files |
| object | `text` + `font` | font file, only if it exists in the project. A missing one is not an error, so `systemfont_arial` packs nothing (`FUN_1402069e0`). |
| object | `light` + `cookie` | texture |
| object | `instance` | a nested scene, prefix `instance:` |
| object | `dependencies[]`, `effects[]` | effect JSON (`file`) → `passes[]` → `material`; per-pass `textures[]` overrides |
| material | `passes[].shader` | `shaders/<shader>.vert` and `.frag` if the project overrides them. Overriding only one is an error: `You must override both vertex and fragment shader or none of them`. |
| material | `passes[].textures[]` | `materials/<name>.tex`. Names starting with `_rt_` or `_alias_` are render targets and are skipped. |

Only the `.tex` is listed for a texture, never its source or sidecar. That matches the corpus.

### Publish

`FUN_140082590` (the publish handler) calls `FUN_140074aa0`, which resets `<install>/projects/temp/publish`, copies the preview file, and then depends on the project kind: scenes are packed through `FUN_1400741d0` → `FUN_140209960`; effects copy their `effects` folder; assets go under `contents`. Errors: `'Failed copying project files into publish directory: %s'`, `'Preview image missing.'`. The handler also derives the workshop tags it shows (`Audio responsive`, `Customizable`, `Puppet Warp`, `User Shortcut`, …) from `general.supportsaudioprocessing`, `general.properties`, and the scene. Confidence: medium (code only, not run).

So the package is built at publish time into a staging folder. Saving in the editor leaves loose files (`scene.json`, `materials/`, `models/`) in the project folder, and the engine runs those directly (files: the three `myprojects` folders have no `.pkg`).

### Command-line packer

`wallpaperui.exe packProject -i <folder> -o <file.pkg>` (`FUN_140131610`) packs a whole folder without a dependency walk. It skips folders named `blobsSM40` and files with source extensions (`.png .tga .jpeg .jpg .jfif .bmp .psd .ico .gif .dds .tif .tiff`, `.obj .fbx .blend .dae .3ds .x .lxo .gltf`, `.mtl`, `.mp4`), keeps `.json`, and writes `PKGV0024`. `unpackProject` and `batchcompile` (recompile every texture and model under a folder) sit next to it. Confidence: medium (code only; the exact skip list for odd extensions such as `.tex-json` was not confirmed).

### Shader caches

The editor writes compiled Direct3D shaders to `<project>/shaders/blobsSM40/<sha1>_EDIT.dxs` (files). They are a cache: they are never packed (no `.dxs` in any package, `blobsSM40` and `blobsGES3` are skipped by the packer and by the project file listing `FUN_1400e7740`), and a cleanup routine removes stale ones (`FUN_140065100`: `shaders`, `blobs`, `blobsSM40`). A Linux maker can ignore them. Confidence: high.

## 4. What the engine needs to load a project (question 4)

### `project.json`

Parsed by `wallpaper64.exe` `FUN_14011d670`. Confidence: high (code, files).

- `file` (string) is required, unless the project is a preset: `preset` (object) plus `dependency` (string), in which case the dependency's `project.json` is loaded instead.
- The wallpaper type comes from the extension of `file`, not from `type` (`FUN_14011e3c0`): `.json`, `.pkg`, `.gif` → scene; `.html` or a URL → web; `.exe` → application; `.mp4 .wmv .avi .m4v .mov .webm .mkv` → video. The engine writes the result back into `type`.
- For a scene without a dependency, if `file` does not exist the engine swaps its extension to `pkg` and uses that if present. `"file": "scene.json"` therefore works with a loose `scene.json` and with only `scene.pkg`.
- Also read: `title`, `preview`, `general`, and from `general`: `properties` (each with `order`, `value`, `type`, …), `schemecolor`, `workshopid`, `presetproperties` (`FUN_14010a3c0`).

The smallest project the editor itself writes (files, `re-test-live`):

```json
{
  "file": "scene.json",
  "general": { "properties": { "schemecolor": { "order": 0, "text": "ui_browse_properties_scheme_color", "type": "color", "value": "0.82745 0.53725 0.36078" } } },
  "title": "re-test-live"
}
```

The second test project later also had `"type": "scene"` and `"version": 0`, and gained `"tags": ["Unspecified"]` when the Workshop share dialog was opened (live-editor.md).

Across 182 workshop items the keys are: `preview`, `tags`, `title` (all), `file`, `general`, `type` (180), `contentrating` (178), `version` (163), `description` (139), `ratingsex`, `ratingviolence` (131), `visibility` (99), `workshopid` (89), `workshopurl` (80), `approved` (37), and a few rare ones. Everything beyond `file` is metadata for the browser and the workshop.

### How paths resolve

All content paths in a scene (`materials/…`, `models/…`, `effects/…`, `shaders/…`, `sounds/…`) are looked up through one virtual file system (`FUN_14026fff0`). Confidence: high (code).

1. The path is lower-cased.
2. The open package's index, if a package is mounted and the entry has a size above 0.
3. The path as given.
4. Each mounted folder in order.
5. Otherwise `Failed opening: %s`.

The scene loader (`FUN_14010dde0`) mounts `<install>\assets\` first, then either the package (when `file` resolves to a `.pkg`) or the folder that holds the scene file. Later mounts win, so the order is:

- loose project: project folder, then `assets/`
- packed project: package, then `assets/`. The project folder is not mounted, so loose files next to a `scene.pkg` are not seen.

A project file therefore overrides a built-in asset with the same path, and anything not in the project falls back to `assets/`. Entry names in a package are compared lower-case, so the writer should store lower-case names (all corpus names already are; see pkg.md).

The scene file inside a package is `<package base name>.json` (`scene.pkg` → `scene.json`, `gifscene.pkg` → `gifscene.json`).

Textures are named without folder or extension: a material's `"textures": ["gradient8"]` loads `materials/gradient8.tex` (`FUN_1401498c0`).

### Package reader limits

`FUN_1402727a0`: the four magic letters are not checked, only the number (`atoi(magic + 4)`); 25 or higher is rejected with `Cannot open %s, version %i not supported.`; names longer than 2,048 bytes are not read. A writer should emit `PKGV0024`, or an older number for older clients. All 19 versions in the corpus share one layout.

## 5. `.mdl`

Byte layout and status: [formats/mdl.md](formats/mdl.md). Reader and static-mesh writer: `dev/re/tools/mdl.py`.

- The mesh block, the section framing, the skeleton and the animation tracks are decoded and checked against all 95 files on this machine. A static mesh written by `mdl.py from-obj` is byte-identical to the compiler's output for a test quad.
- Version 13 puppets (mesh, bones, animations) are decoded completely: all 10 in the corpus rebuild byte for byte, including trailing zero padding, and `mdl.py` can write that layout. The installed Linux renderer rejects version 13. A direct version-23 writer now reproduces native fixtures and 34 workshop files byte for byte; it covers common skeleton/clip metadata, attachments, original reference-pose matrices and sparse morph geometry. IK remains unsupported. See [formats/mdl.md](formats/mdl.md#modern-direct-writer).
- `MDLE0002` stores original local bone matrices when a source reference pose changes the compiled skeleton. Native single-bone and parented fixtures verify the layout, mesh displacement and original-position vertex set; all 22 corpus sections decode.
- Version-6 optional animation records are structurally decoded: controller transforms, scalar channels, bone alpha, mesh morph weights, draw priorities and events. All 40 corpus sections (78 clips) rebuild byte for byte, independently of whole-model support. Native source fixtures verify alpha/draw-priority samples, disabled-track flags and serialized events. The six metadata words and conditional reference record still lack semantic/runtime confirmation; nonempty texture/blend scalar tracks are code-derived.
- `MDMP0001` sparse morph geometry is decoded and written, including native position/alpha quantization, multiple shapes, modifier records and animated weights. Normal/tangent morph branches are code-derived rather than generated-fixture verified.
- Not decoded: nonempty older-version animation tails and IK records.
- The engine's reader is `wallpaper64.exe` `FUN_14025d920`. The compiler's writer side is `FUN_140020260` (`-mdl`) and `FUN_14000e2c0` (puppets).
- `-mdl` needs the input path to contain a folder named `models`, or it loops forever, the same way `-tex` needs `materials` (run). Its options come from `<model name>.json` next to the source.
- The engine recompiles a `.mdl` that does not start with `MDLV0023` when its source is present.

A flat image layer does not need a `.mdl`: `models/<name>.json` with `autosize` and `material` is enough (section 1).

## Not confirmed

- Exit codes other than 0, 1, 6, 9 and 10 by execution (the table is from the UI's code).
- Texture flag 0x10, the dominant-colour algorithm (`FUN_1400962f0`) and whether the engine uses that field for anything visible; see tex.md.
- The crop options and the bilateral filter were read from code or seen in files, not measured.
- The extra file list passed to `FUN_140208d80` at publish (probably files referenced by user properties and scripts).
- Publish (`FUN_140074aa0`, `FUN_140082590`) and `packProject` were read, not run.
- Whether the engine's recompile-on-load is limited to editor sessions (an early return through a virtual call in `FUN_140275830` was not resolved).
- The undecoded `.mdl` parts listed in formats/mdl.md. A minimal editable puppet source and keyframe sampling are now verified in [formats/puppet-source.md](formats/puppet-source.md).

## Tools

| Tool | Use |
|---|---|
| `dev/re/tools/tex.py` | Parse, verify, export and write `.tex` (`from-png`, `from-rgba`, `selftest`) |
| `dev/re/tools/pkg.py` | List, unpack, pack and verify `.pkg` |
| `dev/re/tools/mdl.py` | Read `.mdl`, census, write a static mesh from an OBJ |
| `dev/re/tools/rc.sh` | Run the real compiler under Wine from a private copy |
| `dev/re/tools/peread.py` | Read strings and bytes at a virtual address of a PE file |
| `dev/re/tools/ghidra/query.sh` | Strings, references, callers and decompiles from the Ghidra projects in `/var/tmp/we-re-ghidra` |

Run the Python tools with `python3 -I -B`.

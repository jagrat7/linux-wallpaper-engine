# Editable puppet sources: PUED0002 and PUED0003

Wallpaper Engine 2.8.52 accepts hand-written `models/*_puppet.json` files through `resourcecompiler64.exe -mdl`. This is the editable source, distinct from the compiled `MDLV` container. The source version is the string `"PUED0002"`. Wallpaper Engine 2.9.74 wants `"PUED0003"` instead, and the app writes that. A wrong version returns exit code 24; missing data generally returns 2, and an unreadable texture returns 1.

Evidence: REA 7.0.0 with Ghidra 12.2, `FUN_14000e2c0` (67,286 bytes); channel helpers `FUN_14000c5b0`, `FUN_14000c300` and `FUN_1400ad0a0`; real compiler execution through `dev/re/tools/rc.sh`. The compiler SHA-256 is `c97fb3790a602a11c73e554932ebeccc3041ed0d4fae484abc9f778421d11f64`. Reproducer: `python3 -I -B dev/re/tools/puppet_probe.py`.

## Source structure

`mdl.py sample-source <out.json>` writes the smallest source verified here: a 64×64 quad, one root bone and a two-frame translation clip. It must live under `models/`, with a compiled `materials/picture.tex` present. The probe creates both in an isolated project.

| Location | Fields verified by compilation |
|---|---|
| root | `version: "PUED0002"`, `skinning: true`, `materialbasedirectory: "materials/"`, `puppet`, `animations[]` |
| `puppet` | `texture: "../materials/picture"`, `material: "picture"`, `vertices[]`, `faces[]`, `bones[]`, optional `referencepose[]`, `attachments[]` |
| vertex | integer `id`; string vectors `position`, `offset`, `uvs`, `indices`, `weights`; integer `vertexisland` |
| face | three zero-based offsets into `vertices[]` |
| bone | `name`, string vectors `origin`, `angles`, integer `parent` (`-1` for the root) |
| animation | numeric `id`, `fps`, `length`; string `name`, `mode` (`single` tested); `bones[]`, optional `events[]` |
| animation bone | source bone `id`; `origin`, `angles`, `scale` channel objects; optional `alpha`, `priorityoffset` scalar key arrays and `enabled` |
| channel object | `c0`, `c1`, `c2`: arrays of `{frame, value}` keyframes; `step: true` on a keyframe selects a held segment into that key |

`animations` belongs at the root, beside `puppet`. An `animations` member inside `puppet` does not produce an animation section.

Multi-bone probes distinguish identifiers from indices. A vertex's `indices` string and an animation bone's `id` refer to source bone IDs, which the compiler maps to output array indices. A bone's `parent` is already a zero-based array index. With source bone IDs 11 and 22, the child's parent must be 0, not 11. Passing 11 compiled without an error but produced an invalid parent and uninitialized transform values. The direct writer rejects such hierarchies.

Source bone origins are absolute within the source pose: a root at x=10 and its child at x=20 compile to local matrix translations of 10 and 10. The child's animation keys are added to its local rest translation. The hierarchy probe verifies the remapped skin index, parent index, local rest matrix and resulting sampled track together.

The texture reference is resolved relative to the source file's directory and `.tex` is appended. `models/quad.json` with `texture: "../materials/picture"` therefore opens `materials/picture.tex`. Using `materials/picture` attempts to open `models/materials/picture.tex`; including `.tex` in the value adds it again. This was checked through Wine file traces as well as successful compilation. `WE_WINEDEBUG=+file dev/re/tools/rc.sh ...` enables those traces without changing the user's Wine prefix.

`materialbasedirectory: "materials/"` makes `material: "picture"` become `materials/picture.json` inside the mesh. Without that root option, the default base is `materials/models/`. The compiler does not create the material JSON.

Face entries are offsets, not the vertices' `id` values. Changing vertex ids to `[40, 10, 30, 20]` while keeping faces `[[0,1,2],[0,2,3]]` preserves the emitted triangles. Putting those ids into the faces instead compiles successfully but emits six zero indices. The sample uses contiguous ids to avoid this trap.

## Measured geometry and animation

The generated file has header `MDLV0023`, a skinned mesh with four vertices and two triangles, `MDLS0004` with one bone and `MDLA0006` with one animation. Its mesh format is `0x180000f` (80-byte vertices: position, normal, tangent, bone indices, weights and UV). Every vertex points to bone 0 with weight 1. The source's material and all four positions survive compilation.

Positions are `position + offset`: setting each offset equal to its position doubles the output coordinates. The compiler emitted all-zero bounds for these puppet meshes even though their vertices span −32 to 32; do not use those bounds to infer missing geometry.

For a channel `c0` with keys `{frame:0,value:0}` and `{frame:2,value:20}`, the three stored translation samples are:

| Source change | Stored x translation |
|---|---|
| default interpolation | `[0, 9.9849997, 20]` |
| `step: true` on the frame-2 key | `[0, 0, 20]` |
| rest bone origin `"10 0 0"` | `[10, 19.9850006, 30]` |

Thus source translation keys are offsets from the rest pose, while compiled tracks contain the resulting local transforms. `length: 2` is a frame count and produces `length + 1` records per track. It is not two seconds: the file retains `fps: 30` independently. The default midpoint is close to linear but not exact; assertions in the probe allow 0.05 px rather than claiming an exact linear formula.

Rotation channels are passed into the compiled Euler tracks without a degree conversion: a final `angles.c2` value of π/2 produces approximately `1.57079637` in the track's z rotation. Static strings in an animation's `origin` do not apply an animated override; use channel objects.

The scalar keyframe reader also reads optional `back` and `front` tangent objects with `x`, `y` and `enabled` fields. Their curve behavior has been read from code but not independently measured. The reader accepts only strictly increasing frame numbers; this observation is code-only.

## Reproducing and limits

The probe checks actual compiled geometry, skin weights, bone/animation sections, translation sampling, rest-pose addition, rotation values, held segments, multi-bone parenting, drawing metadata and the wrong-version exit code. Every supported native file is also rebuilt with the direct modern writer and compared byte for byte. Two static samples are generated entirely from memory and compared with native files. It retains sources, native/rebuilt/independent files, logs and `results.json` under a fresh `dev/re/out/puppet-source-*` directory. A checked-in measurement is in [../data/puppet-source-results.json](../data/puppet-source-results.json).

The full loader's pseudocode is available through REA with a larger payload allowance:

```sh
REA_GHIDRA_DECOMPILE_MAX_PAYLOAD_MIB=256 dev/re/rea.sh function \
  dev/re/out/bin/resourcecompiler64.exe 0x14000e2c0 --provider ghidra \
  --detail summary --json --evidence_output dev/re/out/puppet-loader-evidence.json
```

That produced 451,300 characters of pseudocode; the default 50 MiB allowance produced assembly and references but no pseudocode. Raw decompiles remain ignored.

## Reference pose

An optional `referencepose` array belongs inside `puppet`. Its entries match source bone IDs:

```json
{
  "id": 0,
  "transform": "1 0 0 0 0 1 0 0 0 0 1 0 20 0 0 1",
  "alpha": 1
}
```

The string is a 16-float matrix; the example adds a translation of 20 along x. With a root origin of 10, native output has a posed local matrix at 30 in `MDLS0004` and the original local matrix at 10 in a new `MDLE0002` section. Mesh vertices move by 20, while an extra 12-byte-per-vertex set stores their original xyz positions. The animation probe still samples translations `[10, 19.985..., 30]` from the original rest pose, even though the compiled skeleton is posed at 30.

A second fixture uses source IDs 11 and 22, root/child origins 10/20 and a reference entry targeting ID 22. It produces local skeleton translations `[10, 30]` and original translations `[10, 10]`, with the mesh weighted to the child moving by 20. An unmatched ID produces no `MDLE` and leaves the mesh and skeleton unchanged. These translation fixtures establish the field location, ID mapping and binary layout; arbitrary reference rotations, scales, alpha blending and Windows runtime/editor playback remain unverified.

`puppet_probe.py` checks all three positive reference fixtures and the unmatched-ID control against native output. It also builds the one-bone reference fixture independently from known geometry and matrices, and compares every byte.

## Attachments

`puppet.attachments[]` entries contain a source bone ID in `parent`, a nonempty `name` and a 16-float matrix string in `transform`:

```json
{
  "parent": 22,
  "name": "Socket",
  "transform": "1 0 0 0 0 1 0 0 0 0 1 0 3 4 5 1"
}
```

With source bone IDs 11/22, the example compiles to bone index 1, name `Socket` and the unchanged matrix in `MDAT0001`. The compiler omits entries whose parent ID is unmatched or whose name is empty. Two-entry fixtures preserve order, a UTF-8 name and a matrix with both rotation and translation. Separate fixtures verify the section order with an animation or reference pose; attachment matrices are unchanged in both cases. This establishes the source-to-binary mapping, not Windows runtime placement.

The direct writer takes compiled bone indices rather than source IDs. It rejects invalid indices, empty names, nonfinite matrices and more than 65,535 attachments. `puppet_probe.py` independently constructs the two-attachment model from in-memory geometry, matrices and names and matches native output byte for byte.

## Optional animation data

An animation bone can contain scalar key arrays named `alpha` and `priorityoffset`, using the same `{frame, value, step?}` entries as a transform component. Native probes verify these outputs:

| Source keys at frames 0 and 2 | Stored samples at frames 0, 1, 2 | Extra mesh flag |
|---|---|---|
| `alpha`: 1 → 0.25 | `[1, 0.625562489..., 0.25]` | 4 |
| `priorityoffset`: 0 → 5 | `[0, 2.496249914..., 5]` | 8 |
| Both, with `step: true` on each destination key | alpha `[1, 1, 0.25]`, priority `[0, 0, 5]` | 12 |

`enabled: false` on a bone's animation entry sets the low bit (value 1) in that bone track's flags. It does not remove the sampled track. The binary writer preserves these flags; the older reader incorrectly rejected nonzero prefixes.

An animation's `events[]` entries need a string `name` and numeric `frame`. For example, `{"name":"end","frame":2,"value":7}` at 30 fps compiles to time `0.06666667014360428` seconds and JSON payload `{"frame":2,"name":"end","value":7}`. Additional fields remain in the payload. Entries missing `name` or `frame` are skipped in the native probe. REA's decompile of `FUN_1400ad770` confirms the frame-to-seconds conversion and serialization of the entire event object. Runtime event delivery in Windows is unverified.

The combined fixture independently builds the mesh flags, stepped transform/alpha/priority samples and event payloads from constants. It matches native output byte for byte, including signed-zero rotation values. Including morph probes below, the complete probe has 35 cases: thirty-four successful compilations that rebuild identically and one rejected source version. Nine successful files are independently constructed without native templates. Results are recorded in [../data/puppet-source-results.json](../data/puppet-source-results.json).

Two pose/path controls prevent treating every first record as an identity delta. A root authored at x=10 with source translation keys 5→15 compiles to x=15→25, so frame zero intentionally differs from the bind. A z-angle channel from +170° to −170°, supplied in radians, compiles to `[2.9670596123, 0.0044505000, -2.9670596123]`; it travels through zero along the long arc. These establish sampled values and paths, not the original runtime's layer-composition rule. The direct writer rebuilds both native outputs byte for byte.

The version-6 reader/writer also reproduces the corpus's controller tracks; source generation of controller tracks remains unverified. Morph-weight source generation is verified below. The complete layout, reserved metadata and verification coverage are documented in [mdl.md](mdl.md#mdla-animations-versions-1-3-5-6-7).

## Morph shapes and expression weights

`puppet.blendshapes[]` entries use numeric `id`, string `name`, boolean `scriptaccess` and `vertices[]`. Each changed vertex supplies a source vertex ID, string `offset` vector and numeric `alpha`. A shape retained with `scriptaccess: true` generates `MDMP0001`; a shape that is neither script-accessible nor referenced by an expression is omitted.

```json
{"id":201,"name":"Bend","scriptaccess":true,"vertices":[{"id":2,"offset":"12 0 0","alpha":1}]}
```

An animated shape can instead be retained by `puppet.expressions[]`, for example `{"id":301,"blendshapematrix":[{"x":1,"y":0,"blendshapes":{"201":1}}]}`. An animation's `expressionchannels[]` then targets expression ID 301 with `animation` scalar keys. The probe's held 0→1 weight produces `[0,0,1]`; the bone tracks remain at rest so morph playback can be tested separately from skeletal movement.

Native probes cover position changes, pure alpha changes, negative vector components, multiple shapes, modifier settings, unused-shape omission and animation. Four morph files are independently constructed from known vertex data, quantized samples and weights. See [mdl.md](mdl.md#mdmp-morph-geometry-version-1) for the 84-byte vertex format and quantization rules. The current evaluated Linux fork still ignores morph weights; see [../renderer-fork.md](../renderer-fork.md).

## What 2.9 compiles

Worked out from 2.9.74's `resourcecompiler64.exe` and checked by compiling sources with it and with `packages/puppet`, whose samples agree to three decimals.

- **Key curves.** Between two keys the value follows a cubic. A handle's `x` counts in halves of the gap and its `y` in the key's own units, so the control points are at `x × gap / 2` and `value + y`.
- **Softness** (`smoothing`) runs a spring over a clip's samples of place, turn and scale: `next = ((target − previous) · K / fps² + 1.9 previous − 0.9 before − target) · S + target`. Clips that loop run it twice, starting the second time from where the first ended.
- **`wraploop`** closes the loop at frame `length` with the first key's value, and its front handle mirrored as the back one.
- **Opacity** multiplies down from parent to child. **Priorities** are a bone's rank times 100 plus the offsets of the bones above it.
- **Ties** are `blendrules` on the bone that is tied, not in its `constraints`. `mode: "origin"` takes only the place.
- **Joint limits** compile to `ikrminl` and `ikrmaxl` from the angle between the two bones: `π − max` to `π − min` where the chain bends left, and `min − π` to `max − π` where it bends right.
- **Reference pose.** An island of the mesh is moved by the pose of the bones that sit on it, so weights shared with a neighbour's bone don't stretch it.
- **Clipping masks** compile to a record per mask: `u64` id, the texture's name, `u32` flags (1 brightens, 10 shows the outside, 4 hides the painted parts), then the clipped parts and the parts painted. The compiler wrote none for the sources tried, so this is from the reader in `wallpaper64.exe` only.
- **Appearances** need `shapes` with bounds and anchors that were not worked out. This app compiles them as morphs that fold the other drawings away, which any version of the format can hold, and leaves the source out when exporting such a puppet for Wallpaper Engine.

## Installed Linux renderer

`bun dev/maker/puppet-runtime.ts <puppet_probe.py output directory>` writes six isolated scenes and captures each through the real renderer. Run it on a virtual display with the environment described in [../prototype.md](../prototype.md). It measures pixel differences and the bounds of the fixture's red image, and records the renderer library's hash so the result is tied to that build.

Measured with `linux-wallpaperengine-git r627.b016d7d1-1`, library SHA-256 `8c8770e2c71400cfbbd58b5872d66396a587ebdf55e9022d162feeffcea832db`:

| Scene | Visible red pixels | Capture bounds (x and y) | Difference from rest mesh |
|---|---:|---|---:|
| flat image | 4,096 | 96–159 | 9.375% |
| version-23 mesh without a clip | 4,096 | 128–191 | 0 |
| same mesh with the verified translation clip | 4,096 | 128–191 | 0 |
| version-23 mesh with one corner warped | 3,072 | 128–191 | 1.5625% |
| version-13 warped mesh | 4,096 | 96–159 | 9.375% |
| missing mesh file | 4,096 | 96–159 | 9.375% |

The modern mesh is consumed: changing its vertices changes the rendered silhouette. The translation clip is not played: after the clip should have reached x=20, its pixels equal the no-clip control. Version 13 falls back to the ordinary flat image, as does a missing file. These successful PNG captures alone must not be taken as proof that an animation or even a model file was used. Measurements are saved in [../data/puppet-runtime-results.json](../data/puppet-runtime-results.json).

The source at the installed package's commit explains this. [`CImage::loadPuppetMesh`](https://github.com/Almamu/linux-wallpaperengine/blob/b016d7d1fdcf4e5fd2f9c9fa420a8aaa07fee02d/src/WallpaperEngine/Render/Objects/CImage.cpp#L425) accepts `MDLV0021` and `MDLV0023`, assumes 80-byte vertices and uploads positions/UVs/indices. It uses the `MDLS` marker only as the end of the mesh search; it does not decode skeletons or clips. `animationLayers` is stored by the object parser but has no rendering consumer in that commit. [`updatePuppetPositionBuffer`](https://github.com/Almamu/linux-wallpaperengine/blob/b016d7d1fdcf4e5fd2f9c9fa420a8aaa07fee02d/src/WallpaperEngine/Render/Objects/CImage.cpp#L535) adds half the image size to the raw positions; the captures show a corresponding 32-pixel x/y displacement for this 64×64 fixture compared with the flat image.

Consequences for the maker backend: a version-13 writer is useful for format research but cannot preview a warp through this installed renderer. A version-23 writer can preview static deformations. Skeletal animation needs renderer support, and placement compatibility needs resolving before promising editor-equivalent output. The generated files should not be distorted to conceal a renderer mismatch.

Not verified: reopening generated source in the Windows puppet editor or playing it in the Windows renderer, parenting with nonzero rest rotations or more than two bones, clipping masks, simulation/IK, expressions, blend shapes, runtime event delivery, or editing and recompiling an existing workshop puppet through the editor. The two-bone source and compiled hierarchy are now checked by native probes; the direct modern binary writer is documented in [mdl.md](mdl.md#modern-direct-writer).

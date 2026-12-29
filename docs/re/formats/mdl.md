# `.mdl` model and puppet format

Wallpaper Engine 2.8.52. A `.mdl` holds one or more meshes and, for puppets, a skeleton, animations and editor data. The compiler writes `MDLV0023`. Tool: `dev/re/tools/mdl.py`.

Sources: the engine's reader `wallpaper64.exe` `FUN_14025d920` (code), 95 files on this machine (28 in the install, 67 in workshop packages; versions 4, 13, 14, 16, 17, 19, 21, 23, 26), and files freshly built with the real compiler from known OBJ input (run).

All values are little endian. A "string" is zero-terminated UTF-8. A "blob" is a `u32` byte count followed by that many bytes.

## Status

| Part | State |
|---|---|
| Header and mesh block | Decoded. All 95 files parse; a writer for static meshes reproduces the compiler's output byte for byte on a test quad. |
| Section framing | Decoded. Every file walks cleanly from section to section to the end. |
| `MDLS` skeleton | Decoded for 63 of 64 files. |
| `MDLA` animations | Headers/bone tracks decoded for all 61 files. All 40 version-6 sections (78 clips) decode and rebuild byte for byte, including optional controller and morph-weight tracks. Some metadata words remain unnamed. |
| `MDAT` attachments | Decoded (5 files); modern writer verified with native single/multiple attachments and bone-ID mapping. |
| `MDLE0002` | Decoded: original local bone matrices before applying the source reference pose. All 22 corpus sections decode. |
| `MDMP0001` | Sparse quantized morph geometry decoded and written; checked against native position/alpha/animation/modifier fixtures and the corpus morph file. |
| Version 13 puppets | Fully decoded: all 10 files rebuild byte for byte from their decoded fields (`mdl.py stats`). |
| Common version 23 puppets | Direct writer for one 80/84-byte skinned mesh, `MDLS0004`, optional `MDAT0001`, sampled `MDLA0006`, sparse `MDMP0001` and optional `MDLE0002`. Thirty-four workshop files rebuild byte for byte; IK remains unsupported. |
| Versions 24 to 26 | Parse with one assumption, see below. The 2.8.52 engine was not checked for whether it accepts them. |

## File layout

```
char[9]  "MDLVnnnn\0"         version = the four digits
u32      vertex_format        used for every mesh when version < 15
u32      skin_count           materials per mesh (1 in 94 files, 2 in one)
u32      mesh_count
mesh[mesh_count]
u8[8]    unknown              version >= 24 only (zero in all 4 files; an assumption from data)
sections                      version >= 13 only
```

### Mesh

```
string   material[skin_count]     material JSON path, e.g. "materials/models/sphere/sphere.json"
u32      flags                    version >= 4. 0 in 111 of 112 meshes, 0x1000 in one
u32      flags_extra              only when flags & 2
f32[3]   bounds_min               version >= 17
f32[3]   bounds_max               version >= 17 (all zero in puppets)
u32      vertex_format            version >= 15
blob     vertices                 size is a multiple of the vertex stride
blob     indices                  u16 triangle list
u8       has_vertex_set           version >= 21
  u32    vertex_set_count         when set: 1 in all 23 files that have it
  blob   vertex_set               12 bytes per vertex (original xyz positions in reference-pose fixtures)
u8       has_parts                version >= 21
  blob   parts                    when set: 16-byte records
u32      part_group_count         version >= 23. 0 in every file; the record layout is not decoded
```

A part record is `u32 id, u32 unknown (0), u32 first_index, u32 index_count`. In all 43 files that have parts, the ranges are contiguous and add up to the whole index buffer. These are the puppet's layers.

### Vertex format

The format is a bit mask. Attributes are stored in the order of this table, which is the engine's own table (`wallpaper64.exe` data at `0x1404809a0` sizes and `0x140480a10` masks).

| Bit | Bytes | Content |
|---|---|---|
| 0x1 | 12 | position, 3 floats |
| 0x10000 | 16 | position xyz plus a morph-row float: 0 means unaffected, positive integers select one-based sparse rows |
| 0x2000000 | 12 | unknown |
| 0x2 | 12 | normal, 3 floats |
| 0x4 | 16 | tangent, 4 floats (w is the handedness, ±1) |
| 0x800000 | 16 | bone indices, 4 `u32` |
| 0x1000000 | 16 | bone weights, 4 floats |
| 0x8 / 0x10 / 0x20 | 8 / 12 / 16 | texture coordinate 0 as 2, 3 or 4 floats |
| 0x40 / 0x80 / 0x100 | 8 / 12 / 16 | texture coordinate 1 (names inferred from the pattern) |
| 0x200 / 0x400 / 0x800 | 8 / 12 / 16 | texture coordinate 2 |
| 0x1000 / 0x2000 / 0x4000 | 8 / 12 / 16 | texture coordinate 3 |
| 0x20000 / 0x40000 / 0x80000 | 8 / 12 / 16 | unknown |
| 0x100000 / 0x200000 / 0x400000 | 8 / 12 / 16 | unknown |
| 0x8000 | 16 | colour, 4 floats (`a_Color`) |
| 0x4000000 | 8 | puppet shadow data (`a_PuppetShadowData`) |
| 0x8000000 | 4 | colour, 4 bytes (`a_Color4u`), last in the vertex |

The names, sizes and bits are a table in `wallpaper64.exe` 2.9.74 at `0x1405d4e90` to `0x1405d4fe0`.

Formats in the corpus:

| Format | Stride | Use |
|---|---|---|
| 0x9 | 20 | static: position, uv |
| 0xb | 32 | static: position, normal, uv |
| 0xf | 48 | static: position, normal, tangent, uv |
| 0x27 | 56 | static with a 4-float uv |
| 0x1800009 | 52 | puppet, versions 13 to 16: position, bone indices, bone weights, uv |
| 0x180000f | 80 | puppet, version 19 and later: position, normal, tangent, bone indices, bone weights, uv |

Texture coordinates are stored with v pointing down: the compiler writes `1 - v` of the OBJ value (run).

## Sections

After the meshes, files of version 13 or later hold a list of sections:

```
repeat:
    string  tag          "" ends the list; otherwise four letters and four digits
    u32     end          absolute file offset of the end of this section
    ...                  section body, up to end
```

The engine compares only the four letters. A file without a skeleton still has the single terminating zero byte. Nine old files are padded with zeros to exactly 1 MiB after that terminator.

Sections seen, in file order: `MDLS`, `MDAT`, `MDLA`, `MDMP`, `MDLE`.

### `MDLS` skeleton (versions 1 to 4)

```
u32      bone_count
bone[bone_count]:
    string  name              empty in most files
    u32     kind              1 in 745 bones, 0 in 21, 3 in 3
    i32     parent            -1 for a root
    blob    matrix            64 bytes: 4x4 float matrix, translation in elements 12..14 (local to the parent)
    string  simulation        JSON text with physics settings, or empty
```

For `MDLS0004`, the tail is now decoded against the compiler writer (`FUN_140020260`) and native fixtures:

```
u16      controller_count
controller[controller_count]:
    string  name
    i32     parent
    u32     kind
    f32[16] matrix             no blob length prefix here
u8       extra_matrices       when set: one f32[16] matrix per bone; compiler writes 0
u32      blend_rule_count     nonzero rules are outside the current decoder/writer
u16      ik_base_count        nonzero records are outside the current decoder/writer
u16      ik_set_count         nonzero records are outside the current decoder/writer
u8       has_bone_bounds
    bone_count records: f32[3] half_size, f32[16] matrix
u8       has_priority_order
    bone_count u32 entries    bone indices sorted for drawing
u8       has_draw_priorities
    bone_count i32 entries    computed priorities, not the raw source priorityoffset fields
```

Controller fields and the optional extra matrix array come from code; the normal compiler fixtures have no controllers or extra matrices. The 76-byte bound records are computed from weighted vertices in the loader, with a 0.5 half-size and identity-plus-0.5-translation fallback. The priority arrays are verified by changing source priorities and offsets, including a negative value. The writer accepts explicit decoded metadata; its defaults reproduce the simple compiler fixtures.

The older version-2/3 tail remains only structurally sized by the reader. Its field meanings have not been brought up to the version-4 evidence standard. A nonempty IK block remains undecoded even when the preceding controller records can be read.

### `MDLA` animations (versions 1, 3, 5, 6, 7)

```
u32      animation_count
animation[animation_count]:
    u64     id
    string  name
    string  mode              "loop" in 95 of 96 animations, "single" in one
    f32     fps
    u32     frame_count
    u32     flags             exposed as `unknown` by the tool; 0 in this corpus
    u32     track_count       equals the bone count in every file
    track[track_count]:
        u32   flags           1 when disabled in a native source probe; 0 in the corpus
        blob  frames          (frame_count + 1) records of 36 bytes
    ...     tail              version-specific layout below
```

A frame is nine floats: position xyz, rotation xyz (Euler angles in radians), scale xyz.

The tail holds optional per-animation data. When it is empty it is all zeros and has a fixed size: 4 bytes in `MDLA0001`, 9 in `MDLA0003`, 34 in `MDLA0005`, 35 in `MDLA0006`. Versions 1/3/5 retain the empty-tail decoder; the version-6 layout is now decoded against the native writer (`FUN_140020260`) and reader (`wallpaper64.exe`, `FUN_14025d920`):

```
transform_track[controller_count]    count from the preceding skeleton
scalar_track[blend_rule_count]      count from the preceding skeleton
u32      texture_track_count
scalar_track[texture_track_count]
u8       has_bone_alphas
  scalar_track[bone_count]          when set
u8       has_mesh_morphs
  mesh_count records when set:
    u32  flags
    when flags & 1:
      f32  scale                   supplied from the mesh; meaning not fully established
      u16  weight_track_count
      weight_track[weight_track_count]:
        u16   morph_index
        blob  weights              f32 per frame, including the end frame
u32[6]   parameters                raw metadata words; semantics not established
u8       has_draw_priority_tracks
  scalar_track[bone_count]          when set
when animation flags & 1:
  u16, u32[4]                      conditional reference record; writing is unverified and rejected
u32      event_count
event[event_count]:
    f32    time_seconds
    string payload                 compact JSON for native PUED0002 event inputs
```

A `transform_track` is `u32 flags, blob frames`, with 36 bytes per frame. A `scalar_track` is `u32 flags, blob values`, with four bytes per frame. Both have `frame_count + 1` records. Native fixtures verify bone alpha and draw-priority samples, disabled-track flag 1 and event payloads. Alpha tracks also set mesh flag 4; draw-priority tracks set mesh flag 8. A combined fixture independently constructed from sampled data and events matches every native byte, including signed zero in the rotation samples.

The low-level writer accepts raw sample bytes (flags default to zero) or `{flags, data}` track records. Callers supplying alpha or draw-priority tracks must also supply the corresponding mesh flags. It validates track counts, sample lengths, finite sample values and event times. Section readers are bounded by the stored section end, so an event string cannot consume a terminator from the following section.

The two previously partial sections are now fully walked: `rw_puppet.mdl` has two controller tracks per clip, while the last clip in `后兔3_puppet.mdl` has a mesh morph-weight track. All 40 modern animation sections, containing 78 clips, rebuild exactly even though these two whole models still contain unsupported IK or morph geometry. Texture/blend scalar track framing comes from native code; nonempty examples have not been generated. Event timing and payload serialization are verified by compilation, not by Windows playback. The six metadata words and conditional reference record have known positions but unresolved semantics.

`rebuild_animation_section` verifies these bodies independently of whole-model support. The whole-model writer verifies that active morph weights refer to supplied shapes and use the same scale as their `MDMP` geometry.

**Version 7** (Wallpaper Engine 2.9) is version 6 with two changes: a clip whose flags have 4 set loops without its last frame's record, as that is the first one again, and a `u32` follows each clip's events. About 11 bytes at the section's end are not understood and are skipped.

### `MDAT` attachments (version 1)

```
u16      count
attachment[count]:
    u16     bone
    string  name
    f32[16] matrix
```

The native writer (`FUN_140020260`) emits this section between `MDLS` and `MDLA`, only when at least one attachment exists. The puppet loader (`FUN_14000e2c0`) reads `puppet.attachments[]`, maps each entry's `parent` source bone ID to a compiled bone index and retains its `name` and `transform` matrix. A two-bone native fixture with IDs 11/22 maps parent 22 to index 1; its matrix is unchanged despite the nonzero bone origins. Multiple records preserve their order and UTF-8 names. Unmatched parent IDs and empty names are omitted by the compiler. The direct writer accepts compiled indices and rejects invalid indices, empty names and nonfinite/malformed matrices. Runtime attachment placement in Windows remains unverified.

Scene files refer to these records by name: in workshop `3426865175`, object 137 has `parent: 22` and `attachment: "Attachment"`. Parent object 22 uses `models/fll.json`, which points to `models/fll_puppet.mdl`; that model contains an attachment named `Attachment` on compiled bone 22. Four scene objects in three workshop projects use this pattern. The scene's `parent` is an object ID, distinct from the source attachment's bone ID and the compiled attachment's bone index.

### `MDMP` morph geometry (version 1)

The native compiler writer (`FUN_140020260`) and reader (`wallpaper64.exe`, `FUN_14025d920`) establish this layout, repeated once per mesh:

```
u16      shape_count
when shape_count > 0:
  f32    scale
  u32    sparse_vertex_count
  shape[shape_count]:
    u64     id
    string  name
    blob    positions          sparse_vertex_count × 3 × i16
    blob    normals            same size, only when mesh flags & 0x400
    blob    tangents           same size, only when mesh flags & 0x800 (reader-derived)
    blob    alphas             sparse_vertex_count × i16, only when flags & 0x1000
    when flags & 0x2000:
      u32   modifier_bone
      u32   modifier_mode
      f32   start_distance
      f32   end_distance
```

Native PUED0002 probes emit the 84-byte `0x181000e` vertex format. Its position is four floats; bone indices, weights and UVs move to offsets 44, 60 and 76. The position's fourth component selects the sparse morph row; the four-vertex fixture emits `[0, 0, 1, 0]` when only vertex 2 changes. Two shapes affecting source vertex IDs 0 and 2 emit rows `[1, 0, 2, 0]`. Mesh flag `0x1000` enables the alpha array even when every alpha is 1.

The scale is at least 1 in generated fixtures and is the largest displacement-vector length across the retained shapes: `(12,0,0)` yields 12, `(-3,4,0)` yields 5, and a pure alpha change yields 1. The writer quantizes a displacement component as `truncate(float32(clamp(float32(component / scale), -1, 1) * 32767))`; alpha uses scale 1. `quantize_morph` reproduces those float32 stages. The binary encoder accepts quantized integers, preserving exact corpus bytes without a lossy decode/requantize cycle.

Four morph models are independently built from known geometry, quantized offsets/alphas and sampled weights, without native templates, and match the compiler exactly. Multiple shapes, modifier fields and unused-shape omission are additionally checked through native compilation. Normal/tangent branches come from code rather than generated examples. The direct writer validates sparse rows, array lengths, integer ranges, modifier bone references and weight-to-shape references. Linux morph playback remains to implement in the evaluated fork; format success does not establish playback success.

### `MDLE` original bone matrices (version 2)

```
blob     original_matrices     one f32[16] local matrix per skeleton bone
```

The native writer (`resourcecompiler64.exe`, `FUN_140020260`) writes a single blob whose size is the matrix-vector size rounded down to a multiple of 64. All 22 corpus sections contain exactly `bone_count * 64` bytes plus the four-byte blob length.

The puppet loader (`FUN_14000e2c0`, reference-pose block near `0x1400183cf`) copies the original bone matrices into this array before replacing `MDLS` transforms with the source reference pose. Native probes verify both single-bone and parented cases, with and without animation. A source root at x=10 plus a reference translation of 20 produces an `MDLS` translation of 30 and an `MDLE` translation of 10. The mesh moves by 20; the extra vertex set preserves the original positions. Sampled animation translations remain based at 10. An unmatched source bone ID produces no `MDLE` section. See [puppet-source.md](puppet-source.md#reference-pose) for source syntax and limits.

## How a puppet is wired into a project

From workshop files (all 67 puppet models in the corpus follow this naming):

```
models/<name>.json            {"autosize": true, "cropoffset": "119.5 -74.0", "material": "materials/<name>.json", "puppet": "models/<name>_puppet.mdl"}
models/<name>_puppet.mdl      the mesh, skeleton and animations
materials/<name>.json         an ordinary image material; the texture is the layer image
scene.json object             "image": "models/<name>.json", "animationlayers": [{"id": 1064, "animation": 1039, "name": "Animation 1", "rate": 1.0, "blend": 1.0, "additive": false, "visible": true}]
```

`animationlayers[].animation` is the `id` of an animation in the file's `MDLA` section (checked: 1039 in both places).

Vertex space, measured on a version 13 puppet whose image is 3601x2012: positions are in image pixels relative to the image centre with y up, and the texture coordinate is exactly `u = x / width + 0.5`, `v = 0.5 - y / height`. The four bone weights of every vertex add up to 1 and the bone indices point into the `MDLS` bone list. Bone matrices are relative to the parent bone.

## Writing

A static mesh is enough for a 3D model layer and is simple to write. `mdl.py from-obj` emits:

```
"MDLV0023\0"
u32 0x9, u32 1, u32 1
string material
u32 0                      flags
f32[6] bounds
u32 0x9
blob vertices              position (3 floats), uv (2 floats, v flipped)
blob indices               u16
u8 0, u8 0                 no vertex set, no parts
u32 0                      no part groups
u8 0                       end of sections
```

For a one-quad OBJ this is byte-identical to what `resourcecompiler64.exe -mdl` writes. For a cube the compiler keeps 24 vertices where `mdl.py` merges them to 20; the geometry is the same.

An image layer without warp needs no `.mdl` at all (see [../native.md](../native.md)).

The oldest puppet writer (`serialize_puppet_v13`) emits:

```
"MDLV0013\0"
u32 0x1800009, u32 1, u32 1
string material
u32 0                      flags
blob vertices              52 bytes each: position 3f, bone indices 4 u32, bone weights 4f, uv 2f
blob indices               u16
"MDLS0001\0", u32 end, u32 bone_count, bones (name, kind 1, parent, 64-byte matrix blob, simulation "")
"MDLA0001\0", u32 end, u32 animation_count, animations (header, one track per bone, then 4 zero bytes)
u8 0                       end of sections
```

In the version-13 corpus files, the first frame of each track equals the bone's rest translation. The wider corpus and native initial-pose control also contain deliberately posed first frames; sampled records are absolute local bone transforms, not guaranteed identity offsets.

The engine's reader has explicit branches for these old versions and ten subscribed workshop wallpapers still ship version 13 puppets, so the engine is expected to load such a file. That was not tested in the Windows renderer. The installed Linux renderer rejects version 13 and falls back to a flat image; version 23 static deformations work, but skeletal animation does not. See [puppet-source.md](puppet-source.md#installed-linux-renderer). Newer puppet files add normals and tangents, the part table, the 12-byte vertex set and the `MDLE` section, none of which a version 13 file has.

### Modern direct writer

`serialize_puppet_v23(material, vertices, indices, skeleton, animations=(), mesh=None, original_matrices=None, attachments=(), morphs=None)` writes a modern puppet directly, without Wine or a compiler. Geometry is supplied as 80-byte skinned vertices, or 84-byte vertices for sparse morphs, and u16 triangles. The skeleton uses the decoded version-4 fields above; clips take already sampled 36-byte local-transform records. Attachments emit `MDAT0001` after the skeleton, morph geometry emits `MDMP0001` after animations, and original matrices emit `MDLE0002` last. This is a binary writer, not a source-keyframe interpolator, rigging solver or normal/tangent generator.

The default output has one skin and one mesh, zero puppet mesh bounds, one part covering the index buffer, no extra vertex set, and compiler-shaped default bone metadata. Explicit mesh metadata can retain a vertex-set blob and part ranges. A vertex set must contain one finite xyz record per mesh vertex; original matrices must contain one finite 4×4 matrix per bone. Parent cycles, nonexistent weighted bones, nonfinite vertex data, invalid weight sums and out-of-range triangle indices are rejected. Unsupported advanced skeleton/animation content is rejected rather than omitted by the rebuild helper.

```sh
python3 -I -B dev/re/tools/mdl.py sample-v23 out.mdl
python3 -I -B dev/re/tools/mdl.py sample-v23 warped.mdl --warp
python3 -I -B dev/re/tools/mdl.py verify <folder-or-file> [...]
python3 -I -B dev/re/tools/puppet_probe.py
```

Both `sample-v23` outputs are constructed from in-memory geometry and a rest skeleton, without reading a compiler-generated template. They are byte-identical to matching native compiler fixtures. Nine independently built samples match native output exactly. Thirty-four native positive fixtures rebuild byte for byte, covering geometry, clips, parenting, draw priorities, reference poses, attachments, alpha, events and morphs.

Across 67 workshop files, `verify` rebuilt 44 whole files byte for byte: ten version-13 files and thirty-four version-23 files. It preserves the old files' trailing zero padding. Twenty-three files are unsupported: 22 use other outer versions, and one modern file contains IK. The command separately verifies all 40 `MDLA0006` sections (78 clips), including the unsupported model's clips. See [../data/mdl-roundtrip-results.json](../data/mdl-roundtrip-results.json) for hashes and per-file/section results. Corrupt supported inputs fail verification. This is not a claim that all workshop puppets can be edited or regenerated.

## The compiler's `-mdl` mode

Confirmed by running it:

- The input path must contain a folder named `models`. Without one the process loops forever, even for a bare file name. `-i models\tri.obj -o models\tri.mdl` with the working directory one level up works.
- Options come from `<model name>.json` next to the source (`models/tri.json`). `{"normals": true, "tangentspace": true}` changes the vertex format from 0x9 to 0xf. Other keys read by the compiler (`FUN_140020260`, code only): `skinning`, `seconduvchannel`, `normalizeuvs`, `skins`, `materialbasedirectory`, `materialdirectory`.
- The material path written into the file is `materials/models/` + `materialdirectory` + the OBJ material name + `.json`. The compiler does not create that material file.

Puppets go through the same mode. When the input's extension is `.json`, the compiler loads it as puppet editor data (`FUN_14000e2c0`, which also opens the layer's `.tex`) instead of calling the model importer (`FUN_1400a5370`). The UI binary holds the matching names `_puppet.json` and `_puppet.mdl`, so the editor's puppet source is `models/<name>_puppet.json`. A minimal editable source has now been reconstructed and compiled successfully, including skinned geometry, a root bone and sampled keyframes; see [puppet-source.md](puppet-source.md). The reference writer is `mdl.py sample-source`, and `puppet_probe.py` checks it against the real compiler.

`.json` is also in the engine's list of model source extensions. So if a `_puppet.json` sits next to a `_puppet.mdl` that is older than it or is not `MDLV0023`, the engine will try to recompile it. A hand-written puppet `.mdl` should ship without that source file, as workshop packages do.

## Not confirmed

- Uses of the 12-byte-per-vertex extra set outside the verified reference-pose case and bone `kind`.
- The part group records (`part_group_count` is 0 in every file).
- The older version-2/3 skeleton tail semantics, nonempty blend rules and IK blocks, and the runtime meaning of the optional extra matrices. Controller layout is read from code but not independently generated by the source probe.
- Runtime semantics of the six animation metadata words and the conditional animation reference record. Morph modifier behavior and normal/tangent morph branches lack playback confirmation. Nonempty texture/blend scalar tracks are code-derived rather than native-fixture verified. The tag `PUED0002` exists in the binaries but in no `.mdl` of the corpus.
- The eight bytes added in version 24 and whether engine 2.8.52 loads versions above 23.

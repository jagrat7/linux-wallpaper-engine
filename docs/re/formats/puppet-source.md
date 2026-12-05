# Editable puppet sources: PUED0002

Wallpaper Engine 2.8.52 accepts hand-written `models/*_puppet.json` files through `resourcecompiler64.exe -mdl`. This is the editable source, distinct from the compiled `MDLV` container. The source version is the string `"PUED0002"`. A wrong version returns exit code 24; missing data generally returns 2, and an unreadable texture returns 1.

Evidence: REA 7.0.0 with Ghidra 12.2, `FUN_14000e2c0` (67,286 bytes); channel helpers `FUN_14000c5b0`, `FUN_14000c300` and `FUN_1400ad0a0`; real compiler execution through `dev/re/tools/rc.sh`. The compiler SHA-256 is `c97fb3790a602a11c73e554932ebeccc3041ed0d4fae484abc9f778421d11f64`. Reproducer: `python3 -I -B dev/re/tools/puppet_probe.py`.

## Source structure

`mdl.py sample-source <out.json>` writes the smallest source verified here: a 64×64 quad, one root bone and a two-frame translation clip. It must live under `models/`, with a compiled `materials/picture.tex` present. The probe creates both in an isolated project.

| Location | Fields verified by compilation |
|---|---|
| root | `version: "PUED0002"`, `skinning: true`, `materialbasedirectory: "materials/"`, `puppet`, `animations[]` |
| `puppet` | `texture: "../materials/picture"`, `material: "picture"`, `vertices[]`, `faces[]`, `bones[]` |
| vertex | integer `id`; string vectors `position`, `offset`, `uvs`, `indices`, `weights`; integer `vertexisland` |
| face | three zero-based offsets into `vertices[]` |
| bone | `name`, string vectors `origin`, `angles`, integer `parent` (`-1` for the root) |
| animation | numeric `id`, `fps`, `length`; string `name`, `mode` (`single` tested); `bones[]` |
| animation bone | zero-based bone `id`; `origin`, `angles`, `scale` channel objects |
| channel object | `c0`, `c1`, `c2`: arrays of `{frame, value}` keyframes; `step: true` on a keyframe selects a held segment into that key |

`animations` belongs at the root, beside `puppet`. An `animations` member inside `puppet` does not produce an animation section.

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

The probe checks actual compiled geometry, skin weights, bone/animation sections, translation sampling, rest-pose addition, rotation values, held segments and the wrong-version exit code. It retains the generated sources, compiled files, compiler logs and `results.json` under a fresh `dev/re/out/puppet-source-*` directory. A checked-in measurement is in [../data/puppet-source-results.json](../data/puppet-source-results.json).

The full loader's pseudocode is available through REA with a larger payload allowance:

```sh
REA_GHIDRA_DECOMPILE_MAX_PAYLOAD_MIB=256 dev/re/rea.sh function \
  dev/re/out/bin/resourcecompiler64.exe 0x14000e2c0 --provider ghidra \
  --detail summary --json --evidence_output dev/re/out/puppet-loader-evidence.json
```

That produced 451,300 characters of pseudocode; the default 50 MiB allowance produced assembly and references but no pseudocode. Raw decompiles remain ignored.

Not verified: reopening the generated source in the Windows puppet editor, rendering this new compiled puppet, multiple bones and parenting, clipping masks, simulation/IK, expressions, blend shapes, animation events, or editing and recompiling an existing workshop puppet. The loader references those additional structures, but the sample does not reconstruct them.

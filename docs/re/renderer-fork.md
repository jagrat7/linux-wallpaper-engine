# Linux renderer fork evaluation

The maker targets Linux authoring and playback. The native Wallpaper Engine compiler is a format oracle, not the runtime target. The user authorized adopting existing Linux renderer forks and maintaining our own engine changes when needed.

The selected experimental base is [portghost-dev/linux-wallpaperengine](https://github.com/portghost-dev/linux-wallpaperengine), pinned to `b7e2297601d8a81a12615822e2011410d3bff164`. Our changes are commits on [jagrat7/wallpaperengine](https://github.com/jagrat7/wallpaperengine), a fork of that fork, checked out as the `dev/re/renderer` submodule. Builds go to ignored `dev/re/out/renderer-build/`; the installed renderer and desktop configuration are unchanged. This is a development candidate, not a replacement installed system-wide.

## What has been proved

Three renderer variants captured the same generated 64×64 image fixtures on a virtual X11 display. The window and scene were 256×256. An independent GL probe identifies the context as NVIDIA GeForce RTX 5070, driver 615.78.08, OpenGL 4.6. These frame checks establish behavior on these inputs; they are not a general performance benchmark.

| Check | Installed `r627.b016d7d1` | Fork at pinned commit | Fork + our named-bone fix |
|---|---|---|---|
| Rest mesh x bounds | 128–191, displaced from plain image | 96–159, aligned | 96–159, aligned |
| Named-bone translation at clip end | No movement | No movement | 116–179: expected +20 pixels |
| Version-13 warped silhouette | Falls back to 4,096-pixel square | 3,072-pixel warp | 3,072-pixel warp, with clip movement |
| Morph-only animated shape | No shape change | No shape change | No shape change |

The named-bone patch replaces fixed padding assumptions with the actual zero-terminated bone-name and simulation strings, and bounds reads to the skeleton section end. The standalone C++ probe runs the fork's real parser and skinning code. Across 67 corpus model files, 64 contain skeletons; skeleton-count matches rise from 44 to 64, and models recognized as animated rise from 42 to 61. The three static model files remain outside this parser. At this initial checkpoint, the complex `rw_puppet.mdl` still yielded one of eight clips because the fork heuristically skipped animation tails. The bounded parser below fixes that truncation.

The change is commit [`452d62a`](https://github.com/jagrat7/wallpaperengine/commit/452d62a86521e2c8584d040847428f8110f63cab). Neon independently reviewed the source, native fixtures and before/after corpus records. It found no regressions in the previously parsed models and confirmed this as a correct minimal fix. It also identified substantial existing gaps; the fork must not be treated as complete merely because the initial frames render.

Normalized parser, capture and resource evidence is recorded in [data/renderer-fork-results.json](data/renderer-fork-results.json), including exact shared-library hashes. Initial 1920×1080 capture runs sampled 96 MiB of per-process GPU memory for the installed renderer and 38 MiB for both fork variants; peak RSS was approximately 218–220 MiB and 176–177 MiB respectively. This is one startup-and-three-frame run on each of three simple scenes, with other desktop applications running. It does not establish steady-state FPS, heavy-effect throughput or representative VRAM savings. The named-bone patch itself is a correctness fix, not a measured optimization.

`renderer_benchmark.py <spec.json>` records per-child CPU time and peak RSS through `wait4`, and optional per-process NVIDIA memory samples. The spec supplies `display`, `assets`, `projects` (name to absolute folder path) and `renderers` (label, binary and library paths); `window` defaults to `0x0x256x256`. A completed PNG ends each measured process with SIGTERM, matching the maker's screenshot lifecycle. Screenshot mode does not exit on its own; waiting for natural exit measures an unintended long-running process. The installed renderer should be launched through `/usr/bin/linux-wallpaperengine`, which also supplies its bundled-library environment.

## Bounded parser checkpoint

The [parser checkpoint commit `acd2755`](https://github.com/jagrat7/wallpaperengine/commit/acd27551a7e51d4fc73cd1fce478a10813641e01) builds on the named-bone fix and replaces byte-marker searches and animation-padding guesses with a sequential mesh/section walk. It reads all meshes to locate the section table, respects absolute section ends, handles the verified version-1/3/5 empty tails and version-6 optional tracks/events, and rejects malformed framing instead of retaining a partial clip list. Known MDLS0002/3 tails and non-IK MDLS0004 tails must fill their section exactly. Nonzero IK metadata remains opaque within its bounded section; this does not validate or implement IK. It also fixes the position4 vertex layout used by morph-bearing meshes; morph deformation itself remains unimplemented.

All 64 skeleton models in the 67-file corpus still parse. Their bone counts and every clip ID/count match the independent format decoder, including all eight `rw_puppet.mdl` clips. The same three static, non-skinned models remain unsupported. A real native-compiled two-clip fixture puts alpha, draw-priority and event data before the second clip, embeds section marker text in names, and preserves ID `4294967397`. This proves 64-bit model parsing; scene animation settings still use a signed 32-bit value in the fork, so selection of that large ID through `scene.json` is not established.

The real C++ parser/evaluator passes 106 fixture/corpus checks, including invalid parents, singular/non-finite matrices, invalid section ends, oversized frame/channel counts, non-finite samples/FPS, weighted bone references, duplicate clip IDs, and truncated or extra skeleton-tail data. Zero-weight bone-index slots remain unrestricted. Zero-frame clips sample frame zero without modulo-by-zero. ASan and UBSan report no findings across the 106 cases and over 3,072 deterministic truncation/bit-flip inputs derived from the native multi-clip fixture, disabled track and complex corpus puppet. This is bounded mutation coverage, not an exhaustive fuzzing claim.

Twelve real Linux frame captures retain the earlier rest/warp behavior. Disabled tracks now remain at x=96–159 rather than moving 20 pixels. Selecting clip 202 after a nonempty first-clip tail places the fixture at x=136–199, the expected 40-pixel translation. Alpha, draw priorities and events are consumed for framing but do not yet affect playback. Morph-only fixtures still do not deform.

```sh
python3 -I -B dev/re/tools/puppet_renderer_verify.py <native-fixture-directory> dev/re/out/unpacked
# After building a sanitizer-instrumented probe:
dev/re/out/puppet-renderer-probe-asan --mutate <model.mdl> [...]
```

The verification helper uses the native compiler in the existing private Wine prefix, then checks the real fork parser and skinning evaluator. Generated sources, malformed binaries, logs and normalized results stay in ignored `dev/re/out/`. `puppet-runtime.ts --tracks` adds disabled, metadata-heavy and second-clip captures; supply the native fixture set plus the verification helper's `multi-tail-playback.mdl` in one isolated input folder.

The initial independent Neon review confirmed the format work and found missing validation in known skeleton tails, a potentially overflowing legacy skip, unchecked weighted bone references, and repeated scans for duplicate IDs. The follow-up validates the known tails to their exact end, bounds counts before multiplication, rejects positive-weight references to absent bones, and uses a hashed ID set. It also rejects ambiguous primary-UV layouts, stops failed event reads promptly and removes an unused logging include. The empty-buffer guard and correctly located oversized-frame mutation had already been fixed while the review was running; the old scratch script was superseded by the tracked verification helper.

## Animation-layer investigation

An Opus 5.5 source/corpus review proposed anchoring every layer to `bindLocal` and adding only `sample - record0`. Real captures falsify that rule. For Giyuu (`2696556416`), the existing evaluator assembles an intact character that matches the published preview; the proposed rule separates the body into atlas-like pieces. For template (`2986534954`), the existing evaluator places David beside Lucy, while the proposed rule moves him away. Both affected files lack `MDLE`; their differing frame-zero values encode real poses and must not be discarded as stale metadata.

The comparison used both complete scenes and isolated puppet layers with effects removed. Complete-scene scripts/effects can obscure geometry differences, so the isolated frames are the decisive evidence. A no-animation-layer control retains the separated bind-space geometry. The experimental change was saved under ignored `dev/re/out/` and reverted; it is not part of the parser commit. The revised runtime below now supersedes that rejected trial while preserving its counterexamples.

A native compiler probe with source rotation keys of +170° and −170° (supplied in radians) produces sampled z rotations `[2.9670596123, 0.0044505000, -2.9670596123]`. The compiler travels through zero, taking the long arc. This argues against adding shortest-arc wrapping or quaternion interpolation to these sampled tracks. It does not establish the original runtime's layer-weighting rule. Scale stacking, additive reference-pose choice and fade timing remain unresolved.

## Current Linux blending contract

The [runtime commit `cb18777`](https://github.com/jagrat7/wallpaperengine/commit/cb18777e6325a5989f45115173eb08d38e926e3d) adds the revised evaluator on top of the bounded parser checkpoint. `ActiveLayer` now carries the scene's `additive` flag. Bind transforms are decomposed once at parse time with the pinned GLM implementation; interpolation stays in the existing Euler representation. This uses quaternion decomposition internally, not quaternion interpolation of animation samples.

Per bone, the first enabled, positive-weight layer supplies the reference pose from its own record zero. The largest additive-layer weight blends that reference against the skinning bind. Layers then run in scene order: additive layers add their own `weight * (sample - record0)`, while override layers blend toward the absolute sampled pose. Weights are clamped to 0–1; disabled tracks and non-finite phases are skipped. Untouched bones use the original bind matrix exactly. A single layer reduces to `mix(bind, sample, weight)`, preserving an authored first-frame pose while making partial blending gradual.

Thirty-five controlled cases cover reference-pose blending in both axes, assembled constant poses, additive stacking, override ordering, disabled tracks, weight bounds, transformed binds and the native long-arc rotation. The corpus comparison runs 378 cases over 63 objects at three times, with authored weights and with every active weight set to one. At unit weights, the largest skin-matrix coefficient difference from the prior evaluator is `0.0001220703125`; this is numerical agreement, not bitwise identity. Authored-weight differences occur on the expected arm/plant objects `2534352251:423`, `:573` and `:5025`, plus a small numerical difference on `3687241338:31` (maximum coefficient difference about 0.0014).

Four complete/isolated real-scene captures render successfully. The isolated checks preserve intact Giyuu and adjacent David/Lucy poses, matching the published previews. The complete template scene retains its existing scripted-visibility difference, with David hidden; this is separate from blending. Seventeen generated captures also pass; the five new frame assertions include reference weights 0, 0.5 and 1, a 25-pixel additive stack, and a later override that leaves only a 4-pixel translation. The native reference fixture also has a 20-pixel y pose: its half blend moves 10 pixels upward as well as 10 pixels right. ASan/UBSan pass the 35 controlled cases, 378 corpus cases, 106 parser cases and 3,072 parser mutations.

This is a pinned Linux behavior, with deliberate limits. Max versus summed fractional reference weights and additive scale stacking still lack distinguishing content evidence. Layers with different record-zero poses keep their prior per-clip delta references. Removing the first active layer can therefore still switch the reference abruptly; the controls explicitly retain the prior 15.001→10 result when an unlike leading layer goes from weight `0.0001` to zero. Only single-layer and shared-reference continuity are claimed. Script timing, blend-in/out, and suspected intro-pose issues in Lucy/人物 remain separate work.

```sh
dev/re/tools/renderer-fork.sh probe-baseline <native-fixture-directory>/models/linear.mdl
dev/re/tools/renderer-fork.sh probe <native-fixture-directory>/models/linear.mdl
python3 -I -B dev/re/tools/puppet_blending_verify.py <native-fixture-directory> dev/re/out/unpacked
```

The baseline probe is compiled from the parser checkpoint commit, using that version's actual header/layout. It does not link a new `ActiveLayer` against an older ABI. `puppet-runtime.ts --blending` adds five frame assertions; put `stacking.mdl` and `layers.mdl` from the blending helper's output alongside the native fixtures. With `--morphs --tracks --blending`, also include `multi-tail-playback.mdl` from the parser verification helper.

## Off-screen previews

The maker needs preview frames without a window. Before this, previews opened a real renderer window, and Hyprland was told to move it to a hidden special workspace. That rule is Hyprland-only, still maps a window, and depends on the compositor presenting frames. The [headless commit `6c5cbfe`](https://github.com/jagrat7/wallpaperengine/commit/6c5cbfef378a8d301b780be75dedde762eec27a9) builds on the runtime commit and adds two flags:

- `--headless` renders into an EGL pbuffer of the `--window` size (1920×1080 by default) and never connects to a display server. Combined with `--screenshot`, it draws the scene for `--screenshot-delay` frames, writes the PNG, and exits on its own.
- `--frame-stream <file>` (needs `--headless`) keeps rendering at `--fps` and writes each frame to `<file>`. Each frame is a 16-byte header (`LWEF`, then width, height and frame number as little-endian uint32), followed by RGBA pixels, top row first. Writes are non-blocking: while the reader is behind, the engine stops drawing until it catches up. When the reader goes away, the engine exits. `/dev/fd/N` duplicates an inherited descriptor rather than reopening it, so pipes and socketpairs both work.

EGL is reached through `EGL_EXT_platform_device`, preferring a hardware device over Mesa's software one. It falls back to `EGL_MESA_platform_surfaceless`, then to the default display. Nothing depends on Wayland, X11 or presentation. On this machine, every run used the RTX 5070 on the proprietary driver (`Rendering off screen at 960x540 on NVIDIA GeForce RTX 5070/PCIe/SSE2`). The new driver is built only when CMake finds EGL (`ENABLE_HEADLESS`). Headless refuses `--screen-root`/background mode and `--daemon`, needs `--screenshot` or `--frame-stream`, and turns off the fullscreen pause.

A windowed render sizes its intermediate targets by the monitor; a headless one sizes them by its own viewport. That is cheaper and right for previews, but it softens some effects slightly. Setting `LWE_CLAMPOUTPUT=1920x1080` restores pixel parity, which was used to prove that the remaining differences come from this size alone.

[headless_verify.py](../../dev/re/tools/headless_verify.py) checks the build against windowed captures on a private Xvfb. Spec and evidence are under ignored `dev/re/out/headless/` (`spec.json`, `run/results.json`, `run/clamp-parity.json`, per-scene PNGs and logs). All runs were at 960×540.

| Scene | Headless exit (session, X11, no display) | Windows mapped / focus changes | Mean abs diff, window vs window / headless vs window / with clamp | Stream at 20 fps: measured, engine CPU streaming / paused, RSS |
|---|---|---|---|---|
| wpx-wallhaven-yqm7lk (maker) | 0.91–0.92 s | 0 / 0 | 0.001 / 5.82 / 0.001 | 19.95, 2.3% / 0.0%, 302 MiB |
| 1139304621 Forest River | 0.76–0.83 s | 0 / 0 | 0.647 / 3.89 / 0.040 | 19.96, 2.3% / 0.0%, 215 MiB |
| 1457581889 Long train | 1.24–1.35 s | 0 / 0 | 0.003 / 3.60 / 0.026 | 19.96, 3.3% / 0.0%, 222 MiB |
| 2696556416 Giyuu (puppet) | 1.16–1.28 s | 0 / 0 | 0.006 / 1.02 / 0.016 | 19.97, 3.7% / 0.5%, 230 MiB |
| 2986534954 Edgerunners | 0.64–0.72 s | 0 / 0 | 0.002 / 0.77 / 0.002 | 19.95, 2.3% / 0.5%, 200 MiB |
| 1714139291 (video) | 0.73–0.74 s | 0 / 0 | 0 / 0 / — | 18.84, 52% / 42%, 677 MiB |

Windowed baselines take 0.9–1.7 s, and the screenshot mode only finishes when killed. Each headless run was polled at least 86 times with `hyprctl clients -j` and `activewindow -j`. Every stream numbered its frames in sequence, resumed after a 2 s unread pause with the next numbers, and exited with status 0 within 0.17 s of the reader closing (0.41 s for the video). Frame 5 of a stream matches the frame-5 screenshot (mean diff 0.035). The video wallpaper's screenshot is black in both modes, a gap that predates this change, and mpv keeps decoding while the stream is paused.

The same change rebased onto upstream [Almamu/linux-wallpaperengine](https://github.com/Almamu/linux-wallpaperengine) `a0ddce586e9ff12e9d31ca6b103f6036cc1b68fe` is [upstream-almamu-headless.patch](../../dev/re/patches/upstream-almamu-headless.patch). It adds 608 lines and removes 3 across 10 files, including README docs. It leaves out the fork-only pieces and builds with upstream's `-Werror`. Its evidence is in `dev/re/out/headless/upstream/results.json`: three scenes, no windows, exit in about 0.6 s, diffs within window-to-window noise, and streams in sequence. It has not been offered upstream.

## Effect render targets

An effect's `fbos` entries can set `width`, `height` and `uvs`, but the renderer read only `name`, `format`, `scale` and `unique`. Every FBO was sized to the image divided by `scale`, and it took the image's texture flags, usually clamp-to-edge. Upstream Almamu `a0ddce5` has the same gap.

Among the installed effects, only Glitter uses these fields: `_rt_GlitterTiles` is `256×256` with `"uvs": "repeat"`. Its combine pass samples the tiles at `uv.x × aspect × granularity`, which passes 1 on any wide image. With clamping, every column past that point repeated the last one, so the right part of the image showed horizontal streaks instead of sparkles.

The [effect FBO commit `523db5f`](https://github.com/jagrat7/wallpaperengine/commit/523db5f04e7107d019baf40c27b46a1853a4c10e) builds on the headless commit:

- `width` and `height` together give a fixed size that replaces the image size.
- `"uvs": "repeat"` drops the clamp flags so the target wraps.

`format` is still ignored. Every FBO is RGBA8, which is enough for Glitter's `r8` tiles because the shader reads only `.r`.

Checked on the maker's `wpx-wallhaven-yqm7lk` (960×409, granularity 1), first with Glitter alone and then with its full stack of five effects. Sparkles cover the whole image, there are no streaks, and they twinkle: 26,202 pixels changed by more than 20 between frames 209 and 223. Cursor Ripple's `fit` remains unhandled.

## Scene general options

The app's create page is to expose every `general` option in scene.json, so each must render as Wallpaper Engine renders it. Most were already drawn: bloom, parallax, clear and ambient colour. Wallpaper Engine 2.8.52 (`wallpaper64.exe`) was checked for the rest. FUN_140195850 registers the options in the scene's property table, and FUN_140182d60 sets their defaults.

| Option | Wallpaper Engine | Our renderer |
|---|---|---|
| `camerashake`, `camerashakespeed`, `camerashakeamplitude`, `camerashakeroughness` | FUN_140195650, called each frame from the camera update FUN_140185270 when flag bit `0x80` is set. It adds one offset to both eye and centre, so the camera pans without turning. With `t = speed² × time`: `v = (cos t, sin 1.333t, sin t)`. If `r = roughness³` is above 0.001 and isn't 1, `v` keeps its direction and its length becomes `‖v‖^r`. A perspective scene moves by `v × amplitude × 0.1` world units. An orthographic scene drops z and moves by `v × amplitude × 0.01 × canvas height`. Defaults: speed 3, amplitude 0.5, roughness 1. | Drawn since [`9be7b06`](https://github.com/jagrat7/wallpaperengine/commit/9be7b06763eaff3164281355ebf4dcb93239204a) (`cameraShakeOffset`, `Camera::update`). Images, text, particles and models pan with the view, including perspective layers in an ortho scene. Full-screen and passthrough layers stay put. |
| `fov`, `perspectiveoverridefov` | FUN_140185270 picks `perspectiveoverridefov` in an ortho scene and `fov` otherwise, then clamps the result to 0.1–179.9°. FUN_14017fb40 builds the projection from it. Defaults: fov 50, override 95. | Already drawn. The override default was 0, which fell back to `fov`. It is now 95, both are clamped, and an ortho scene's perspective particles use the override too. |
| `zoom` | FUN_14017bb40 scales the ortho projection by `zoom` about the canvas centre. The scene's FBO isn't resized. | Already drawn the same way: the ortho extent is divided by `zoom`. |
| `gravitydirection`, `gravitystrength`, `windenabled`, `winddirection`, `windstrength` | Parsed and stored, with defaults gravity (0, −1, 0) × 1 and wind (0.707, 0.707, 0) × 1, off. Nothing reads them at runtime. The only references to their fields (`0x3e4`–`0x400`) and to the wind flag (`0x10000`) are the property table, its reflection getters and setters, and the defaults. Puppet bone physics (in FUN_140218550, also reachable through the script calls `applyBonePhysicsImpulse` and `resetBonePhysicsSimulation`) has its own per-bone gravity settings, and particles have their own `gravity` operator. Neither reads the scene values. | Not drawn, because Wallpaper Engine doesn't draw them either. We have no bone physics. |

One other difference from Wallpaper Engine remains. Shake there also passes through the parallax update, which smooths the eye position into `g_ParallaxPosition`. The pan's effect on parallax is a tiny fraction of the canvas width, and it isn't reproduced.

Every number was checked with a real headless render of the maker's verify scene (1280×720, copied with only `general` changed). The tracked marker is the moon's centroid, at (900, 260) when nothing moves.

| Check | Measured | Expected |
|---|---|---|
| Shake off, 30 streamed frames | moon stays at (900, 260) | still |
| Shake at speed 0, amplitude 5 | moon at (864, 260) | 5 × 0.01 × 720 = 36 px left |
| Shake at speed 1, amplitude 5, 90 frames | Lissajous within 0.16 px, time tracked from 0 to 3.17 s | the formula above |
| Same with roughness 0.5 | 0.19 px off the roughness-0.5 path, 12 px off the roughness-1 path | `‖v‖^0.125` |
| `zoom` 1.5 | (1030.3, 210.3) | (1030, 210) |
| Perspective layer at z −300, override 20° / 120° / key absent | (866.6, 272.9) / (746.1, 318.8) / (775.9, 307.4) | (866.7, 272.8) / (746.4, 319.1) / 95°: (776.2, 307.6) |
| Gravity 50 and wind 1000 along +x, wind on | identical to shake off | no effect |

Decompiles and the disassembly are in ignored `dev/re/out/decomp/wallpaper64/` and `dev/re/out/wallpaper64.asm`. `dev/re/out/ghidra-scripts/WeDisp.java` lists every function that addresses a given set of struct offsets. Test projects, frames and the stream checker are in `dev/re/out/scene-general/`.

## Layer tilt

Wallpaper Engine 2.8.52 (`wallpaper64.exe`) does tilt image layers in 2D scenes. Our renderer read only `angles.z` until [`3a60c48f`](https://github.com/jagrat7/wallpaperengine/commit/3a60c48f).

| Question | Wallpaper Engine |
|---|---|
| How `angles` turn a layer | FUN_1401d9700 builds the rotation as `Rz · Ry · Rx` from radians, with Y up and +Z towards the viewer. A positive X brings the top edge closer, and a positive Y sends the right edge away. |
| Parents | FUN_140181170 makes the layer's matrix from origin, rotation and scale, and multiplies it by the parent's whole matrix, so a parent's tilt carries over. |
| Without `perspective` | The layer uses the scene's orthographic projection (FUN_14017fb40), so a tilt only narrows it. The depth range is −2000 to 2000. |
| With `perspective` | FUN_1401e4b70 swaps in the matrices from FUN_1401e1c30 while flag `0x80` is set: a camera over the canvas's centre, at `height / 2 / tan(fov / 2)`, with `perspectiveoverridefov`. The near side is drawn larger. That the flag is `perspective` is inferred: the scripting typings describe that property as "perspective rendering instead of flat rendering". |

The flag is read layer by layer, so the maker writes a composition layer's `perspective` on the layers in it too. Without that they are drawn flat and cut to the tilted outline.

Headless 640×360 renders of 13 pictures (each axis, all three together, past 90°, perspective, FOV 40 with zoom 1.4, a side behind the camera, and Water Ripple) were compared pixel by pixel with the shape the editor picks. At most 47 edge pixels differed. In 11 Workshop scenes, the old and new renderer differed about as much as two runs of the old one did.

### Layers other than pictures

The installed Workshop scenes show which layers Wallpaper Engine's editor turns:

| Layer | In these scenes | `angles` not zero | X or Y not zero | `perspective` |
|---|---|---|---|---|
| Caption | 330 | 40 | 5 | on the layer, true in 1 |
| Solid | 120 | 7 | 1 | on the layer, never true |
| Particle | 903 | 451 | 20 | flag 4 in the particle definition |
| Plain group | 50 | 5 | 0 | none: a group draws nothing |

- Captions take the same transform chain and camera as pictures (`CObject::resolveTransform` and `layerProjection`). That includes a parent's scale, which captions used to ignore: of 15 Workshop scenes compared, the captions of four got smaller, and their title and date stopped overlapping, as in the authors' previews.
- An emitter's projection belongs to its definition file, which other emitters may share. Once a layer sets its own, the maker writes copies under `particles/wpx-<id>-deep` or `-flat`, children included, because each child system reads its own flag.
- The pointer and world-space control points are turned back into a turned emitter's space, so an emitter that follows the pointer still does.

Not covered: a particle system ignores its parent's transform altogether, lights take only the Z rotation of a tilted parent, and a script's cursor events use the untilted rectangle. The maker only puts pictures and solids in groups, so its projects don't meet the first two.

## Particle elements

Wallpaper Engine 2.9.74's `wallpaper64.exe` reads a particle file in `0x1401daaa0`, with the defaults of each element in `0x1401cb910`–`0x1401d5e30`. It emits in `0x140211f50`, runs initializers in `0x140215b90` and operators in `0x140219a10`. The renderer's versions are in `Render/Objects/CParticleElements.cpp`. Their fields are read by name (`Data/Model/ParticleFields.h`), so an element needs no parser of its own. `--help` lists `particle-elements`.

What Wallpaper Engine does that the names don't tell:

- **Color, opacity and size start over each frame.** They go back to what the particle was made with, and every operator multiplies what the one before it left. Two Size change operators therefore both count. Position and velocity carry on.
- **Blend in and out** (`blendinstart` to `blendoutend`) fade any operator over a particle's life.
- **`disabledinstanceoverrides`** keeps an element away from the layer's settings: 1 size, 2 lifetime, 4 color, 8 speed.
- **The numbers in a file count Y up**, and the renderer's particle space counts it down.
- **A particle that keeps one random frame** shows only that frame. Flag 2 of the system turns blending between frames off for the others.
- **Start time** is run through before the first frame, in at most 900 steps.
- **A child copies a control point of its parent** when flag 4 is set, or when the file has no flags at all and names one.
- `vortex` is the old spelling of `vortex_v2`.

Path elements read the curve the scene's path object gives (`CPath`), through `Render/Objects/ParticlePath.h`.

`src/main/utils/maker-particles.test.ts` renders every element off screen with `LWE_RENDER_TESTS=1`, and measures the ones that move or place particles.

## Reproduce

```sh
dev/re/tools/renderer-fork.sh setup
dev/re/tools/renderer-fork.sh build
dev/re/tools/renderer-fork.sh probe <model.mdl> [...]
python3 -I -B dev/re/tools/headless_verify.py dev/re/out/headless/spec.json
```

The headless check needs a private Xvfb on the spec's `xvfb_display`. It never touches the running desktop wallpaper.

Unsupported container/section versions still reject the puppet and let the caller use its flat-image fallback; no corpus model regresses, but this can sacrifice a warped bind pose for an unsupported future file.

`setup` checks out the submodule at the commit this branch records. To change the renderer, commit inside `dev/re/renderer`, push to the fork's `main`, and commit the new submodule pointer here. Each commit on the fork stays small and on top of `b7e2297`, so an unpatched build is `git -C dev/re/renderer checkout b7e2297` and a rebuild.

The helper pins GLM 1.0.1 (`0af55ccecd98d4e5a8d1fad7de25ba429d60e863`) under `dev/re/out/`; the submodule pins the renderer. Other development libraries already present on this machine are required by CMake; no system packages are installed by the helper. The CEF distribution is downloaded by the fork's CMake configuration into its build directory. Builds default to two jobs; `WE_RE_BUILD_JOBS` changes this.

For development use, prepend `dev/re/out/renderer-build/output` to `PATH` when launching the app or its verification runner. This preserves the existing `linux-wallpaperengine` process interface and leaves the system installation available as a baseline.

`dev/maker/puppet-runtime.ts <fixture-directory> --morphs` captures nine scenes. Prepend the candidate executable's directory to `PATH` and set `WE_RE_RENDERER_LABEL` and `WE_RE_RENDERER_LIBRARY` to record the correct label and library hash. Use the isolated Xvfb environment from [prototype.md](prototype.md); both `WAYLAND_DISPLAY` and `HYPRLAND_INSTANCE_SIGNATURE` must be unset. The runner also requires visible fixture-colored pixels, so an unrelated nonblank frame does not pass.

## Next engine work

1. Widen scene animation selection to preserve the 64-bit IDs now retained by the model parser. Expand unsupported historical optional tails and future container layouts only with format evidence.
2. Investigate differing clip reference poses and layer fade/script timing; preserve the verified assembled poses while testing any wider composition rule.
3. Verify puppet geometry through effect passes, shared composites and changing object transforms.
4. Implement the now-decoded morph geometry/weights, attachments, alpha and draw priorities. Add IK/controller behavior as the supported authoring scope expands.
5. Profile representative heavy scenes before choosing GPU optimizations. Per-frame allocations, VBO uploads and GL state queries are candidates to measure, not established bottlenecks.

Keep reusable fixes as small commits on the fork. The existing fork supplies substantial implementation work, but source claims and its own feature list do not replace Linux playback tests with our generated fixtures.

## No playlists in the engine

WallpaperX owns playlists, so the fork's own playlist system is removed ([`66c3634`](https://github.com/jagrat7/wallpaperengine/commit/66c3634e)…[`5f26cd5`](https://github.com/jagrat7/wallpaperengine/commit/5f26cd59)). Gone: the lane system (`rotate-set`, `playlist-set`, `lanes-set`, `schedule-set`, `next`, `prev`, timed advance, rotation state) and the `lwe-ui/` control panel. The daemon keeps `show` and its other verbs, and restores only the current wallpaper. Old state files with lane fields still load; those fields are dropped on the next save. No rendering code changed.

Upstream's `--playlist` and `--steamplaylist` stay ([`140649a`](https://github.com/jagrat7/wallpaperengine/commit/140649a5)): the app checks `--help` for `--playlist` to detect a compatible renderer and launches it with that flag.

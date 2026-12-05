# Linux renderer fork evaluation

The maker targets Linux authoring and playback. The native Wallpaper Engine compiler is a format oracle, not the runtime target. The user authorized adopting existing Linux renderer forks and maintaining our own engine changes when needed.

The selected experimental base is [portghost-dev/linux-wallpaperengine](https://github.com/portghost-dev/linux-wallpaperengine), pinned to `b7e2297601d8a81a12615822e2011410d3bff164`. Its source and build remain in ignored `dev/re/out/`; the installed renderer and desktop configuration are unchanged. This is a development candidate, not a replacement installed system-wide.

## What has been proved

Three renderer variants captured the same generated 64×64 image fixtures on a virtual X11 display. The window and scene were 256×256. An independent GL probe identifies the context as NVIDIA GeForce RTX 5070, driver 615.78.08, OpenGL 4.6. These frame checks establish behavior on these inputs; they are not a general performance benchmark.

| Check | Installed `r627.b016d7d1` | Fork at pinned commit | Fork + our named-bone fix |
|---|---|---|---|
| Rest mesh x bounds | 128–191, displaced from plain image | 96–159, aligned | 96–159, aligned |
| Named-bone translation at clip end | No movement | No movement | 116–179: expected +20 pixels |
| Version-13 warped silhouette | Falls back to 4,096-pixel square | 3,072-pixel warp | 3,072-pixel warp, with clip movement |
| Morph-only animated shape | No shape change | No shape change | No shape change |

The named-bone patch replaces fixed padding assumptions with the actual zero-terminated bone-name and simulation strings, and bounds reads to the skeleton section end. The standalone C++ probe runs the fork's real parser and skinning code. Across 67 corpus model files, 64 contain skeletons; skeleton-count matches rise from 44 to 64, and models recognized as animated rise from 42 to 61. The three static model files remain outside this parser. At this initial checkpoint, the complex `rw_puppet.mdl` still yielded one of eight clips because the fork heuristically skipped animation tails. The bounded parser below fixes that truncation.

The patch is [portghost-named-bones.patch](../../dev/re/patches/portghost-named-bones.patch). Neon independently reviewed the source, native fixtures and before/after corpus records. It found no regressions in the previously parsed models and confirmed this as a correct minimal fix. It also identified substantial existing gaps; the fork must not be treated as complete merely because the initial frames render.

Normalized parser, capture and resource evidence is recorded in [data/renderer-fork-results.json](data/renderer-fork-results.json), including exact shared-library hashes. Initial 1920×1080 capture runs sampled 96 MiB of per-process GPU memory for the installed renderer and 38 MiB for both fork variants; peak RSS was approximately 218–220 MiB and 176–177 MiB respectively. This is one startup-and-three-frame run on each of three simple scenes, with other desktop applications running. It does not establish steady-state FPS, heavy-effect throughput or representative VRAM savings. The named-bone patch itself is a correctness fix, not a measured optimization.

`renderer_benchmark.py <spec.json>` records per-child CPU time and peak RSS through `wait4`, and optional per-process NVIDIA memory samples. The spec supplies `display`, `assets`, `projects` (name to absolute folder path) and `renderers` (label, binary and library paths); `window` defaults to `0x0x256x256`. A completed PNG ends each measured process with SIGTERM, matching the maker's screenshot lifecycle. Screenshot mode does not exit on its own; waiting for natural exit measures an unintended long-running process. The installed renderer should be launched through `/usr/bin/linux-wallpaperengine`, which also supplies its bundled-library environment.

## Bounded parser checkpoint

The current [consolidated parser patch](../../dev/re/patches/portghost-puppet-parser.patch) includes the named-bone fix and replaces byte-marker searches and animation-padding guesses with a sequential mesh/section walk. It reads all meshes to locate the section table, respects absolute section ends, handles the verified version-1/3/5 empty tails and version-6 optional tracks/events, and rejects malformed framing instead of retaining a partial clip list. Known MDLS0002/3 tails and non-IK MDLS0004 tails must fill their section exactly. Nonzero IK metadata remains opaque within its bounded section; this does not validate or implement IK. It also fixes the position4 vertex layout used by morph-bearing meshes; morph deformation itself remains unimplemented.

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

The comparison used both complete scenes and isolated puppet layers with effects removed. Complete-scene scripts/effects can obscure geometry differences, so the isolated frames are the decisive evidence. A no-animation-layer control retains the separated bind-space geometry. The experimental change was saved under ignored `dev/re/out/` and reverted; it is not part of the tracked parser patch. The baseline renderer remains selected pending a revised blending contract.

A native compiler probe with source rotation keys of +170° and −170° (supplied in radians) produces sampled z rotations `[2.9670596123, 0.0044505000, -2.9670596123]`. The compiler travels through zero, taking the long arc. This argues against adding shortest-arc wrapping or quaternion interpolation to these sampled tracks. It does not establish the original runtime's layer-weighting rule. Scale stacking, additive reference-pose choice and fade timing remain unresolved.

## Reproduce

```sh
dev/re/tools/renderer-fork.sh setup
dev/re/tools/renderer-fork.sh patch
dev/re/tools/renderer-fork.sh build
dev/re/tools/renderer-fork.sh probe <model.mdl> [...]
```

Unsupported container/section versions still reject the puppet and let the caller use its flat-image fallback; no corpus model regresses, but this can sacrifice a warped bind pose for an unsupported future file.

The patch command applies the consolidated patch to the pinned base, accepts an already patched checkout, and upgrades the earlier named-bone-only state. It rejects unrelated source changes.

The helper pins the renderer and GLM 1.0.1 (`0af55ccecd98d4e5a8d1fad7de25ba429d60e863`) under this checkout. Other development libraries already present on this machine are required by CMake; no system packages are installed by the helper. The CEF distribution is downloaded by the fork's CMake configuration into its build directory. Builds default to two jobs; `WE_RE_BUILD_JOBS` changes this. Keep the patch state explicit when comparing an unpatched build.

For development use, prepend `dev/re/out/fork-portghost-build/output` to `PATH` when launching the app or its verification runner. This preserves the existing `linux-wallpaperengine` process interface and leaves the system installation available as a baseline.

`dev/maker/puppet-runtime.ts <fixture-directory> --morphs` captures nine scenes. Prepend the candidate executable's directory to `PATH` and set `WE_RE_RENDERER_LABEL` and `WE_RE_RENDERER_LIBRARY` to record the correct label and library hash. Use the isolated Xvfb environment from [prototype.md](prototype.md); both `WAYLAND_DISPLAY` and `HYPRLAND_INSTANCE_SIGNATURE` must be unset. The runner also requires visible fixture-colored pixels, so an unrelated nonblank frame does not pass.

## Next engine work

1. Widen scene animation selection to preserve the 64-bit IDs now retained by the model parser. Expand unsupported historical optional tails and future container layouts only with format evidence.
2. Correct layer blending and rest-pose handling, including additive layers and original reference poses.
3. Verify puppet geometry through effect passes, shared composites and changing object transforms.
4. Implement the now-decoded morph geometry/weights, attachments, alpha and draw priorities. Add IK/controller behavior as the supported authoring scope expands.
5. Profile representative heavy scenes before choosing GPU optimizations. Per-frame allocations, VBO uploads and GL state queries are candidates to measure, not established bottlenecks.

Keep reusable fixes as small patches on the pinned base. The existing fork supplies substantial implementation work, but source claims and its own feature list do not replace Linux playback tests with our generated fixtures.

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

The named-bone patch replaces fixed padding assumptions with the actual zero-terminated bone-name and simulation strings, and bounds reads to the skeleton section end. The standalone C++ probe runs the fork's real parser and skinning code. Across 67 corpus model files, 64 contain skeletons; skeleton-count matches rise from 44 to 64, and models recognized as animated rise from 42 to 61. The three static model files remain outside this parser. The complex `rw_puppet.mdl` still yields one of eight clips because the fork heuristically skips animation tails.

The patch is [portghost-named-bones.patch](../../dev/re/patches/portghost-named-bones.patch). Neon independently reviewed the source, native fixtures and before/after corpus records. It found no regressions in the previously parsed models and confirmed this as a correct minimal fix. It also identified substantial existing gaps; the fork must not be treated as complete merely because the initial frames render.

Normalized parser, capture and resource evidence is recorded in [data/renderer-fork-results.json](data/renderer-fork-results.json), including exact shared-library hashes. Initial 1920×1080 capture runs sampled 96 MiB of per-process GPU memory for the installed renderer and 38 MiB for both fork variants; peak RSS was approximately 218–220 MiB and 176–177 MiB respectively. This is one startup-and-three-frame run on each of three simple scenes, with other desktop applications running. It does not establish steady-state FPS, heavy-effect throughput or representative VRAM savings. The named-bone patch itself is a correctness fix, not a measured optimization.

`renderer_benchmark.py <spec.json>` records per-child CPU time and peak RSS through `wait4`, and optional per-process NVIDIA memory samples. The spec supplies `display`, `assets`, `projects` (name to absolute folder path) and `renderers` (label, binary and library paths); `window` defaults to `0x0x256x256`. A completed PNG ends each measured process with SIGTERM, matching the maker's screenshot lifecycle. Screenshot mode does not exit on its own; waiting for natural exit measures an unintended long-running process. The installed renderer should be launched through `/usr/bin/linux-wallpaperengine`, which also supplies its bundled-library environment.

## Reproduce

```sh
dev/re/tools/renderer-fork.sh setup
dev/re/tools/renderer-fork.sh patch
dev/re/tools/renderer-fork.sh build
dev/re/tools/renderer-fork.sh probe <model.mdl> [...]
```

The helper pins the renderer and GLM 1.0.1 (`0af55ccecd98d4e5a8d1fad7de25ba429d60e863`) under this checkout. Other development libraries already present on this machine are required by CMake; no system packages are installed by the helper. The CEF distribution is downloaded by the fork's CMake configuration into its build directory. Builds default to two jobs; `WE_RE_BUILD_JOBS` changes this. Keep the patch state explicit when comparing an unpatched build.

For development use, prepend `dev/re/out/fork-portghost-build/output` to `PATH` when launching the app or its verification runner. This preserves the existing `linux-wallpaperengine` process interface and leaves the system installation available as a baseline.

`dev/maker/puppet-runtime.ts <fixture-directory> --morphs` captures nine scenes. Prepend the candidate executable's directory to `PATH` and set `WE_RE_RENDERER_LABEL` and `WE_RE_RENDERER_LIBRARY` to record the correct label and library hash. Use the isolated Xvfb environment from [prototype.md](prototype.md); both `WAYLAND_DISPLAY` and `HYPRLAND_INSTANCE_SIGNATURE` must be unset. The runner also requires visible fixture-colored pixels, so an unrelated nonblank frame does not pass.

## Next engine work

1. Replace marker scanning and zero-padding guesses with sequential section walking and the verified versioned animation-tail layout. Respect disabled-track flags and preserve full animation IDs. Add malformed-input checks around the cursor and skeleton transforms.
2. Correct layer blending and rest-pose handling, including additive layers and original reference poses.
3. Verify puppet geometry through effect passes, shared composites and changing object transforms.
4. Implement the now-decoded morph geometry/weights, attachments, alpha and draw priorities. Add IK/controller behavior as the supported authoring scope expands.
5. Profile representative heavy scenes before choosing GPU optimizations. Per-frame allocations, VBO uploads and GL state queries are candidates to measure, not established bottlenecks.

Keep reusable fixes as small patches on the pinned base. The existing fork supplies substantial implementation work, but source claims and its own feature list do not replace Linux playback tests with our generated fixtures.

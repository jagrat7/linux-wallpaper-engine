# Maker backend prototype

The maker is on `t3/reverse-engineer-wallpaper-maker`, based on WallpaperX. Its public contract lives in `packages/contracts/src/maker.ts`; the Effect RPC group exposes `maker.snapshot`, `maker.mutate` and `maker.render`. Mutations cover create, addImage, save and delete. The unfinished Create sidebar entry was removed; no maker page is currently exposed.

The target is Linux authoring and playback. Wallpaper Engine's compiler and editor are reference oracles for understanding formats; reopening generated projects in Windows is not a completion requirement. Renderer gaps can be addressed by adopting an existing Linux renderer fork or maintaining isolated engine changes, rather than limiting the maker to the installed renderer's current capabilities.

The service writes editor-shaped loose projects with image layers, catalog effects, text, particle presets and user properties. Sources and sidecars are written before compiled textures so Windows does not immediately recompile them. Captures use the real linux-wallpaperengine screenshot mode. Mutations and captures share a queue, preventing overlapping imports from overwriting each other or a capture from reading a partial save. Disk documents and direct service calls use the same Effect schemas as RPC inputs.

## Verification on 2026-12-05

- `bun run check`: passed.
- `bun run test`: 551 passed, four skipped (including the opt-in real-render check).
- `LWE_RENDER_TESTS=1 bun run test src/main/utils/maker-project.integration.test.ts`: both checks passed, including real Water Ripple plus Blur rendering.
- `bun run build`: passed. Existing bundler/CSS warnings remain.
- `node dev/maker/verify.mjs`: real Electron NativeImage and maker service, no service mocks. Two same-title creates produced different folders; concurrent imports preserved three unique layers/textures; the compiled raw RGBA matched the source; invalid saves left maker.json intact; malformed disk documents were omitted; save/reload, preview and delete passed. Both plain and effect captures were nonblank and more than 10% of pixels changed.

The same real-Electron verification also passes with the pinned portghost renderer plus our named-bone patch selected through `PATH`: all create/import/save/render/reload/delete and invalid-input checks pass, including the two-effect capture. This verifies that the maker can use the candidate through its existing process interface. It does not prove the candidate's unimplemented puppet features. See [renderer-fork.md](renderer-fork.md) and [data/renderer-fork-results.json](data/renderer-fork-results.json).

The runner prints a fresh `/tmp/lwe-maker-verify-*` evidence directory with `plain.png`, `effects.png`, `snapshot.json`, a copy of the generated `project/`, and `result.json`. The real Wallpaper Engine assets are read through a symlink; projects and Electron settings are isolated inside that temporary directory.

To keep test windows off the physical display, run an Xvfb server and set `DISPLAY` to it, unset `WAYLAND_DISPLAY` and `HYPRLAND_INSTANCE_SIGNATURE`, and set `SDL_VIDEODRIVER=x11 XDG_SESSION_TYPE=x11`. A `--window` renderer capture can wake a DPMS-blanked physical display if the inherited Wayland session is left available.

## Limits

The renderer support catalog records known differences, including text handling and unsupported effects. The UI editor is unfinished. Puppet source/compiled formats remain research tools under `dev/re/tools/`, separate from this service. Runtime probes show that the installed Linux renderer supports version-23 static warps, ignores skeletal clips and rejects version 13; see [formats/puppet-source.md](formats/puppet-source.md#installed-linux-renderer). These measurements apply to that installed build, not to every renderer fork. Linux renderer integration and verification are required for the completed maker workflow.

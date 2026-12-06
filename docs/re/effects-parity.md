# Built-in effect parity

This audit checks each of the 45 built-in Wallpaper Engine 2.8.52 effects in our renderer (`dev/re/renderer` at `523db5f`) against the real engine. Per-effect verdicts, findings and evidence are in [data/effects-parity.json](data/effects-parity.json). Raw reports, frames and logs are in the ignored `dev/re/out/effects-audit/` (`full/<effect>.md` and `sonnet55/<effect>.md`).

## Method

For every effect the audit:

1. Listed what the current template needs from the engine: passes, binds, command passes, FBO fields, conditions, functions, material state, combos, engine uniforms and shader includes.
2. Found how our renderer handles each item, with `file:line`.
3. Checked Wallpaper Engine's own handling in a full REA decompile of `wallpaper64.exe` (8,026 functions, `dev/re/out/effects-audit/sonnet55/decomp-all/`), citing function addresses.
4. Rendered a test scene built from the **current** template with `--headless --frame-stream`, at frames 5, 60 and 150, and compared it with the same scene without the effect.

There is no Windows pixel comparison, because the editor's GUI wasn't driven. "Match" means every needed feature is implemented as Wallpaper Engine does it and the render shows the effect without log errors. Pointer clicks, live audio and HDR scenes were not exercised.

Two traps for anyone repeating this:
- `--screenshot-delay` is silently capped at 5 frames (`ApplicationContext.cpp:863-864`). Use the frame stream for anything time-based.
- `assets/effects/<id>/preview/` ships older copies of the effect's JSON, materials and shaders, and the renderer prefers the project folder. A preview render tests the old effect. Build test scenes from the template instead.

## Verdicts

| Verdict | Count | Effects |
|---|---|---|
| Broken | 6 | Advanced Fluid Simulation, Blend Gradient, Cursor Ripple, Foliage Sway, Opacity, Refraction |
| Minor | 13 | Blend, Blur, Blur (Precise), Clouds, Depth Parallax, God Rays, Light Shafts, Motion Blur, Pulse, Shake, Shine, Skew, X-Ray |
| Unverified | 3 | Radial Blur (masked mode), Shimmer (painted-mask preview), Tint (HDR HSL modes) |
| Match | 23 | Chromatic Aberration, Cloud Motion, Color Key, Edge Detection, Film Grain, Fire, Fisheye, Glitter, Iris Movement, Local Contrast, Nitro, Perspective, Reflection, Scroll, Spin, Swing, Transform, Twirl, VHS, Water Caustics, Water Flow, Water Ripple, Water Waves |

## Engine gaps behind the verdicts

Ordered by user impact. Paths are under `dev/re/renderer/src/WallpaperEngine/`; addresses are in `wallpaper64.exe`.

| Gap | Our renderer | Wallpaper Engine | Affects |
|---|---|---|---|
| `swap` command passes are rejected | Only `copy` is handled for passes without a material (`Render/Objects/CImage.cpp:733-736`) | Swaps two FBOs between frames (`0x1401e3240`) | Fluid Simulation: frozen emitter strip instead of flowing smoke |
| FBO `format` is ignored | Every effect FBO is RGBA8 (`Render/FBOProvider.cpp:54-66`) | Picks the format per string, `rgba_backbuffer` follows the backbuffer (`0x1401e3240`) | Fluid Simulation loses signed velocity data; God Rays, Shine, Blur, Blur (Precise), Motion Blur clip in HDR |
| Effect property keyframes never play | Timelines are parsed but not queued for effect constants (`Render/Wallpapers/CScene.cpp:540`, `Render/Objects/CImage.cpp:148`) | Plays the channel timeline, including mirror mode | Blend Gradient's reveal stays at its end value; any effect property a user animates on the timeline |
| Shader parameter metadata ignores `#if` | `ShaderUnit::preprocessVariables` registers every annotated uniform, active or not (`Render/Shaders/ShaderUnit.cpp:201-238`) | Reflects each stage after preprocessing | Foliage Sway runs 5× slow with no phase spread; Clouds freezes with perspective on |
| `TEXnFORMAT` combos only for slot 0 | Only `TEX0FORMAT`, only RG88/R8 (`Render/Objects/Effects/CPass.cpp:1000-1010`) | Adds `TEX<slot>FORMAT` for every slot from texture metadata (`0x1401a1d10`) | Refraction with RG88 normal maps shifts instead of refracting; Light Shafts turns one-channel gradients red |
| Effect `alpha` overwritten | `g_UserAlpha` is set to the layer alpha on every draw (`Render/Objects/Effects/CPass.cpp:669-670`) | Effect material value (`0x14015fa60`, `0x140150840`) | Opacity's Alpha slider does nothing |
| Vertex displacement lost when not last | Intermediate passes draw [-1,1] quads with identity projection (`Render/Objects/CImage.cpp:871-904`) | Layer-space transforms (`0x1401e8030`) | Foliage Sway's vertex sway vanishes if another effect follows |
| Effect texture projection is identity | `g_EffectTextureProjectionMatrix` and its inverse are `mat4(1)` (`Render/Objects/Effects/CPass.cpp:1388-1389`) | Built from the layer transform (`0x1401e8030`) | Cursor Ripple and X-Ray pointer lands wrongly on scaled, offset or rotated layers; Depth Parallax responds along screen axes on rotated layers |
| `g_PointerState` never set | Not registered (`Render/Objects/Effects/CPass.cpp:1385`) | z=1 on the frame a button goes down (`0x1400d8250`, case 0x6a) | Cursor Ripple has no click ripples |
| FBO `fit` ignored | Not parsed (`Data/Parsers/EffectParser.cpp:103-122`) | Read in `0x1401e3240`; exact rule unconfirmed | Cursor Ripple's ripple speed depends on layer size |
| `input` is a reserved GLSL word | The HLSL local `input` fails to compile; the whole effect is skipped (`Render/Shaders/ShaderUnit.cpp`) | HLSL accepts it | Blend and Blend Gradient with Write Alpha |
| Stereo audio collapsed | `g_AudioSpectrum*Left` and `*Right` share one mono buffer (`Render/Objects/Effects/CPass.cpp:1392-1397`) | Separate channels | Shake and Pulse left/right response modes |
| `conditions` ignored on passes, binds and FBOs | Not parsed (`Data/Parsers/EffectParser.cpp:51,88,103`) | Evaluated against combos | Fluid Simulation runs its lighting passes and binds even with lighting off |
| Effect `functions` not loaded | Not parsed (`Data/Parsers/EffectParser.cpp:23`) | Loaded (`0x1401e3240`) | Fluid Simulation's `clearVelocity`/`clearDye` from scripts |
| Texture reduction scale fixed at 1 | `g_TextureReductionScale` is always 1 (`Render/Objects/Effects/CPass.cpp:1268`) | 1 or 2 from texture reduction (`0x1400d8250` case 0x5c) | Blend offsets and Skew distance on reduced textures |
| Resolution uniforms only for filled slots | `g_Texture<n>Resolution` stays zero for empty slots (`Render/Objects/Effects/CPass.cpp:1272`) | Unconfirmed | Radial Blur's masked mode |

Smaller notes:
- Several effects log "Cannot resolve `_rt_imageLayerComposite_<own id>_a`" (`Render/Wallpapers/CScene.cpp:1631`). A `previous` bind then supplies the right texture, so nothing breaks, but the lookup is wasted.
- Empty shader texture defaults are looked up as file names and log an error before the material's texture wins.
- The `LWE_MOUSE_POS` test hook (`Render/Wallpapers/CScene.cpp:1527-1542`) sends Y-up pointer positions, while live Wayland and GLFW input are Y-down like Wallpaper Engine. The audit first reported X-Ray's pointer as vertically mirrored; that came from the hook, not live input. Fix the hook before relying on it for pointer tests.

## Relation to performance

The FBO gaps also cost memory and draw time. Honouring `fit` and per-FBO `scale` keeps simulation buffers small. Evaluating `conditions` skips passes for disabled options; Fluid Simulation has 20 passes. Correct `format`s let 8-bit effects stay 8-bit while HDR ones get 16-bit float, instead of guessing one size for all. These should be fixed with performance in mind.

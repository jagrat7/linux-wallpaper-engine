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
| Broken | 7 | Advanced Fluid Simulation, Blend Gradient, Cursor Ripple, Foliage Sway, Opacity, Radial Blur (masked mode), Refraction |
| Minor | 14 | Blend, Blur, Blur (Precise), Clouds, Depth Parallax, God Rays, Light Shafts, Motion Blur, Pulse, Shake, Shine, Skew, Tint (HSL modes in HDR scenes), X-Ray |
| Match | 24 | Chromatic Aberration, Cloud Motion, Color Key, Edge Detection, Film Grain, Fire, Fisheye, Glitter, Iris Movement, Local Contrast, Nitro, Perspective, Reflection, Scroll, Shimmer, Spin, Swing, Transform, Twirl, VHS, Water Caustics, Water Flow, Water Ripple, Water Waves |

The first pass left Radial Blur, Shimmer and Tint unverified. A follow-up settled them from the decompile and renders ([report](../../dev/re/out/effects-audit/full/settled-unverified.md), ignored folder): Shimmer's apparent "no change" was frames sampled at the same phase of its 1.63 s sweep.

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
| Resolution uniforms only for filled slots | `g_Texture<n>Resolution` stays zero for empty slots (`Render/Objects/Effects/CPass.cpp:1272-1281`) | (2,2,2,2) for an unbound slot (`0x1400d8250` cases 0x3e-0x47) | Radial Blur ignores its mask: the mask UV becomes NaN |
| `HDR` shader define never set | No `HDR` combo; our HDR condition is `bloom && hdr` (`Render/Wallpapers/CScene.cpp:117`) | Defined scene-wide when render flag 0x2000 is set (`0x1401a27e9`), from `general.bloom`, `general.hdr` and the user's post-processing quality (`0x14010dde0`) | Tint's Hue/Saturation/Color/Luminosity modes in HDR scenes |

Smaller notes:
- Several effects log "Cannot resolve `_rt_imageLayerComposite_<own id>_a`" (`Render/Wallpapers/CScene.cpp:1631`). A `previous` bind then supplies the right texture, so nothing breaks, but the lookup is wasted.
- Empty shader texture defaults are looked up as file names and log an error before the material's texture wins.
- The `LWE_MOUSE_POS` test hook used to send Y-up pointer positions, while live Wayland and GLFW input are Y-down like Wallpaper Engine. The audit's report that X-Ray's pointer was vertically mirrored came from the hook, not live input. The hook is now Y-down, and `LWE_MOUSE_CLICK=<frame>` or `<from>-<to>` scripts a button press for headless tests.

## Fix status

Renderer [`c3bc7977`](https://github.com/jagrat7/wallpaperengine/commit/c3bc7977) closes every gap in the table above except where noted, plus a few found while fixing:

- The seven broken effects now render as Wallpaper Engine's code says they should. Fluid Simulation's `clearVelocity`/`clearDye` still can't be called, because scripts have no `getEffect`. Wallpaper Engine's own version clears the wrong FBOs (`0x1401ea510`).
- Vertex displacement when an effect isn't last was left as is: Wallpaper Engine draws intermediate passes the same way (inferred from `0x1401e8030`).
- `g_TextureReductionScale` stays 1, because our renderer never reduces textures.
- Also fixed: `g_EffectModelMatrix` and `g_EffectModelViewProjectionMatrix` on intermediate passes (`0x1401e8030`), `g_Texture<n>Texel` (`0x1400d8250` cases 0x48-0x51), half-float textures (`0x1400d2970`), includes before an `#if` on line 1, and `TEX<slot>FORMAT` for framebuffer binds (`0x1401a1d10`).
- Not modeled: the user's post-processing quality in the `HDR` condition.

No pixel comparison with the real editor was made. "Fixed" means the code follows the decompile and a render shows the effect.

## Relation to performance

The FBO gaps also cost memory and draw time. Honouring `fit` and per-FBO `scale` keeps simulation buffers small. Evaluating `conditions` skips passes for disabled options; Fluid Simulation has 20 passes. Correct `format`s let 8-bit effects stay 8-bit while HDR ones get 16-bit float, instead of guessing one size for all. These should be fixed with performance in mind.

The same renderer version also loads scenes faster, with no change to what it draws:
- Shader compatibility rewrites are kept per scene load.
- The texture cache key is skipped while the cache folder is empty.
- Text objects share one read of the same font.
- The preview stream reads frames back through a pixel buffer.

Startup on ten test scenes dropped by 15-55% (guts 1.83 s → 0.82 s, the maker preview 0.59 s → 0.31 s). A 97-text scene went from 1011 MB to 365 MB of RAM. Frame times didn't change, because playback is GPU-bound. LTO with `-O3` gave nothing measurable and LTO reports ODR conflicts between the vendored glslang and SPIRV-Cross, so the build stays plain Release. Raw numbers are in the ignored `dev/re/out/perf/`.

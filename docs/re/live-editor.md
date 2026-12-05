# Live editor file observations

Wallpaper Engine 2.8.52 under Proton, 2026-12-05. Snapshots, hashes and JSON copies are under ignored `dev/re/out/live/`; paths below are relative to `projects/myprojects/re-test-retry/`. Only observations from this session are claimed.

## 1. Create from image

Created a 1920×1080 8-bit RGB gradient PNG, chose Create Wallpaper, named the project `re-test-retry`, left Resize image unchecked, and saved with Ctrl+S. The project did not exist before the action. After saving, the editor had created:

- `project.json` (276 bytes), `scene.json` (1,579 bytes)
- `materials/gradient8.png` (9,204), `materials/gradient8.tex-json` (130), `materials/gradient8.tex` (13,986), `materials/gradient8.json` (240)
- `models/gradient8.json` (67)
- Eight compiled editor shader blobs in `shaders/blobsSM40/`, named `1d2f812074e4bbc1367eb2c8e3ef829e966c2e06_EDIT.dxs`, `3b44a629c38f0cf1acd4135810f08904bb7ab604_EDIT.dxs`, `5aa4b48902844fe19034ff3f4438eb9a1b166608_EDIT.dxs`, `6731cc2f04aea4d75518c4d1ac7a3500944911f6_EDIT.dxs`, `7a2dadda55a699d55e27453e435cf3f18953c7e2_EDIT.dxs`, `cef1ed3135d23a37e47ab179f3db9803d7c523e3_EDIT.dxs`, `e63c6c44aa0dcef6dd5e737823306ea5349773de_EDIT.dxs`, and `fe7b4769a043d9c65a8e2ccd336d25858f756cf3_EDIT.dxs`.

The scene object was `{"id":17,"name":"gradient8","image":"models/gradient8.json","origin":"960.00000 540.00000 0.00000","size":"1920.00000 1080.00000","locktransforms":true,"disablepropagation":false}`. Its model contains `{"autosize":true,"material":"materials/gradient8.json"}`. The material uses `genericimage4`, translucent blending and texture `gradient8`. The texture settings specify `rgba8888`, `bleedtransparentcolors`, `clampuvs`, `halfmip` and `nonpoweroftwo` as true.

An earlier attempt, `re-test-live`, produced only `project.json` and an empty `scene.json` before the editor became unresponsive. The cause is unknown; after restarting, the successful retry used an 8-bit PNG. Do not infer that PNG bit depth caused the failure. The failed attempt was captured before restart; it was not saved as a finished wallpaper.

## 2. Water Ripple effect

Selected the background layer, added built-in Water Ripple, changed Ripple strength from 0.1 to 0.25, blurred the input and saved. The file diff was:

- Changed `scene.json`.
- Added `effects/waterripple/effect.json`, `materials/effects/waterripple.json`, `materials/effects/waterripplenormal.png`, `.tex` and `.tex-json`, `shaders/effects/waterripple.frag` and `.vert`, and `shaders/blobsSM40/53662995fbf2b143f6f3248db287d3130d571ed6_EDIT.dxs`.

The scene effect references `effects/waterripple/effect.json`, has ID 19, and its pass ID 20 has `constantshadervalues` containing `ripplestrength: 0.25`, `animationspeed: 0.15`, `ratio: 1.0`, `scale: 1.0`, `scrolldirection: 0.0`, and `scrollspeed: 0.0`. Its textures are `[null, null, "effects/waterripplenormal"]`. An initial save while the numeric field still had focus preserved 0.1; clicking away and saving again persisted 0.25.

## 3. Second image and transform

Added Image Layer using a 512×512 transparent PNG, kept the import defaults, set X origin to 800 and X/Y scale to 0.5, then saved. `scene.json` changed; the editor added `materials/shape8.json`, `materials/shape8.png`, `materials/shape8.tex`, `materials/shape8.tex-json`, `models/shape8.json` and `shaders/blobsSM40/d1d16a023af82aa7814c22d8739b51f3dc23ad58_EDIT.dxs`. The new scene entry is:

```json
{"id":28,"name":"shape8","image":"models/shape8.json","origin":"800.00000 540.00000 0.00000","scale":"0.50000 0.50000 1.00000","size":"512.00000 512.00000","disablepropagation":false}
```

## 4a. Text layer

Added the default Text Layer and saved. Only `scene.json` changed and `shaders/blobsSM40/2722291481cd3099d68ae87b122b4a1f446af5cc_EDIT.dxs` was added. The scene entry has ID 30, text `Text Layer`, `font: "systemfont_arial"`, `pointsize: 32.0`, centered horizontal and vertical alignment, `padding: "32.00000 32.00000"`, `size: "611.00000 153.00000"`, and origin `"960.00000 540.00000 0.00000"`. No font file was copied into this project for that default.

## 4b. Particle preset

Added the built-in DNA preset and saved. The editor changed `scene.json` and added `materials/presets/dna.json`, `particles/presets/dna.json`, `presets/abstract/preset.json` and `shaders/blobsSM40/0f8654828ad92dc318a54bb23f2b41aef6b1f6a7_EDIT.dxs`. Its scene object is `{"id":35,"name":"DNA","origin":"960.00000 540.00000 0.00000","particle":"particles/presets/dna.json","solid":true,"disablepropagation":false}`. The referenced particle definition and preset metadata are captured in the snapshot.

## 4c. Sound layer

Imported a generated one-second 440 Hz WAV, selected Mute in editor, and saved. The diff added `sounds/tone.wav` and `shaders/blobsSM40/65de45e21f74636ea925a680562ab9b79a409487_EDIT.dxs`, and changed `scene.json`. The object has ID 38, `sound: ["sounds/tone.wav"]`, `playbackmode: "loop"`, `volume: 1.0`, `muteineditor: true`, `startsilent: false`, and `spatialization: false`. The default mute setting was false; it was switched on immediately after import. Actual audio output was not checked.

## 5. User property binding

Using the shape layer's Opacity gear, chose Bind User Property, added a Slider titled `Shape opacity` with defaults, linked it and saved. Only `project.json` and `scene.json` changed. The manifest gained:

```json
"shapeopacity": {"fraction":true,"index":0,"max":1,"min":0,"order":100,"precision":2,"step":0.1,"text":"Shape opacity","type":"slider","value":1}
```

The shape's scene object gained `"alpha": {"user":"shapeopacity","value":1.0}`. The initial save preceded the scene binding update; a second save captured it.

## 6. Timeline animation

Bound the shape layer's Origin to a timeline, accepted the default two-second loop at 30 FPS with smooth looping, moved the playhead to frame 30, set X from 800 to 1000 with Auto Keyframe enabled, and saved. Only `scene.json` changed. The old origin string became an object with `value: "800.00000 540.00000 0.00000"` and `animation.relative: true`. Its options are `{"fps":30,"length":60,"mode":"loop","smoothing":null,"stiffness":null,"wraploop":true}`. The X channel `c0` has frame 0 value 0 and frame 30 value 200; Y and Z have zero values at both frames. Each keyframe also has enabled `back` and `front` tangent objects with `magic: true`, and `lockangle` and `locklength` true. Thus these observed animation values are relative offsets, not absolute X positions.

## 7. Workshop share dialog

Chose Workshop → Share Wallpaper on Workshop, inspected the metadata dialog, and closed it without publishing or capturing a preview. It showed the title, unspecified genre, unset age rating, public visibility, empty description and missing required preview. Opening it changed `project.json` by adding `"tags": ["Unspecified"]`; the same was true after closing. No other project file changed and no `scene.pkg` appeared in the project during this limited observation. This does not establish what publishing would compile or write.

## Computer-use report

One menu click did not open the intended Workshop menu and was repeated. Three early saves ran before asynchronous property edits had propagated, so they were repeated after checking the files. The initial creation attempt left an empty scene and an unresponsive editor; restarting and retrying succeeded. The session took about 12 minutes. The hardest parts were recognizing the stalled editor and waiting for UI edits to reach the saved JSON. The sound layer initially had editor mute off; it was switched on immediately, but audible output was not checked. DPMS was checked after each action batch and remained false throughout; the monitor was never observed awake.

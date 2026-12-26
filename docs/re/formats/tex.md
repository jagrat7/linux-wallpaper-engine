# `.tex` texture container

Wallpaper Engine 2.8.52. Reference implementation: [`dev/re/tools/tex.py`](../../../dev/re/tools/tex.py) (reader, writer, census).

## Where this comes from

| Source | What it gave |
| --- | --- |
| `resourcecompiler64.exe` `FUN_14005c930` | The writer. Every field below is written by it, in this order |
| `resourcecompiler64.exe` `FUN_140007040` + `FUN_140006160` | The reader, with the version branches for older files |
| `wallpaper64.exe` `FUN_14015a940` (calls `FUN_140158b20` TEXI, `FUN_140158c90` TEXB, `FUN_14015a590` TEXS) | The engine's copy of the same reader |
| 2,216 real files (440 in the install, 1,776 unpacked from 159 workshop `scene.pkg`) | `tex.py verify` re-serializes all of them byte for byte; `tex.py stats` gave the counts below |
| The real compiler, run under Wine (`dev/re/tools/rc.sh`) | Output of `tex.py from-rgba` equals the compiler's output for the same pixels except the 4 colour bytes; `-pngExport` accepts files written by `tex.py` |

Confidence is "confirmed" unless a row says otherwise.

## Conventions

- Little endian. `u32`/`i32` are 4 bytes, `f32` is IEEE float.
- A chunk tag is 8 ASCII characters followed by one NUL (9 bytes): 4 letters and a 4 digit decimal version, for example `TEXB0004\0`.
- The reader takes the version with `atoi(tag + 4)` and compares only the first 4 letters, so a version it does not know is parsed like the newest one it knows.
- No padding or alignment anywhere. Chunks follow each other directly; there are no chunk lengths.

## File layout

```
"TEXV0005\0"                      container
"TEXI0001\0"  header              texture info
"TEXB000n\0"  images              bitmap data, n = 1..4
["TEXS000n\0" frames]             sprite sheet frames, n = 1..3, only for animated textures
```

After `TEXV0005` the reader loops: read a tag, dispatch on `TEXI`/`TEXB`/`TEXS`, stop at end of data or at an unknown tag. Every file seen has the order above.

A second container, `TEXV0004`, is still readable (`FUN_140005ff0` reads its header, then the TEXB reader runs with version 0, which means one image and no LZ4 fields). No such file exists in the install or in 159 workshop items, so its header is not documented here.

### TEXI: texture info

| Offset | Type | Field | Notes |
| --- | --- | --- | --- |
| 0 | u32 | `format` | Pixel format of raw mip data, see below |
| 4 | u32 | `flags` | Bit set, see below. The reader ORs it into flags it already has |
| 8 | u32 | `texture_width` | Size of mip 0 as stored |
| 12 | u32 | `texture_height` | |
| 16 | u32 | `image_width` | Size of the picture inside the texture. UVs are scaled by image/texture |
| 20 | u32 | `image_height` | |
| 24 | u32 | `depth` | **Only present when `flags & 0x40`** (3D texture) |
| 24 or 28 | u32 | `color` | Only when the TEXI version is at least 1. Dominant colour, bytes R, G, B, A |

All 2,216 files are `TEXI0001`.

`color`: the compiler fills it from `FUN_140096aa0`. `resourceutil64.dll` exports `GetDominantColor` and `GetDominantColorFromImage`, which is where the name comes from. It is not an average: greyscale masks store `0xFF000000`, a blue/yellow gradient stored a saturated teal. Video textures store 0. The exact algorithm was not reversed, but its behaviour was measured with the real compiler on 256x256 test images:

| Image | Stored bytes R, G, B, A |
|---|---|
| solid (255, 0, 0) | 255, 0, 0, 255 |
| solid (10, 20, 30) | 9, 20, 30, 255 |
| solid grey (128, 128, 128) | 0, 0, 0, 255 |
| half orange (200, 100, 50), half blue (20, 40, 220) | 20, 40, 220, 255 |
| a quarter orange, three quarters blue | 20, 40, 220, 255 |
| 78% fully transparent red, 22% opaque green | 255, 0, 0, 255 |

So it picks one vivid colour rather than blending, ignores unsaturated pixels, does not weight by alpha, and always stores alpha 255. `tex.py` writes `0xFF000000`, which is what the compiler writes for colourless images. Not confirmed: what the engine does with the value (most likely the automatic "scheme colour").

How texture and image size relate, from the census:

| Case | Rule |
| --- | --- |
| Raw RGBA8888 / RG88 / R8 written by the current compiler (TEXB0004) | `texture == image`. Non power of two sizes are normal, also with mipmaps (436 of 436 files) |
| Raw DXT1/3/5 | Texture is the image rounded up so every stored mip is a multiple of 4 pixels: multiple of `4 * 2^(mips-1)`. Example: image 2867x1519, 4 mips, texture 2880x1536 |
| Older raw files (TEXB0001 to 0003) | Often padded to the next power of two, image in the top left |
| Embedded PNG/JPEG (`image_format != -1`) | The header often holds the next power of two, but the reader overwrites `texture_*` with `image_*` when `image_format != -1`. Mip 0 is the image size |

### `format`

Set by the compiler from the `format` string of the `.tex-json` sidecar (`resourcecompiler64.exe` `FUN_14005db70`, the block before the call to the writer).

| Value | Name | Bytes per mip | Evidence |
| --- | --- | --- | --- |
| 0 | RGBA8888, bytes in R, G, B, A order, rows top to bottom | `w*h*4` | 1,114 files; compiler output |
| 3 | ETC1 | `ceil(w/4)*ceil(h/4)*8` | `-transcode -f ETC1 -c force` (mobile export) |
| 4 | DXT5 (BC3) | `ceil(w/4)*ceil(h/4)*16` | 206 files; compiler default |
| 5 | ETC2 with alpha | `ceil(w/4)*ceil(h/4)*16` | `-transcode -f ETC2 -c force` (mobile export) |
| 6 | DXT3 (BC2) | same as DXT5 | 4 files |
| 7 | DXT1 (BC1) | `ceil(w/4)*ceil(h/4)*8` | 5 files; compiler output |
| 8 | RG88 | `w*h*2` | 282 files |
| 9 | R8 | `w*h` | 605 files |
| 12 | BC7 | `ceil(w/4)*ceil(h/4)*16` | compiler output with `"format":"bc7"` |

Values 1, 2, 10, 11, 13, 14 and 15 are named in `tex.py` after the open source `linux-wallpaperengine` reader (RGB888, RGB565, RG1616F, R16F, RGBA1010102, RGBA16161616F, RGB161616F). No file here uses them and no compiler run produced them: treat as unconfirmed. The sidecar string `"rgb888"` does not select format 1; it produces format 0.

For embedded images and video the format is always 0.

### `flags`

| Bit | Name | Source |
| --- | --- | --- |
| 0x01 | No interpolation (point sampling) | `.tex-json` `nointerpolation`; 62 files |
| 0x02 | Clamp UVs (no repeat) | `.tex-json` `clampuvs`; 1,941 files |
| 0x04 | Sprite sheet / animated: a `TEXS` chunk follows | Set when the input is a GIF, an image sequence or a sprite sheet; 107 files, all with TEXS |
| 0x08 | Single mip | The reader sets it when image 0 has fewer than 2 mips. The `-tex` compiler never stores it (0 of 2,216 files); `-transcode` writes the loaded flags back, so mobile textures carry it |
| 0x10 | Unknown | 10 files, all in the bundled `razer_bedroom` project. The 2.8.52 compiler never sets it |
| 0x20 | Video | Input was `.mp4`. The one mip is the MP4 file itself; `format` 0, `image_format` -1, `color` 0; 4 files |
| 0x40 | 3D texture | `.tex-json` `slice3d`. Adds `depth` to the header and to every mip; 28 files (the LUTs) |
| 0x80000 | Alpha channel priority | `.tex-json` `alphachannelpriority`; 82 files, mostly particle textures |

### TEXB: images

```
u32  image_count
i32  image_format            only if version >= 3, else -1
u32  variant_def_count       only if version >= 4, else 0
variant_def[variant_def_count]
image[image_count]
```

`image_count` is 1 in all 2,216 files, including sprite sheets (frames share one atlas image).

`image_format` is a FreeImage `FREE_IMAGE_FORMAT`. -1 means the mips hold raw pixels in `format`. Otherwise every mip holds one complete image file that the engine decodes with FreeImage at load time (`LoadNativeImageBitsFromMemory` in `resourceutil64.dll`). Seen: 13 (PNG, 501 files) and 2 (JPEG, 57 files). The compiler only produces those two.

```
image:
    u32  mip_count
    mip[mip_count]

mip:
    u32  width
    u32  height
    u32  depth                only if flags & 0x40
    u32  lz4                  only if version >= 2; bit 0 set = data is LZ4
    u32  decompressed_size    only if version >= 2
    u32  size
    u8   data[size]
    variant_groups            only if variant_def_count != 0
```

- The reader rejects `width > 8192`, `height > 8192` or `depth > 128` ("Invalid texture resolution").
- `lz4`: the data is one raw LZ4 block (no frame header), decoded with `LZ4_decompress_safe` into `decompressed_size` bytes. The compiler tries LZ4 only on levels of 16,384 bytes or more and keeps the raw bytes when LZ4 does not shrink them ("Discarding compression, not worth it."). `-nolz4` turns it off.
- `decompressed_size`: the raw byte count for raw levels, also when `lz4` is 0 (all 4,321 raw levels in TEXB0002 and later); 0 for embedded images and video.
- Mip levels halve with integer division (`333x246`, `166x123`, `83x61`, ...). The current compiler stops early: for RGBA the last level is the last one whose smaller side is still 4 pixels or more (512x512 ends at 4x4, 1920x1080 at 7x4, 300x200 at 9x6), and a 256x128 DXT5 test ended at 16x8. Older files go further. Embedded formats store each level as its own PNG/JPEG.
- All 28 3D textures in the sample are the LUTs in `assets/materials/lut`, and all are embedded PNGs: a 32x1024 PNG for a 32x32x32 texture, mip `width, height, depth` = 32, 32, 32, and `image_width` 1024, `image_height` 32 in the header. A raw 3D mip would be `width * height * depth` pixels; no such file was seen.

#### Variants (TEXB0004)

No file in the install or the workshop sample uses them (`variant_def_count` is 0 in all 684 TEXB0004 files), so this part is read from code only and never exercised.

```
variant_def:
    u32   a
    u32   b
    u32   c
    char  condition[]         NUL terminated JSON

variant_groups (after each mip):
    u32  group_count
    group[group_count]:
        u32  variant_count
        variant[variant_count]:
            u32  unknown
            u32  def_id         matched against the defs
            u32  x, y, width, height    rectangle inside the mip
            u32  image_format   passed to the FreeImage decoder
            u32  size
            u8   data[size]
```

They come from the `variants` array of the `.tex-json` (`options[]` with `file`, `blend`, `variantcondition`). The engine evaluates `condition` (keys such as `$__default`) and pastes the chosen variant's rectangle over the mip (`resourcecompiler64.exe` `FUN_140005d10`).

### TEXS: sprite sheet frames

Present only for animated textures (flag 0x04).

```
u32  frame_count
u32  sheet_width          only if version >= 3; one frame's width in pixels (the GIF size)
u32  sheet_height         only if version >= 3
frame[frame_count]

frame:
    u32  image             index into the TEXB images (always 0 in the sample)
    f32  duration          seconds
    x, y                   top left corner in pixels of that image's mip 0
    width_x, width_y       vector along the frame's width
    height_x, height_y     vector along the frame's height
```

The six numbers after `duration` are `i32` in TEXS0001 and `f32` in TEXS0002 and TEXS0003. For versions below 3 the reader uses `image_width`/`image_height` in place of `sheet_width`/`sheet_height`.

An upright frame has `width_y = 0` and `height_x = 0`. The reader divides every value by the size of mip 0 to get UVs. All 107 animated files in the sample are upright, so a rotated frame (`width_x = 0`, `height_y = 0`) is an inference from the field layout, not something observed.

Example from the real compiler, a 3 frame 64x48 GIF at 0.2 s per frame: `texture 192x64`, `sheet 64x48`, frames at x = 0, 64, 128, each `width (64, 0)`, `height (0, 48)`.

## Minimal writer

What `tex.py from-rgba` emits, and what the real compiler emits for `{"format":"rgba8888","forcerawcompression":true,"nomip":true}`:

```
"TEXV0005\0" "TEXI0001\0"
u32 0            format RGBA8888
u32 flags        0, or 2 for clamp
u32 w, u32 h     texture size
u32 w, u32 h     image size
u32 0xFF000000   colour
"TEXB0004\0"
u32 1            image count
i32 -1           raw pixels
u32 0            no variants
u32 1            mip count
u32 w, u32 h
u32 0            not LZ4
u32 w*h*4        decompressed size
u32 w*h*4        size
RGBA bytes, top row first
```

Embedding a PNG unchanged is the same with `image_format = 13`, `decompressed_size = 0` and the PNG file as mip data (`tex.py from-png --embed`). The real `-pngExport` decodes both forms correctly.

`-pngExport` writes red and blue swapped (for its own compiler output too). That is a quirk of the export tool, not of the container: the stored bytes are R, G, B, A.

## Not confirmed

- Flag 0x10.
- The exact `color` algorithm and where the engine uses the value.
- Formats other than 0, 3, 4, 5, 6, 7, 8, 9, 12.
- Everything about variants beyond the byte layout.
- `TEXV0004` header layout.

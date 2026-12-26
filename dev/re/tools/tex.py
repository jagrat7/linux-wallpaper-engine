#!/usr/bin/env python3
"""Wallpaper Engine texture container (.tex) reader and writer.

The byte layout is documented in docs/re/formats/tex.md. Field names follow that
document. Everything is little endian; tags are 8 ASCII characters plus a NUL.

Usage:
    python3 -I tex.py info    file.tex
    python3 -I tex.py stats   dir_or_file [...]      # parse everything, print a census
    python3 -I tex.py verify  dir_or_file [...]      # parse, re-serialize, compare bytes
    python3 -I tex.py export  file.tex out_prefix    # dump mip 0 of every image (.rgba/.png/...)
    python3 -I tex.py from-png  in.png out.tex [--embed] [--clamp] [--nointerpolation]
    python3 -I tex.py from-rgba in.rgba WIDTH HEIGHT out.tex
    python3 -I tex.py selftest
"""
import os
import struct
import sys
import zlib
from collections import Counter

# Pixel formats (TEXI.format). 0, 3, 4, 5, 6, 7, 8, 9 and 12 were produced with the real compiler;
# the other names come from the open source linux-wallpaperengine reader and are unconfirmed.
FORMAT_NAMES = {
    0: "RGBA8888",
    1: "RGB888",
    2: "RGB565",
    3: "ETC1",
    4: "DXT5",
    5: "ETC2",
    6: "DXT3",
    7: "DXT1",
    8: "RG88",
    9: "R8",
    10: "RG1616F",
    11: "R16F",
    12: "BC7",
    13: "RGBA1010102",
    14: "RGBA16161616F",
    15: "RGB161616F",
}

# TEXI.flags bits.
FLAG_NO_INTERPOLATION = 0x01
FLAG_CLAMP_UVS = 0x02
FLAG_SPRITE = 0x04          # animated: a TEXS chunk follows
FLAG_SINGLE_MIP = 0x08      # set by the loader when image 0 has fewer than 2 mips; -transcode writes it back
FLAG_VIDEO = 0x20           # the single mip is an MP4 file, not pixels
FLAG_3D = 0x40              # volume texture ("slice3d"): header and every mip carry a depth
FLAG_ALPHA_CHANNEL_PRIORITY = 0x80000  # "alphachannelpriority" in the .tex-json sidecar
FLAG_NAMES = {
    0x01: "nointerpolation",
    0x02: "clampuvs",
    0x04: "sprite",
    0x08: "singlemip",
    0x10: "0x10",
    0x20: "video",
    0x40: "3d",
    0x80: "0x80",
    0x80000: "alphachannelpriority",
}

# FreeImage FREE_IMAGE_FORMAT values seen in TEXB.image_format.
FIF_NAMES = {
    -1: "raw",
    0: "BMP", 1: "ICO", 2: "JPEG", 3: "JNG", 4: "KOALA", 5: "LBM", 6: "MNG", 7: "PBM",
    8: "PBMRAW", 9: "PCD", 10: "PCX", 11: "PGM", 12: "PGMRAW", 13: "PNG", 14: "PPM",
    15: "PPMRAW", 16: "RAS", 17: "TARGA", 18: "TIFF", 19: "WBMP", 20: "PSD", 21: "CUT",
    22: "XBM", 23: "XPM", 24: "DDS", 25: "GIF", 26: "HDR", 27: "FAXG3", 28: "SGI",
    29: "EXR", 30: "J2K", 31: "JP2", 32: "PFM", 33: "PICT", 34: "RAW", 35: "WEBP", 36: "JXR",
}
FIF_JPEG = 2
FIF_PNG = 13


class TexError(Exception):
    pass


# --------------------------------------------------------------------------- LZ4

def lz4_block_decompress(src, expected_size):
    """Decode one raw LZ4 block (no frame header), as LZ4_decompress_safe does."""
    out = bytearray()
    pos = 0
    end = len(src)
    while pos < end:
        token = src[pos]
        pos += 1
        literal = token >> 4
        if literal == 15:
            while True:
                extra = src[pos]
                pos += 1
                literal += extra
                if extra != 255:
                    break
        out += src[pos:pos + literal]
        pos += literal
        if pos >= end:
            break
        offset = src[pos] | (src[pos + 1] << 8)
        pos += 2
        if offset == 0 or offset > len(out):
            raise TexError("LZ4: bad match offset")
        match = token & 15
        if match == 15:
            while True:
                extra = src[pos]
                pos += 1
                match += extra
                if extra != 255:
                    break
        match += 4
        start = len(out) - offset
        if offset >= match:
            out += out[start:start + match]
        else:
            chunk = bytes(out[start:])
            repeats, rest = divmod(match, offset)
            out += chunk * repeats + chunk[:rest]
    if len(out) != expected_size:
        raise TexError("LZ4: got %d bytes, header says %d" % (len(out), expected_size))
    return bytes(out)


def lz4_block_size(src):
    """Decoded length of a raw LZ4 block without materializing it."""
    total = 0
    pos = 0
    end = len(src)
    while pos < end:
        token = src[pos]
        pos += 1
        literal = token >> 4
        if literal == 15:
            while True:
                extra = src[pos]
                pos += 1
                literal += extra
                if extra != 255:
                    break
        total += literal
        pos += literal
        if pos >= end:
            break
        pos += 2
        match = token & 15
        if match == 15:
            while True:
                extra = src[pos]
                pos += 1
                match += extra
                if extra != 255:
                    break
        total += match + 4
    if pos != end:
        raise TexError("LZ4: block overruns its buffer")
    return total


def lz4_block_store(raw):
    """Valid LZ4 block made of one literal run (no matching). Enough for a writer."""
    out = bytearray()
    length = len(raw)
    if length < 15:
        out.append(length << 4)
    else:
        out.append(0xF0)
        rest = length - 15
        while rest >= 255:
            out.append(255)
            rest -= 255
        out.append(rest)
    out += raw
    return bytes(out)


# ------------------------------------------------------------------------- model

class Mip:
    def __init__(self, width, height, data, depth=1, lz4=0, decompressed_size=0, variants=None):
        self.width = width
        self.height = height
        self.depth = depth
        self.lz4 = lz4                              # u32, bit 0 = data is one raw LZ4 block
        self.decompressed_size = decompressed_size  # u32, 0 when not compressed
        self.data = data                            # bytes as stored in the file
        self.variants = variants                    # list of groups, each a list of Variant; None if no defs

    def pixels(self):
        if self.lz4 & 1:
            return lz4_block_decompress(self.data, self.decompressed_size)
        return self.data


class VariantDef:
    def __init__(self, a, b, c, condition):
        self.a, self.b, self.c, self.condition = a, b, c, condition


class Variant:
    def __init__(self, fields, data):
        self.fields = fields  # 7 u32: unknown, def id, x, y, width, height, image format
        self.data = data


class Frame:
    def __init__(self, image, duration, x, y, width_x, width_y, height_x, height_y):
        self.image = image          # index into Texture.images
        self.duration = duration    # seconds
        self.x, self.y = x, y       # top left corner in pixels of that image's mip 0
        self.width_x, self.width_y = width_x, width_y      # vector along the frame's width
        self.height_x, self.height_y = height_x, height_y  # vector along the frame's height


class Texture:
    def __init__(self):
        self.container = "TEXV0005"
        self.info_version = 1
        self.format = 0
        self.flags = 0
        self.texture_width = 0
        self.texture_height = 0
        self.image_width = 0
        self.image_height = 0
        self.depth = None            # only present with FLAG_3D
        self.color = 0               # TEXI0001: u32, R,G,B,A bytes of a representative colour (see docs)
        self.bitmap_version = 3
        self.image_format = -1       # FREE_IMAGE_FORMAT of the mip payloads, -1 = raw pixels
        self.variant_defs = []       # TEXB0004 only
        self.images = []             # list of list of Mip
        self.sprite_version = None   # TEXS version, None when absent
        self.sprite_width = 0
        self.sprite_height = 0
        self.frames = []
        self.trailing = b""

    @property
    def format_name(self):
        return FORMAT_NAMES.get(self.format, "format%d" % self.format)

    @property
    def flag_names(self):
        return [name for bit, name in FLAG_NAMES.items() if self.flags & bit]


# ------------------------------------------------------------------------ reader

class Reader:
    def __init__(self, blob):
        self.blob = blob
        self.pos = 0

    def need(self, count):
        if self.pos + count > len(self.blob):
            raise TexError("truncated at 0x%x (need %d bytes)" % (self.pos, count))

    def u32(self):
        self.need(4)
        value = struct.unpack_from("<I", self.blob, self.pos)[0]
        self.pos += 4
        return value

    def i32(self):
        self.need(4)
        value = struct.unpack_from("<i", self.blob, self.pos)[0]
        self.pos += 4
        return value

    def f32(self):
        self.need(4)
        value = struct.unpack_from("<f", self.blob, self.pos)[0]
        self.pos += 4
        return value

    def cstring(self):
        end = self.blob.find(b"\0", self.pos)
        if end < 0:
            raise TexError("unterminated string at 0x%x" % self.pos)
        value = self.blob[self.pos:end]
        self.pos = end + 1
        return value

    def take(self, count):
        self.need(count)
        value = self.blob[self.pos:self.pos + count]
        self.pos += count
        return value

    def tag(self, prefix):
        raw = self.cstring()
        if len(raw) != 8 or not raw.startswith(prefix) or not raw[4:].isdigit():
            raise TexError("expected %s chunk, found %r at 0x%x" % (prefix.decode(), raw[:16], self.pos))
        return int(raw[4:])


def parse(blob):
    reader = Reader(blob)
    texture = Texture()
    container = reader.cstring()
    if container != b"TEXV0005":
        raise TexError("unsupported container %r" % container[:16])

    texture.info_version = reader.tag(b"TEXI")
    texture.format = reader.u32()
    texture.flags = reader.u32()
    texture.texture_width = reader.u32()
    texture.texture_height = reader.u32()
    texture.image_width = reader.u32()
    texture.image_height = reader.u32()
    if texture.flags & FLAG_3D:
        texture.depth = reader.u32()
    if texture.info_version >= 1:
        texture.color = reader.u32()

    version = texture.bitmap_version = reader.tag(b"TEXB")
    image_count = reader.u32()
    if version >= 3:
        texture.image_format = reader.i32()
    def_count = reader.u32() if version >= 4 else 0
    for _ in range(def_count):
        a, b, c = reader.u32(), reader.u32(), reader.u32()
        texture.variant_defs.append(VariantDef(a, b, c, reader.cstring()))
    for _ in range(image_count):
        mips = []
        for _ in range(reader.u32()):
            width = reader.u32()
            height = reader.u32()
            depth = reader.u32() if texture.flags & FLAG_3D else 1
            lz4 = decompressed = 0
            if version >= 2:
                lz4 = reader.u32()
                decompressed = reader.u32()
            data = reader.take(reader.u32())
            variants = None
            if def_count:
                variants = []
                for _ in range(reader.u32()):
                    group = []
                    for _ in range(reader.u32()):
                        fields = [reader.u32() for _ in range(7)]
                        group.append(Variant(fields, reader.take(reader.u32())))
                    variants.append(group)
            mips.append(Mip(width, height, data, depth, lz4, decompressed, variants))
        texture.images.append(mips)

    if reader.pos < len(blob):
        texture.sprite_version = reader.tag(b"TEXS")
        frame_count = reader.u32()
        if texture.sprite_version >= 3:
            texture.sprite_width = reader.u32()
            texture.sprite_height = reader.u32()
        else:
            texture.sprite_width = texture.image_width
            texture.sprite_height = texture.image_height
        number = reader.i32 if texture.sprite_version == 1 else reader.f32
        for _ in range(frame_count):
            image = reader.u32()
            duration = reader.f32()
            texture.frames.append(Frame(image, duration, *[number() for _ in range(6)]))
    texture.trailing = blob[reader.pos:]
    return texture


def load(path):
    with open(path, "rb") as handle:
        return parse(handle.read())


# ------------------------------------------------------------------------ writer

def serialize(texture):
    out = [b"TEXV0005\0", b"TEXI%04d\0" % texture.info_version]
    out.append(struct.pack("<6I", texture.format, texture.flags, texture.texture_width,
                           texture.texture_height, texture.image_width, texture.image_height))
    if texture.flags & FLAG_3D:
        out.append(struct.pack("<I", texture.depth))
    if texture.info_version >= 1:
        out.append(struct.pack("<I", texture.color))

    version = texture.bitmap_version
    out.append(b"TEXB%04d\0" % version)
    out.append(struct.pack("<I", len(texture.images)))
    if version >= 3:
        out.append(struct.pack("<i", texture.image_format))
    if version >= 4:
        out.append(struct.pack("<I", len(texture.variant_defs)))
        for definition in texture.variant_defs:
            out.append(struct.pack("<3I", definition.a, definition.b, definition.c))
            out.append(definition.condition + b"\0")
    for mips in texture.images:
        out.append(struct.pack("<I", len(mips)))
        for mip in mips:
            out.append(struct.pack("<II", mip.width, mip.height))
            if texture.flags & FLAG_3D:
                out.append(struct.pack("<I", mip.depth))
            if version >= 2:
                out.append(struct.pack("<II", mip.lz4, mip.decompressed_size))
            out.append(struct.pack("<I", len(mip.data)))
            out.append(mip.data)
            if version >= 4 and texture.variant_defs:
                out.append(struct.pack("<I", len(mip.variants)))
                for group in mip.variants:
                    out.append(struct.pack("<I", len(group)))
                    for variant in group:
                        out.append(struct.pack("<7I", *variant.fields))
                        out.append(struct.pack("<I", len(variant.data)))
                        out.append(variant.data)
    if texture.sprite_version is not None:
        out.append(b"TEXS%04d\0" % texture.sprite_version)
        out.append(struct.pack("<I", len(texture.frames)))
        if texture.sprite_version >= 3:
            out.append(struct.pack("<II", texture.sprite_width, texture.sprite_height))
        pattern = "<If6i" if texture.sprite_version == 1 else "<If6f"
        for frame in texture.frames:
            out.append(struct.pack(pattern, frame.image, frame.duration, frame.x, frame.y,
                                   frame.width_x, frame.width_y, frame.height_x, frame.height_y))
    out.append(texture.trailing)
    return b"".join(out)


def next_pow2(value):
    power = 1
    while power < value:
        power *= 2
    return power


NEUTRAL_COLOR = 0xFF000000  # what the compiler stores for images without a dominant hue


def pad_rgba(rgba, width, height, new_width, new_height):
    if (width, height) == (new_width, new_height):
        return rgba
    rows = []
    filler = bytes(4 * (new_width - width))
    for row in range(height):
        rows.append(rgba[row * width * 4:(row + 1) * width * 4] + filler)
    rows.append(bytes(4 * new_width * (new_height - height)))
    return b"".join(rows)


def downsample(rgba, width, height):
    """2x2 box filter, the next mip level."""
    new_width, new_height = max(1, width // 2), max(1, height // 2)
    out = bytearray(new_width * new_height * 4)
    step_x = 2 if width > 1 else 1
    step_y = 2 if height > 1 else 1
    for y in range(new_height):
        top = y * step_y * width * 4
        bottom = min(y * step_y + step_y - 1, height - 1) * width * 4
        for x in range(new_width):
            left = x * step_x * 4
            right = min(x * step_x + step_x - 1, width - 1) * 4
            base = (y * new_width + x) * 4
            for channel in range(4):
                out[base + channel] = (rgba[top + left + channel] + rgba[top + right + channel] +
                                       rgba[bottom + left + channel] + rgba[bottom + right + channel] + 2) >> 2
    return bytes(out), new_width, new_height


def from_rgba(rgba, width, height, flags=0, mipmaps=False, lz4=False, pad_pow2=False):
    """Uncompressed RGBA8888 texture, laid out like resourcecompiler's TEXB0004 output.

    Current compiler output keeps the texture at the image size. Files from before TEXB0004
    often padded to a power of two with the image in the top left (pad_pow2).
    """
    if len(rgba) != width * height * 4:
        raise TexError("expected %d bytes of RGBA, got %d" % (width * height * 4, len(rgba)))
    texture = Texture()
    texture.format = 0
    texture.image_width, texture.image_height = width, height
    texture.texture_width, texture.texture_height = width, height
    if pad_pow2:
        texture.texture_width, texture.texture_height = next_pow2(width), next_pow2(height)
    texture.color = NEUTRAL_COLOR
    texture.bitmap_version = 4
    texture.image_format = -1
    level = pad_rgba(rgba, width, height, texture.texture_width, texture.texture_height)
    level_width, level_height = texture.texture_width, texture.texture_height
    mips = []
    while True:
        if lz4:
            mips.append(Mip(level_width, level_height, lz4_block_store(level), 1, 1, len(level)))
        else:
            # the compiler fills decompressed_size even when it stores the level uncompressed
            mips.append(Mip(level_width, level_height, level, 1, 0, len(level)))
        if not mipmaps or (level_width == 1 and level_height == 1):
            break
        level, level_width, level_height = downsample(level, level_width, level_height)
    texture.images = [mips]
    texture.flags = flags
    return texture


def from_png_embedded(png, flags=0):
    """Wrap a PNG file unchanged. The engine decodes it with FreeImage when the texture loads."""
    width, height = png_size(png)
    texture = Texture()
    texture.format = 0
    texture.flags = flags
    texture.image_width, texture.image_height = width, height
    texture.texture_width, texture.texture_height = width, height
    texture.color = NEUTRAL_COLOR
    texture.bitmap_version = 4
    texture.image_format = FIF_PNG
    texture.images = [[Mip(width, height, png)]]
    return texture


# -------------------------------------------------------------------- PNG helpers

PNG_MAGIC = b"\x89PNG\r\n\x1a\n"


def png_size(png):
    if png[:8] != PNG_MAGIC:
        raise TexError("not a PNG")
    return struct.unpack_from(">II", png, 16)


def png_decode(png):
    """Decode a non-interlaced 8 bit PNG to RGBA bytes. Returns (rgba, width, height)."""
    if png[:8] != PNG_MAGIC:
        raise TexError("not a PNG")
    pos = 8
    idat = []
    palette = transparency = None
    while pos < len(png):
        length, kind = struct.unpack_from(">I4s", png, pos)
        body = png[pos + 8:pos + 8 + length]
        pos += 12 + length
        if kind == b"IHDR":
            width, height, depth, color_type, _, _, interlace = struct.unpack(">IIBBBBB", body)
        elif kind == b"PLTE":
            palette = body
        elif kind == b"tRNS":
            transparency = body
        elif kind == b"IDAT":
            idat.append(body)
        elif kind == b"IEND":
            break
    if depth != 8 or interlace:
        raise TexError("only 8 bit non-interlaced PNG is supported by this helper")
    channels = {0: 1, 2: 3, 3: 1, 4: 2, 6: 4}[color_type]
    stride = width * channels
    raw = zlib.decompress(b"".join(idat))
    rows = []
    previous = bytearray(stride)
    pos = 0
    for _ in range(height):
        kind = raw[pos]
        line = bytearray(raw[pos + 1:pos + 1 + stride])
        pos += 1 + stride
        if kind == 1:
            for i in range(channels, stride):
                line[i] = (line[i] + line[i - channels]) & 255
        elif kind == 2:
            for i in range(stride):
                line[i] = (line[i] + previous[i]) & 255
        elif kind == 3:
            for i in range(stride):
                left = line[i - channels] if i >= channels else 0
                line[i] = (line[i] + ((left + previous[i]) >> 1)) & 255
        elif kind == 4:
            for i in range(stride):
                left = line[i - channels] if i >= channels else 0
                up = previous[i]
                corner = previous[i - channels] if i >= channels else 0
                estimate = left + up - corner
                dl, du, dc = abs(estimate - left), abs(estimate - up), abs(estimate - corner)
                best = left if dl <= du and dl <= dc else (up if du <= dc else corner)
                line[i] = (line[i] + best) & 255
        rows.append(line)
        previous = line
    out = bytearray(width * height * 4)
    flat = b"".join(rows)
    if color_type == 6:
        out[:] = flat
    elif color_type == 2:
        out[0::4], out[1::4], out[2::4] = flat[0::3], flat[1::3], flat[2::3]
        out[3::4] = b"\xff" * (width * height)
    elif color_type == 0:
        out[0::4] = out[1::4] = out[2::4] = flat
        out[3::4] = b"\xff" * (width * height)
    elif color_type == 4:
        out[0::4] = out[1::4] = out[2::4] = flat[0::2]
        out[3::4] = flat[1::2]
    else:
        alpha = (transparency or b"") + b"\xff" * 256
        for index, entry in enumerate(flat):
            out[index * 4:index * 4 + 3] = palette[entry * 3:entry * 3 + 3]
            out[index * 4 + 3] = alpha[entry]
    return bytes(out), width, height


def png_encode(rgba, width, height):
    def chunk(kind, body):
        return struct.pack(">I", len(body)) + kind + body + struct.pack(">I", zlib.crc32(kind + body))
    rows = b"".join(b"\0" + rgba[row * width * 4:(row + 1) * width * 4] for row in range(height))
    return (PNG_MAGIC + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)) +
            chunk(b"IDAT", zlib.compress(rows, 6)) + chunk(b"IEND", b""))


# ------------------------------------------------------------------------- checks

def raw_size(format_id, width, height, depth=1):
    """Bytes of one uncompressed mip level, or None for formats this tool does not size."""
    blocks = max(1, (width + 3) // 4) * max(1, (height + 3) // 4)
    sizes = {
        0: width * height * 4,
        1: width * height * 3,
        2: width * height * 2,
        3: blocks * 8,
        4: blocks * 16,
        5: blocks * 16,
        6: blocks * 16,
        7: blocks * 8,
        8: width * height * 2,
        9: width * height,
        10: width * height * 4,
        11: width * height * 2,
        12: blocks * 16,
        13: width * height * 4,
        14: width * height * 8,
        15: width * height * 6,
    }
    size = sizes.get(format_id)
    return None if size is None else size * depth


def sniff(data):
    for magic, name in ((PNG_MAGIC, "PNG"), (b"\xff\xd8\xff", "JPEG"), (b"GIF8", "GIF"),
                        (b"BM", "BMP"), (b"DDS ", "DDS"), (b"RIFF", "RIFF")):
        if data.startswith(magic):
            return name
    if data[4:8] == b"ftyp":
        return "MP4"
    return "?"


def find_textures(paths):
    for path in paths:
        if os.path.isdir(path):
            for root, _, names in os.walk(path):
                for name in sorted(names):
                    if name.endswith(".tex"):
                        yield os.path.join(root, name)
        else:
            yield path


def describe(texture):
    lines = [
        "container TEXV0005 / TEXI%04d / TEXB%04d%s" % (
            texture.info_version, texture.bitmap_version,
            "" if texture.sprite_version is None else " / TEXS%04d" % texture.sprite_version),
        "format %d (%s)  flags 0x%x %s" % (texture.format, texture.format_name, texture.flags, texture.flag_names),
        "texture %dx%d  image %dx%d%s  color 0x%08x" % (
            texture.texture_width, texture.texture_height, texture.image_width, texture.image_height,
            "" if texture.depth is None else "  depth %d" % texture.depth, texture.color),
        "image format %d (%s), %d image(s), %d variant def(s)" % (
            texture.image_format, FIF_NAMES.get(texture.image_format, "?"), len(texture.images),
            len(texture.variant_defs)),
    ]
    for definition in texture.variant_defs:
        lines.append("  variant def %d %d %d %r" % (definition.a, definition.b, definition.c, definition.condition))
    for index, mips in enumerate(texture.images):
        for level, mip in enumerate(mips):
            lines.append("  image %d mip %d: %dx%dx%d lz4=%d raw=%d stored=%d %s" % (
                index, level, mip.width, mip.height, mip.depth, mip.lz4, mip.decompressed_size,
                len(mip.data), sniff(mip.data) if texture.image_format != -1 else ""))
    if texture.sprite_version is not None:
        lines.append("sprite sheet %dx%d, %d frame(s)" % (
            texture.sprite_width, texture.sprite_height, len(texture.frames)))
        for frame in texture.frames[:8]:
            lines.append("  image %d  %.4fs  origin (%g, %g)  width (%g, %g)  height (%g, %g)" % (
                frame.image, frame.duration, frame.x, frame.y, frame.width_x, frame.width_y,
                frame.height_x, frame.height_y))
        if len(texture.frames) > 8:
            lines.append("  ...")
    if texture.trailing:
        lines.append("trailing bytes: %d" % len(texture.trailing))
    return "\n".join(lines)


def stats(paths, check_lz4=True):
    census = {name: Counter() for name in (
        "versions", "format", "flags", "flag combos", "image format", "payload", "mip count", "image count",
        "sprite", "lz4", "anomalies", "texture vs image", "variant defs")}
    total = failures = 0
    for path in find_textures(paths):
        total += 1
        try:
            with open(path, "rb") as handle:
                blob = handle.read()
            texture = parse(blob)
        except (TexError, struct.error, IndexError) as error:
            failures += 1
            print("FAIL %s: %s" % (path, error))
            continue
        census["versions"]["TEXI%04d TEXB%04d %s" % (
            texture.info_version, texture.bitmap_version,
            "-" if texture.sprite_version is None else "TEXS%04d" % texture.sprite_version)] += 1
        census["format"]["%d %s" % (texture.format, texture.format_name)] += 1
        census["flag combos"]["0x%02x" % texture.flags] += 1
        for bit in range(32):
            if texture.flags >> bit & 1:
                census["flags"]["0x%x" % (1 << bit)] += 1
        census["image format"]["%d %s" % (texture.image_format, FIF_NAMES.get(texture.image_format, "?"))] += 1
        census["image count"][len(texture.images)] += 1
        census["variant defs"][len(texture.variant_defs)] += 1
        census["sprite"]["frames" if texture.frames else "none"] += 1
        if texture.trailing:
            census["anomalies"]["trailing bytes"] += 1
        if bool(texture.flags & FLAG_SPRITE) != (texture.sprite_version is not None):
            census["anomalies"]["sprite flag without TEXS or TEXS without flag"] += 1
        if texture.image_format == -1:
            pow2 = (texture.texture_width & (texture.texture_width - 1)) == 0 and \
                   (texture.texture_height & (texture.texture_height - 1)) == 0
            census["texture vs image"]["raw: texture is pow2" if pow2 else "raw: texture not pow2"] += 1
            if texture.texture_width < texture.image_width or texture.texture_height < texture.image_height:
                census["anomalies"]["texture smaller than image"] += 1
        else:
            same = (texture.texture_width, texture.texture_height) == (texture.image_width, texture.image_height)
            census["texture vs image"]["embedded: texture == image" if same else "embedded: texture != image"] += 1
        for mips in texture.images:
            census["mip count"][len(mips)] += 1
            if texture.flags & FLAG_VIDEO:
                census["payload"]["video -> %s" % sniff(mips[0].data[:16])] += 1
                continue
            for level, mip in enumerate(mips):
                census["lz4"]["lz4=%d" % mip.lz4] += 1
                if texture.image_format != -1:
                    census["payload"]["fif %d -> %s" % (texture.image_format, sniff(mip.pixels()[:16]))] += 1
                    continue
                expected = raw_size(texture.format, mip.width, mip.height, mip.depth)
                if mip.lz4 & 1:
                    actual = lz4_block_size(mip.data) if check_lz4 else mip.decompressed_size
                    if actual != mip.decompressed_size:
                        census["anomalies"]["lz4 size mismatch"] += 1
                else:
                    actual = len(mip.data)
                    if mip.decompressed_size not in (0, actual):
                        census["anomalies"]["uncompressed mip with odd decompressed_size"] += 1
                if expected is None:
                    census["anomalies"]["unknown format size (format %d)" % texture.format] += 1
                elif expected != actual:
                    census["anomalies"]["raw size mismatch (format %d)" % texture.format] += 1
                if level == 0 and (mip.width, mip.height) != (texture.texture_width, texture.texture_height):
                    census["anomalies"]["mip 0 size differs from texture size"] += 1
    print("textures: %d, parse failures: %d" % (total, failures))
    for name, counter in census.items():
        print("%s:" % name)
        for key, count in sorted(counter.items(), key=lambda item: str(item[0])):
            print("    %-48s %d" % (key, count))
    return failures == 0


def verify(paths):
    ok = bad = 0
    for path in find_textures(paths):
        with open(path, "rb") as handle:
            blob = handle.read()
        try:
            same = serialize(parse(blob)) == blob
        except (TexError, struct.error, IndexError) as error:
            same = False
            print("FAIL %s: %s" % (path, error))
        if same:
            ok += 1
        else:
            bad += 1
            print("MISMATCH %s" % path)
    print("byte-exact reserialize: %d ok, %d different" % (ok, bad))
    return bad == 0


def export(path, prefix):
    texture = load(path)
    print(describe(texture))
    for index, mips in enumerate(texture.images):
        data = mips[0].pixels()
        if texture.image_format != -1:
            target = "%s_%d.%s" % (prefix, index, sniff(data).lower())
        elif texture.format == 0:
            target = "%s_%d.png" % (prefix, index)
            data = png_encode(data, mips[0].width, mips[0].height)
        else:
            target = "%s_%d.%s.bin" % (prefix, index, texture.format_name.lower())
        with open(target, "wb") as handle:
            handle.write(data)
        print("wrote %s" % target)


def selftest():
    width, height = 5, 3
    rgba = bytes((x * 40, y * 80, 200, 255)[c] for y in range(height) for x in range(width) for c in range(4))
    for options in ({}, {"mipmaps": True}, {"lz4": True, "mipmaps": True}, {"flags": FLAG_CLAMP_UVS},
                    {"pad_pow2": True, "mipmaps": True}):
        blob = serialize(from_rgba(rgba, width, height, **options))
        back = parse(blob)
        assert serialize(back) == blob
        assert (back.image_width, back.image_height) == (width, height)
        stride = back.texture_width * 4
        assert (back.texture_width, back.texture_height) == ((8, 4) if options.get("pad_pow2") else (5, 3))
        top = back.images[0][0].pixels()
        for y in range(height):
            assert top[y * stride:y * stride + width * 4] == rgba[y * width * 4:(y + 1) * width * 4]
        for mip in back.images[0]:
            assert len(mip.pixels()) == raw_size(0, mip.width, mip.height)
    png = png_encode(rgba, width, height)
    assert png_decode(png) == (rgba, width, height)
    embedded = parse(serialize(from_png_embedded(png)))
    assert embedded.image_format == FIF_PNG and embedded.images[0][0].data == png
    sample = bytes(range(256)) * 9 + b"abcabcabcabcabc"
    assert lz4_block_decompress(lz4_block_store(sample), len(sample)) == sample
    assert lz4_block_size(lz4_block_store(sample)) == len(sample)
    print("selftest ok")


def main(argv):
    if not argv:
        print(__doc__)
        return 2
    command, args = argv[0], argv[1:]
    if command == "info":
        print(describe(load(args[0])))
    elif command == "stats":
        return 0 if stats(args) else 1
    elif command == "verify":
        return 0 if verify(args) else 1
    elif command == "export":
        export(args[0], args[1])
    elif command == "from-png":
        flags = (FLAG_CLAMP_UVS if "--clamp" in args else 0) | \
                (FLAG_NO_INTERPOLATION if "--nointerpolation" in args else 0)
        with open(args[0], "rb") as handle:
            png = handle.read()
        if "--embed" in args:
            texture = from_png_embedded(png, flags)
        else:
            texture = from_rgba(*png_decode(png), flags=flags, mipmaps="--mipmaps" in args)
        with open(args[1], "wb") as handle:
            handle.write(serialize(texture))
        print(describe(texture))
    elif command == "from-rgba":
        with open(args[0], "rb") as handle:
            texture = from_rgba(handle.read(), int(args[1]), int(args[2]))
        with open(args[3], "wb") as handle:
            handle.write(serialize(texture))
        print(describe(texture))
    elif command == "selftest":
        selftest()
    else:
        print(__doc__)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))

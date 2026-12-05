#!/usr/bin/env python3
"""Wallpaper Engine model / puppet (.mdl) reader.

Decodes the mesh block, the skeleton (MDLS), animation tracks (MDLA) and
attachments (MDAT), and walks every section by its stored end offset. Parts that are not
decoded are reported as such, never guessed. Layout: docs/re/formats/mdl.md.

Writers cover static meshes (MDLV0023), version 13 puppets and a minimal editable
PUED0002 source accepted by resourcecompiler64.exe.

Usage:
    python3 -I mdl.py info     model.mdl
    python3 -I mdl.py stats    dir_or_file [...]   # census and self-check over every .mdl
    python3 -I mdl.py from-obj in.obj out.mdl [material.json]
    python3 -I mdl.py sample-source out_puppet.json
"""
import collections
import os
import json
import struct
import sys

# Vertex attributes in the order they are stored. (mask, bytes, name)
ATTRIBUTES = [
    (0x1, 12, "position"),
    (0x10000, 16, "attr_10000"),
    (0x2000000, 12, "attr_2000000"),
    (0x2, 12, "normal"),
    (0x4, 16, "tangent"),
    (0x800000, 16, "blend_indices"),
    (0x1000000, 16, "blend_weights"),
    (0x8, 8, "texcoord0"),
    (0x10, 12, "texcoord0_3"),
    (0x20, 16, "texcoord0_4"),
    (0x40, 8, "texcoord1"),
    (0x80, 12, "texcoord1_3"),
    (0x100, 16, "texcoord1_4"),
    (0x200, 8, "texcoord2"),
    (0x400, 12, "texcoord2_3"),
    (0x800, 16, "texcoord2_4"),
    (0x1000, 8, "texcoord3"),
    (0x2000, 12, "texcoord3_3"),
    (0x4000, 16, "texcoord3_4"),
    (0x20000, 8, "attr_20000"),
    (0x40000, 12, "attr_40000"),
    (0x80000, 16, "attr_80000"),
    (0x100000, 8, "attr_100000"),
    (0x200000, 12, "attr_200000"),
    (0x400000, 16, "attr_400000"),
    (0x8000, 16, "attr_8000"),
]

# Bytes that follow the bone tracks of one animation when every optional part is empty.
EMPTY_ANIMATION_TAIL = {1: 4, 3: 9, 5: 34, 6: 35}

FRAME = struct.Struct("<9f")  # position xyz, rotation xyz (radians), scale xyz


class MdlError(ValueError):
    pass


class Reader:
    def __init__(self, data, offset=0):
        self.data = data
        self.offset = offset

    def take(self, fmt):
        size = struct.calcsize(fmt)
        if self.offset + size > len(self.data):
            raise MdlError(f"read of {size} bytes past end at {self.offset}")
        values = struct.unpack_from(fmt, self.data, self.offset)
        self.offset += size
        return values

    def u8(self):
        return self.take("<B")[0]

    def u16(self):
        return self.take("<H")[0]

    def u32(self):
        return self.take("<I")[0]

    def i32(self):
        return self.take("<i")[0]

    def u64(self):
        return self.take("<Q")[0]

    def floats(self, count):
        return self.take(f"<{count}f")

    def cstring(self):
        end = self.data.find(b"\0", self.offset)
        if end < 0:
            raise MdlError(f"unterminated string at {self.offset}")
        text = self.data[self.offset:end].decode("utf-8", "replace")
        self.offset = end + 1
        return text

    def blob(self):
        size = self.u32()
        if self.offset + size > len(self.data):
            raise MdlError(f"blob of {size} bytes past end at {self.offset}")
        value = self.data[self.offset:self.offset + size]
        self.offset += size
        return value


def vertex_layout(vertex_format):
    """Returns [(name, byte offset, byte size)] and the stride for a vertex format mask."""
    layout, offset = [], 0
    for mask, size, name in ATTRIBUTES:
        if vertex_format & mask:
            layout.append((name, offset, size))
            offset += size
    return layout, offset


def read_mesh(reader, version, header_format, skin_count):
    mesh = {"materials": [reader.cstring() for _ in range(skin_count)]}
    mesh["flags"] = reader.u32() if version >= 4 else 0
    if mesh["flags"] & 2:
        mesh["flags_extra"] = reader.u32()
    if version >= 17:
        bounds = reader.floats(6)
        mesh["bounds_min"], mesh["bounds_max"] = bounds[:3], bounds[3:]
    mesh["vertex_format"] = reader.u32() if version >= 15 else header_format
    layout, stride = vertex_layout(mesh["vertex_format"])
    mesh["layout"], mesh["stride"] = layout, stride
    mesh["vertex_offset"] = reader.offset + 4
    vertices = reader.blob()
    if not stride or len(vertices) % stride:
        raise MdlError(f"vertex data {len(vertices)} does not fit stride {stride}")
    mesh["vertex_count"] = len(vertices) // stride
    mesh["index_offset"] = reader.offset + 4
    indices = reader.blob()
    if len(indices) % 6:
        raise MdlError(f"index data {len(indices)} is not whole triangles")
    mesh["index_count"] = len(indices) // 2
    if version >= 21:
        if reader.u8():
            mesh["vertex_set_count"] = reader.u32()
            mesh["vertex_set_bytes"] = len(reader.blob())
        if reader.u8():
            ranges = reader.blob()
            if len(ranges) % 16:
                raise MdlError("part table is not a multiple of 16 bytes")
            mesh["parts"] = [struct.unpack_from("<4I", ranges, i) for i in range(0, len(ranges), 16)]
    if version >= 23:
        mesh["part_group_count"] = reader.u32()
        if mesh["part_group_count"]:
            raise MdlError("part groups are present; their layout is not decoded")
    return mesh


def read_skeleton(reader, section_version, end):
    bone_count = reader.u32()
    bones = []
    for _ in range(bone_count):
        name = reader.cstring()
        kind = reader.u32()
        parent = reader.i32()
        matrix = reader.blob()
        if len(matrix) != 64:
            raise MdlError(f"bone matrix is {len(matrix)} bytes")
        bones.append({
            "name": name, "kind": kind, "parent": parent,
            "matrix": struct.unpack("<16f", matrix), "simulation": reader.cstring(),
        })
    skeleton = {"bones": bones, "decoded_to_end": False}
    try:
        if section_version >= 2:
            skeleton["unknown_count"] = reader.u16()
            if skeleton["unknown_count"]:
                raise MdlError("extra skeleton records are present; not decoded")
            if reader.u8():
                reader.offset += 64 * bone_count
            triple_count = reader.u32()
            reader.offset += 12 * triple_count
            reader.u32()
            if reader.u8():
                reader.offset += 76 * bone_count
            if reader.u8():
                reader.offset += 4 * bone_count
        if section_version >= 3 and reader.u8():
            reader.offset += 4 * bone_count
        skeleton["decoded_to_end"] = reader.offset == end
    except MdlError:
        pass
    return skeleton


def read_animations(reader, section_version, end):
    count = reader.u32()
    animations, complete = [], True
    tail = EMPTY_ANIMATION_TAIL.get(section_version)
    for _ in range(count):
        animation = {
            "id": reader.u64(), "name": reader.cstring(), "mode": reader.cstring(),
            "fps": reader.floats(1)[0], "frames": reader.u32(), "unknown": reader.u32(),
        }
        tracks = []
        for _ in range(reader.u32()):
            if reader.u32():
                raise MdlError("non-zero track prefix")
            offset = reader.offset + 4
            frames = reader.blob()
            if len(frames) % FRAME.size:
                raise MdlError("track is not a multiple of 36 bytes")
            tracks.append({"offset": offset, "frames": len(frames) // FRAME.size})
        animation["tracks"] = tracks
        animations.append(animation)
        if tail is None or any(reader.data[reader.offset:reader.offset + tail]):
            complete = False  # optional per-animation data follows; its layout is not decoded
            break
        reader.offset += tail
    if complete and reader.offset != end:
        complete = False
    return {"count": count, "animations": animations, "decoded_to_end": complete}


def read_attachments(reader, end):
    attachments = []
    for _ in range(reader.u16()):
        bone = reader.u16()
        name = reader.cstring()
        attachments.append({"bone": bone, "name": name, "matrix": reader.floats(16)})
    return {"attachments": attachments, "decoded_to_end": reader.offset == end}


def parse(data):
    if data[:4] != b"MDLV" or data[8:9] != b"\0" or not data[4:8].isdigit():
        raise MdlError("not an MDLV file")
    version = int(data[4:8])
    reader = Reader(data, 9)
    header_format, skin_count, mesh_count = reader.take("<3I")
    model = {
        "version": version, "vertex_format": header_format, "skin_count": skin_count,
        "meshes": [read_mesh(reader, version, header_format, skin_count) for _ in range(mesh_count)],
        "sections": [],
    }
    if version >= 24:
        model["unknown_v24"] = reader.take("<8B")
    if version >= 13:
        while True:
            tag = reader.cstring()
            if not tag:
                break
            if len(tag) != 8 or not tag[4:].isdigit():
                raise MdlError(f"unexpected section tag {tag!r} at {reader.offset}")
            end = reader.u32()
            if not reader.offset <= end <= len(data):
                raise MdlError(f"section {tag} ends at {end}, outside the file")
            section = {"tag": tag, "offset": reader.offset, "end": end}
            body = Reader(data, reader.offset)
            section_version = int(tag[4:])
            try:
                if tag.startswith("MDLS"):
                    section.update(read_skeleton(body, section_version, end))
                elif tag.startswith("MDLA"):
                    section.update(read_animations(body, section_version, end))
                elif tag.startswith("MDAT"):
                    section.update(read_attachments(body, end))
            except MdlError as error:
                section["error"] = str(error)
            model["sections"].append(section)
            reader.offset = end
    model["end"] = reader.offset
    model["padding"] = len(data) - reader.offset
    if any(data[reader.offset:]):
        raise MdlError(f"{model['padding']} non-zero bytes after the last section")
    return model


def serialize_static(material, positions, texcoords, indices):
    """Builds a MDLV0023 static mesh: one material, vertex format 0x9, 16-bit indices.

    positions: [(x, y, z)], texcoords: [(u, v)] already in file convention (v down), one per
    vertex. indices: flat triangle list.
    """
    if len(positions) != len(texcoords) or not positions:
        raise MdlError("positions and texcoords must have the same non-zero length")
    if len(positions) > 0x10000 or len(indices) % 3 or (indices and max(indices) >= len(positions)):
        raise MdlError("indices must be whole triangles into at most 65536 vertices")
    vertices = b"".join(struct.pack("<5f", *position, *texcoord)
                        for position, texcoord in zip(positions, texcoords))
    index_bytes = struct.pack(f"<{len(indices)}H", *indices)
    low = [min(position[axis] for position in positions) for axis in range(3)]
    high = [max(position[axis] for position in positions) for axis in range(3)]
    return b"".join([
        b"MDLV0023\0",
        struct.pack("<3I", 0x9, 1, 1),            # vertex format, skin count, mesh count
        material.encode("utf-8") + b"\0",
        struct.pack("<I", 0),                     # mesh flags
        struct.pack("<6f", *low, *high),
        struct.pack("<I", 0x9),                   # mesh vertex format
        struct.pack("<I", len(vertices)), vertices,
        struct.pack("<I", len(index_bytes)), index_bytes,
        b"\0\0",                                  # no extra vertex set, no part table
        struct.pack("<I", 0),                     # no part groups
        b"\0",                                    # end of sections
    ])


def sample_puppet_source(width=64, height=64):
    """An editable PUED0002 quad with a root bone and a sampled translation clip.

    The source belongs under models/. It reads materials/picture.tex and uses
    materials/picture.json, both relative to the project root.
    """
    vertices = []
    corners = [(-width / 2, -height / 2, 0, 1), (width / 2, -height / 2, 1, 1),
               (width / 2, height / 2, 1, 0), (-width / 2, height / 2, 0, 0)]
    for index, (x, y, u, v) in enumerate(corners):
        vertices.append({
            "id": index, "position": f"{x} {y} 0", "offset": "0 0 0",
            "uvs": f"{u} {v}", "indices": "0 0 0 0", "weights": "1 0 0 0",
            "vertexisland": 0,
        })
    return {
        "version": "PUED0002", "skinning": True, "materialbasedirectory": "materials/",
        "puppet": {
            "texture": "../materials/picture", "material": "picture",
            "vertices": vertices, "faces": [[0, 1, 2], [0, 2, 3]],
            "bones": [{"name": "Root", "origin": "0 0 0", "angles": "0 0 0", "parent": -1}],
        },
        "animations": [{
            "id": 101, "name": "Move", "mode": "single", "fps": 30, "length": 2,
            "bones": [{"id": 0, "origin": {"c0": [
                {"frame": 0, "value": 0}, {"frame": 2, "value": 20},
            ], "c1": [], "c2": []}}],
        }],
    }


def serialize_puppet_v13(material, vertices, indices, bones, animations):
    """Builds a MDLV0013 puppet, the oldest and simplest puppet layout.

    vertices: bytes, 52 per vertex (position 3f, bone indices 4 u32, bone weights 4f, uv 2f).
    indices: bytes, u16 triangle list.
    bones: [{"name", "kind", "parent", "matrix" (16 floats), "simulation"}].
    animations: [{"id", "name", "mode", "fps", "frames", "tracks": [bytes of 36-byte frames]}],
    one track per bone, each with frames + 1 records.
    """
    if len(vertices) % 52 or len(indices) % 6:
        raise MdlError("vertices must be 52 bytes each and indices whole u16 triangles")
    head = b"".join([
        b"MDLV0013\0", struct.pack("<3I", 0x1800009, 1, 1), material.encode("utf-8") + b"\0",
        struct.pack("<I", 0),
        struct.pack("<I", len(vertices)), vertices,
        struct.pack("<I", len(indices)), indices,
    ])
    skeleton = struct.pack("<I", len(bones)) + b"".join(
        bone["name"].encode("utf-8") + b"\0" + struct.pack("<IiI", bone["kind"], bone["parent"], 64)
        + struct.pack("<16f", *bone["matrix"]) + bone["simulation"].encode("utf-8") + b"\0"
        for bone in bones)
    body = [struct.pack("<I", len(animations))]
    for animation in animations:
        if len(animation["tracks"]) != len(bones):
            raise MdlError("every animation needs one track per bone")
        body.append(struct.pack("<Q", animation["id"]) + animation["name"].encode("utf-8") + b"\0"
                    + animation["mode"].encode("utf-8") + b"\0"
                    + struct.pack("<fIII", animation["fps"], animation["frames"], 0, len(bones)))
        for track in animation["tracks"]:
            if len(track) != (animation["frames"] + 1) * FRAME.size:
                raise MdlError("a track must hold frames + 1 records of 36 bytes")
            body.append(struct.pack("<II", 0, len(track)) + track)
        body.append(b"\0" * EMPTY_ANIMATION_TAIL[1])
    animation_bytes = b"".join(body)
    skeleton_end = len(head) + 9 + 4 + len(skeleton)
    animation_end = skeleton_end + 9 + 4 + len(animation_bytes)
    return b"".join([
        head,
        b"MDLS0001\0", struct.pack("<I", skeleton_end), skeleton,
        b"MDLA0001\0", struct.pack("<I", animation_end), animation_bytes,
        b"\0",
    ])


def rebuild_puppet_v13(data, model):
    """Re-serialises a parsed MDLV0013 puppet from its decoded fields (used as a self-check)."""
    mesh = model["meshes"][0]
    vertices = data[mesh["vertex_offset"]:mesh["vertex_offset"] + mesh["vertex_count"] * mesh["stride"]]
    indices = data[mesh["index_offset"]:mesh["index_offset"] + mesh["index_count"] * 2]
    bones = next(section["bones"] for section in model["sections"] if section["tag"].startswith("MDLS"))
    parsed = next(section["animations"] for section in model["sections"] if section["tag"].startswith("MDLA"))
    animations = [dict(animation, tracks=[data[track["offset"]:track["offset"] + track["frames"] * FRAME.size]
                                          for track in animation["tracks"]]) for animation in parsed]
    return serialize_puppet_v13(mesh["materials"][0], vertices, indices, bones, animations)


def obj_to_mdl(text, material=None):
    """Converts a triangulated OBJ (v, vt, f) the way the compiler does without a sidecar."""
    points, coords, vertices, lookup, indices, used = [], [], [], {}, [], None
    for line in text.splitlines():
        parts = line.split()
        if not parts:
            continue
        if parts[0] == "v":
            points.append(tuple(float(value) for value in parts[1:4]))
        elif parts[0] == "vt":
            coords.append((float(parts[1]), 1.0 - float(parts[2])))
        elif parts[0] == "usemtl" and used is None:
            used = parts[1]
        elif parts[0] == "f":
            if len(parts) != 4:
                raise MdlError("only triangles are supported")
            for corner in parts[1:]:
                fields = corner.split("/")
                key = (int(fields[0]) - 1, int(fields[1]) - 1 if len(fields) > 1 and fields[1] else None)
                if key not in lookup:
                    lookup[key] = len(vertices)
                    vertices.append(key)
                indices.append(lookup[key])
    material = material or f"materials/models/{used or 'default'}.json"
    positions = [points[point] for point, _ in vertices]
    texcoords = [coords[coord] if coord is not None else (0.0, 0.0) for _, coord in vertices]
    return serialize_static(material, positions, texcoords, indices)


def describe(model):
    lines = [f"MDLV{model['version']:04d}  vertex format {model['vertex_format']:#x}  "
             f"skins {model['skin_count']}  meshes {len(model['meshes'])}"]
    for index, mesh in enumerate(model["meshes"]):
        names = "+".join(name for name, _, _ in mesh["layout"])
        lines.append(f"  mesh {index}: {mesh['vertex_count']} vertices x {mesh['stride']} bytes ({names}), "
                     f"{mesh['index_count'] // 3} triangles, flags {mesh['flags']:#x}")
        lines.append(f"    materials: {', '.join(mesh['materials'])}")
        if "bounds_min" in mesh:
            lines.append(f"    bounds: {mesh['bounds_min']} .. {mesh['bounds_max']}")
        if "parts" in mesh:
            lines.append(f"    parts (id, unknown, first index, index count): {mesh['parts']}")
        if "vertex_set_bytes" in mesh:
            lines.append(f"    extra vertex set: {mesh['vertex_set_count']} x {mesh['vertex_set_bytes']} bytes")
    for section in model["sections"]:
        size = section["end"] - section["offset"]
        state = "decoded" if section.get("decoded_to_end") else "partly decoded"
        if "error" in section:
            state = f"not decoded ({section['error']})"
        elif section["tag"][:4] not in ("MDLS", "MDLA", "MDAT"):
            state = "not decoded"
        lines.append(f"  {section['tag']}: {size} bytes, {state}")
        for bone_index, bone in enumerate(section.get("bones", [])):
            position = bone["matrix"][12:15]
            extra = " simulated" if bone["simulation"] else ""
            lines.append(f"    bone {bone_index}: parent {bone['parent']} kind {bone['kind']} "
                         f"at ({position[0]:.2f}, {position[1]:.2f}, {position[2]:.2f}) {bone['name']!r}{extra}")
        for animation in section.get("animations", []):
            lines.append(f"    animation {animation['id']}: {animation['name']!r} {animation['mode']} "
                         f"{animation['fps']:g} fps, {animation['frames']} frames, {len(animation['tracks'])} tracks")
        for attachment in section.get("attachments", []):
            lines.append(f"    attachment {attachment['name']!r} on bone {attachment['bone']}")
    if model["padding"]:
        lines.append(f"  {model['padding']} zero bytes of padding after the last section")
    return "\n".join(lines)


def find_files(paths):
    for path in paths:
        if os.path.isdir(path):
            for folder, _, names in os.walk(path):
                for name in sorted(names):
                    if name.lower().endswith(".mdl"):
                        yield os.path.join(folder, name)
        else:
            yield path


def stats(paths):
    versions, formats, sections, states, failures = (collections.Counter() for _ in range(5))
    total = 0
    for path in find_files(paths):
        total += 1
        with open(path, "rb") as handle:
            data = handle.read()
        try:
            model = parse(data)
        except MdlError as error:
            failures[f"{os.path.basename(path)}: {error}"] += 1
            continue
        versions[f"MDLV{model['version']:04d}"] += 1
        if model["version"] == 13 and [section["tag"] for section in model["sections"]] == ["MDLS0001", "MDLA0001"]:
            same = rebuild_puppet_v13(data, model) == data[:model["end"]]
            states["MDLV0013 rebuilt " + ("byte-identical" if same else "DIFFERENT")] += 1
        for mesh in model["meshes"]:
            formats[f"{mesh['vertex_format']:#x}/{mesh['stride']}"] += 1
        for section in model["sections"]:
            sections[section["tag"]] += 1
            if section["tag"][:4] in ("MDLS", "MDLA", "MDAT"):
                key = "decoded" if section.get("decoded_to_end") else "partly decoded"
                states[f"{section['tag'][:4]} {key}"] += 1
    print(f"files: {total}, parsed: {total - sum(failures.values())}")
    print("versions:", dict(sorted(versions.items())))
    print("mesh vertex format/stride:", dict(sorted(formats.items())))
    print("sections:", dict(sorted(sections.items())))
    print("section decode:", dict(sorted(states.items())))
    for failure in failures:
        print("FAILED", failure)
    return 1 if failures else 0


def main(argv):
    if len(argv) >= 3 and argv[1] == "sample-source":
        with open(argv[2], "w", encoding="utf-8") as handle:
            json.dump(sample_puppet_source(), handle, indent=2)
            handle.write("\n")
        return 0
    if len(argv) >= 3 and argv[1] == "info":
        with open(argv[2], "rb") as handle:
            print(describe(parse(handle.read())))
        return 0
    if len(argv) >= 3 and argv[1] == "stats":
        return stats(argv[2:])
    if len(argv) >= 4 and argv[1] == "from-obj":
        with open(argv[2], encoding="utf-8") as handle:
            data = obj_to_mdl(handle.read(), argv[4] if len(argv) > 4 else None)
        parse(data)
        with open(argv[3], "wb") as handle:
            handle.write(data)
        return 0
    print(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))

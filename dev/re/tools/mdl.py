#!/usr/bin/env python3
"""Wallpaper Engine model / puppet (.mdl) reader.

Decodes the mesh block, skeleton (MDLS), animation tracks (MDLA), attachments
(MDAT), morphs (MDMP) and original bone matrices (MDLE), walking sections by stored end offsets.
Undecoded parts are reported as such. Layout: docs/re/formats/mdl.md.

Writers cover static meshes (MDLV0023), version 13 and 23 puppets, version-6
animation records and a minimal editable PUED0002 source accepted by resourcecompiler64.exe.

Usage:
    python3 -I mdl.py info     model.mdl
    python3 -I mdl.py stats    dir_or_file [...]   # census and self-check over every .mdl
    python3 -I mdl.py from-obj in.obj out.mdl [material.json]
    python3 -I mdl.py sample-source out_puppet.json
    python3 -I mdl.py sample-v23 out_puppet.mdl [--warp]
    python3 -I mdl.py verify dir_or_file [...]    # byte checks on supported puppet layouts
"""
import collections
import os
import json
import math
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


class UnsupportedMdlError(MdlError):
    pass


class Reader:
    def __init__(self, data, offset=0, end=None):
        self.data = data
        self.offset = offset
        self.end = len(data) if end is None else end

    def take(self, fmt):
        size = struct.calcsize(fmt)
        if self.offset + size > self.end:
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
        end = self.data.find(b"\0", self.offset, self.end)
        if end < 0:
            raise MdlError(f"unterminated string at {self.offset}")
        text = self.data[self.offset:end].decode("utf-8", "replace")
        self.offset = end + 1
        return text

    def blob(self):
        size = self.u32()
        if self.offset + size > self.end:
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
            mesh["vertex_set_offset"] = reader.offset + 4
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
    if section_version not in (1, 2, 3, 4):
        raise MdlError(f"skeleton version {section_version} is not decoded")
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
        if section_version == 4:
            controllers = []
            for _ in range(reader.u16()):
                controllers.append({
                    "name": reader.cstring(), "parent": reader.i32(), "kind": reader.u32(),
                    "matrix": reader.floats(16),
                })
            skeleton["controllers"] = controllers
            skeleton["extra_matrices"] = [reader.floats(16) for _ in bones] if reader.u8() else None
            skeleton["blend_rule_count"] = reader.u32()
            if skeleton["blend_rule_count"]:
                raise MdlError("skeleton blend rules are present; not decoded")
            if reader.u16():
                raise MdlError("skeleton IK bases are present; not decoded")
            if reader.u16():
                raise MdlError("skeleton IK sets are present; not decoded")
            skeleton["bone_bounds"] = [
                {"half_size": reader.floats(3), "matrix": reader.floats(16)} for _ in bones
            ] if reader.u8() else None
            skeleton["priority_order"] = [reader.u32() for _ in bones] if reader.u8() else None
            skeleton["draw_priorities"] = [reader.i32() for _ in bones] if reader.u8() else None
        elif section_version >= 2:
            skeleton["unknown_count"] = reader.u16()
            if skeleton["unknown_count"]:
                raise MdlError("extra skeleton records are present; not decoded")
            if reader.u8():
                reader.offset += 64 * bone_count
            triple_count = reader.u32()
            skeleton["blend_rule_count"] = triple_count
            reader.offset += 12 * triple_count
            reader.u32()
            if reader.u8():
                reader.offset += 76 * bone_count
            if reader.u8():
                reader.offset += 4 * bone_count
        if section_version == 3 and reader.u8():
            reader.offset += 4 * bone_count
        skeleton["decoded_to_end"] = reader.offset == end
    except MdlError as error:
        skeleton["error"] = str(error)
    return skeleton


def read_sampled_track(reader, stride):
    flags = reader.u32()
    offset = reader.offset + 4
    data = reader.blob()
    if len(data) % stride:
        raise MdlError(f"track is not a multiple of {stride} bytes")
    return {"flags": flags, "offset": offset, "frames": len(data) // stride}


def read_animation_tail_v6(reader, skeleton, mesh_count):
    if skeleton is None:
        raise MdlError("MDLA0006 requires the preceding skeleton to size optional tracks")
    bone_count = len(skeleton["bones"])
    controller_count = len(skeleton.get("controllers", []))
    tail = {
        "controller_tracks": [read_sampled_track(reader, FRAME.size) for _ in range(controller_count)],
        "blend_tracks": [read_sampled_track(reader, 4) for _ in range(skeleton.get("blend_rule_count", 0))],
        "texture_tracks": [read_sampled_track(reader, 4) for _ in range(reader.u32())],
    }
    tail["bone_alphas"] = [read_sampled_track(reader, 4) for _ in range(bone_count)] if reader.u8() else None
    morphs = None
    if reader.u8():
        morphs = []
        for _ in range(mesh_count):
            morph = {"flags": reader.u32()}
            if morph["flags"] & 1:
                morph["scale"] = reader.floats(1)[0]
                tracks = []
                for _ in range(reader.u16()):
                    index = reader.u16()
                    offset = reader.offset + 4
                    data = reader.blob()
                    if len(data) % 4:
                        raise MdlError("morph weights must be f32 records")
                    tracks.append({"index": index, "offset": offset, "frames": len(data) // 4})
                morph["tracks"] = tracks
            morphs.append(morph)
    tail["mesh_morphs"] = morphs
    tail["parameters"] = reader.take("<6I")
    tail["draw_priority_tracks"] = [read_sampled_track(reader, 4) for _ in range(bone_count)] if reader.u8() else None
    return tail


def read_animations(reader, section_version, end, skeleton=None, mesh_count=0):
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
            tracks.append(read_sampled_track(reader, FRAME.size))
        animation["tracks"] = tracks
        animations.append(animation)
        if section_version == 6:
            animation.update(read_animation_tail_v6(reader, skeleton, mesh_count))
            if animation["unknown"] & 1:
                animation["reference"] = reader.take("<H4I")
            animation["events"] = [{"time": reader.floats(1)[0], "payload": reader.cstring()}
                                   for _ in range(reader.u32())]
            continue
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
    if reader.offset != end:
        raise MdlError("MDAT0001 records must fill the section exactly")
    return {"attachments": attachments, "decoded_to_end": True}


def read_morphs(reader, meshes, end):
    decoded = []
    for mesh in meshes:
        count = reader.u16()
        morphs = {"shapes": []}
        if count:
            morphs.update(scale=reader.floats(1)[0], vertex_count=reader.u32())
            for _ in range(count):
                shape = {"id": reader.u64(), "name": reader.cstring()}
                for key, components, flag in (("positions", 3, 0), ("normals", 3, 0x400),
                                               ("tangents", 3, 0x800), ("alphas", 1, 0x1000)):
                    if flag and not mesh["flags"] & flag:
                        continue
                    data = reader.blob()
                    if len(data) != morphs["vertex_count"] * components * 2:
                        raise MdlError(f"morph {key} blob does not match its vertex count")
                    shape[key] = list(struct.iter_unpack(f"<{components}h", data))
                    if components == 1:
                        shape[key] = [value[0] for value in shape[key]]
                if mesh["flags"] & 0x2000:
                    shape["modifier"] = {"bone": reader.u32(), "mode": reader.u32(),
                                         "start": reader.floats(1)[0], "end": reader.floats(1)[0]}
                morphs["shapes"].append(shape)
        decoded.append(morphs)
    if reader.offset != end:
        raise MdlError("MDMP0001 records must fill the section exactly")
    return {"meshes": decoded, "decoded_to_end": True}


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
            body = Reader(data, reader.offset, end)
            section_version = int(tag[4:])
            try:
                if tag.startswith("MDLS"):
                    section.update(read_skeleton(body, section_version, end))
                elif tag.startswith("MDLA"):
                    skeleton = next((section for section in model["sections"] if section["tag"].startswith("MDLS")), None)
                    section.update(read_animations(body, section_version, end, skeleton, len(model["meshes"])))
                elif tag == "MDAT0001":
                    section.update(read_attachments(body, end))
                elif tag == "MDMP0001":
                    section.update(read_morphs(body, model["meshes"], end))
                elif tag == "MDLE0002":
                    matrices = body.blob()
                    if len(matrices) % 64 or body.offset != end:
                        raise MdlError("MDLE0002 must contain one blob of 64-byte matrices")
                    section["original_matrices"] = list(struct.iter_unpack("<16f", matrices))
                    section["decoded_to_end"] = True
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


def _cstring(value):
    encoded = value.encode("utf-8")
    if b"\0" in encoded:
        raise MdlError("strings cannot contain a NUL byte")
    return encoded + b"\0"


def _blob(value):
    return struct.pack("<I", len(value)) + value


def _skeleton_v4(skeleton):
    if skeleton.get("decoded_to_end") is False:
        raise UnsupportedMdlError("the skeleton contains metadata this writer does not support")
    bones = skeleton["bones"]
    if not bones:
        raise MdlError("a skinned puppet needs at least one bone")
    for index, bone in enumerate(bones):
        seen = {index}
        parent = bone["parent"]
        while parent != -1:
            if not 0 <= parent < len(bones) or parent in seen:
                raise MdlError("bone parents must form an acyclic hierarchy of valid indices")
            seen.add(parent)
            parent = bones[parent]["parent"]
    body = [struct.pack("<I", len(bones))]
    for bone in bones:
        body.append(_cstring(bone["name"]) + struct.pack("<Ii", bone["kind"], bone["parent"])
                    + _blob(struct.pack("<16f", *bone["matrix"]))
                    + _cstring(bone.get("simulation", "")))
    controllers = skeleton.get("controllers", [])
    body.append(struct.pack("<H", len(controllers)))
    for controller in controllers:
        body.append(_cstring(controller["name"])
                    + struct.pack("<iI16f", controller["parent"], controller["kind"], *controller["matrix"]))
    matrices = skeleton.get("extra_matrices")
    body.append(struct.pack("<B", matrices is not None))
    if matrices is not None:
        if len(matrices) != len(bones):
            raise MdlError("extra matrices must have one entry per bone")
        body.extend(struct.pack("<16f", *matrix) for matrix in matrices)
    body.append(struct.pack("<IHH", 0, 0, 0))
    default_bounds = {"half_size": (0.5, 0.5, 0.5), "matrix": (
        1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0.5, 0.5, 0.5, 1,
    )}
    arrays = [
        (skeleton.get("bone_bounds", [default_bounds] * len(bones)), "<19f"),
        (skeleton.get("priority_order", list(range(len(bones)))), "<I"),
        (skeleton.get("draw_priorities", [index * 100 for index in range(len(bones))]), "<i"),
    ]
    for entries, fmt in arrays:
        body.append(struct.pack("<B", entries is not None))
        if entries is None:
            continue
        if len(entries) != len(bones):
            raise MdlError("skeleton metadata arrays must have one entry per bone")
        for entry in entries:
            if fmt == "<19f":
                body.append(struct.pack(fmt, *entry["half_size"], *entry["matrix"]))
            else:
                body.append(struct.pack(fmt, entry))
    return b"".join(body)


def _sampled_track_bytes(track, stride, frame_count, include_flags=True):
    flags, data = (track.get("flags", 0), track["data"]) if isinstance(track, dict) else (0, track)
    if len(data) != (frame_count + 1) * stride:
        raise MdlError(f"a track must hold frames + 1 records of {stride} bytes")
    if any(not math.isfinite(value) for (value,) in struct.iter_unpack("<f", data)):
        raise MdlError("sampled tracks must contain finite floats")
    return (struct.pack("<I", flags) if include_flags else b"") + _blob(data)


def _animation_tail_v6(animation, bone_count, controller_count, blend_rule_count, mesh_count):
    body = []
    for key, count, stride in (("controller_tracks", controller_count, FRAME.size),
                               ("blend_tracks", blend_rule_count, 4)):
        tracks = animation.get(key, [])
        if len(tracks) != count:
            raise MdlError(f"{key} must match the skeleton count")
        body.extend(_sampled_track_bytes(track, stride, animation["frames"]) for track in tracks)
    textures = animation.get("texture_tracks", [])
    body.append(struct.pack("<I", len(textures)))
    body.extend(_sampled_track_bytes(track, 4, animation["frames"]) for track in textures)
    alphas = animation.get("bone_alphas")
    body.append(struct.pack("<B", alphas is not None))
    if alphas is not None:
        if len(alphas) != bone_count:
            raise MdlError("bone alpha tracks must match the skeleton bone count")
        body.extend(_sampled_track_bytes(track, 4, animation["frames"]) for track in alphas)
    morphs = animation.get("mesh_morphs")
    body.append(struct.pack("<B", morphs is not None))
    if morphs is not None:
        if len(morphs) != mesh_count:
            raise MdlError("morph weight sets must match the mesh count")
        for morph in morphs:
            body.append(struct.pack("<I", morph["flags"]))
            if morph["flags"] & 1:
                tracks = morph["tracks"]
                if not math.isfinite(morph["scale"]) or len(tracks) > 65535:
                    raise MdlError("morph sets need a finite scale and at most 65535 weight tracks")
                body.append(struct.pack("<fH", morph["scale"], len(tracks)))
                for track in tracks:
                    if not 0 <= track["index"] <= 65535:
                        raise MdlError("morph indices must fit in u16")
                    body.append(struct.pack("<H", track["index"]) +
                                _sampled_track_bytes(track, 4, animation["frames"], include_flags=False))
    parameters = animation.get("parameters", (0,) * 6)
    if len(parameters) != 6:
        raise MdlError("animation parameters must contain six u32 words")
    body.append(struct.pack("<6I", *parameters))
    priorities = animation.get("draw_priority_tracks")
    body.append(struct.pack("<B", priorities is not None))
    if priorities is not None:
        if len(priorities) != bone_count:
            raise MdlError("draw-priority tracks must match the skeleton bone count")
        body.extend(_sampled_track_bytes(track, 4, animation["frames"]) for track in priorities)
    if animation.get("unknown", 0) & 1:
        raise UnsupportedMdlError("the conditional animation reference record is not verified for writing")
    events = animation.get("events", [])
    body.append(struct.pack("<I", len(events)))
    for event in events:
        if not math.isfinite(event["time"]):
            raise MdlError("event times must be finite seconds")
        body.extend([struct.pack("<f", event["time"]), _cstring(event["payload"])])
    return b"".join(body)


def _animations_v6(animations, bone_count, controller_count=0, blend_rule_count=0, mesh_count=1):
    body = [struct.pack("<I", len(animations))]
    for animation in animations:
        tracks = animation["tracks"]
        if len(tracks) != bone_count:
            raise MdlError("every animation needs one track per bone")
        if not math.isfinite(animation["fps"]) or animation["fps"] <= 0 or animation["frames"] < 0:
            raise MdlError("animations need a positive finite fps and non-negative frame count")
        body.append(struct.pack("<Q", animation["id"]) + _cstring(animation["name"])
                    + _cstring(animation["mode"])
                    + struct.pack("<fIII", animation["fps"], animation["frames"],
                                  animation.get("unknown", 0), bone_count))
        for track in tracks:
            body.append(_sampled_track_bytes(track, FRAME.size, animation["frames"]))
        body.append(_animation_tail_v6(animation, bone_count, controller_count, blend_rule_count, mesh_count))
    return b"".join(body)


def _attachments_v1(attachments, bone_count):
    if len(attachments) > 65535:
        raise MdlError("MDAT0001 can hold at most 65535 attachments")
    body = [struct.pack("<H", len(attachments))]
    for attachment in attachments:
        bone, name, matrix = attachment["bone"], attachment["name"], attachment["matrix"]
        if not 0 <= bone < min(bone_count, 65536):
            raise MdlError("attachment bone indices must refer to existing bones and fit in u16")
        if not name or len(matrix) != 16 or any(not math.isfinite(value) for value in matrix):
            raise MdlError("attachments need a nonempty name and a finite 4x4 matrix")
        body.extend([struct.pack("<H", bone), _cstring(name), struct.pack("<16f", *matrix)])
    return b"".join(body)


def quantize_morph(values, scale=1):
    """Quantize finite scalar values using the native float32 clamp/multiply/truncate steps."""
    values = list(values)
    if not math.isfinite(scale) or scale <= 0 or any(not math.isfinite(value) for value in values):
        raise MdlError("morph quantization needs finite values and a positive finite scale")
    def f32(value):
        return struct.unpack("<f", struct.pack("<f", value))[0]
    try:
        scale = f32(scale)
        values = [f32(value) for value in values]
    except OverflowError as error:
        raise MdlError("morph values and scale must fit in float32") from error
    if scale <= 0:
        raise MdlError("morph scale must remain positive in float32")
    return [int(f32(f32(max(-1, min(1, value / scale))) * 32767)) for value in values]


def _morphs_v1(morphs, flags, vertex_count, bone_count):
    shapes = morphs["shapes"]
    if not shapes or len(shapes) > 65535:
        raise MdlError("MDMP0001 needs between 1 and 65535 shapes")
    count = morphs["vertex_count"]
    if not 0 < count <= vertex_count or not math.isfinite(morphs["scale"]) or morphs["scale"] <= 0:
        raise MdlError("morphs need a valid sparse vertex count and a positive finite scale")
    body = [struct.pack("<HfI", len(shapes), morphs["scale"], count)]
    for shape in shapes:
        body.extend([struct.pack("<Q", shape["id"]), _cstring(shape["name"])])
        for key, components, flag in (("positions", 3, 0), ("normals", 3, 0x400),
                                       ("tangents", 3, 0x800), ("alphas", 1, 0x1000)):
            if flag and not flags & flag:
                if key in shape:
                    raise MdlError(f"morph {key} data requires its mesh flag")
                continue
            values = shape.get(key)
            if values is None or len(values) != count:
                raise MdlError(f"morph {key} must match the sparse vertex count")
            vectors = [(value,) for value in values] if components == 1 else values
            if any(len(vector) != components or any(not isinstance(value, int) or not -32768 <= value <= 32767
                                                    for value in vector) for vector in vectors):
                raise MdlError(f"morph {key} must hold signed 16-bit component values")
            body.append(_blob(b"".join(struct.pack(f"<{components}h", *vector) for vector in vectors)))
        modifier = shape.get("modifier")
        if flags & 0x2000:
            if modifier is None or not 0 <= modifier["bone"] < bone_count or any(
                not math.isfinite(modifier[key]) for key in ("start", "end")
            ):
                raise MdlError("morph modifiers need an existing bone and finite distances")
            body.append(struct.pack("<II2f", modifier["bone"], modifier["mode"], modifier["start"], modifier["end"]))
        elif modifier is not None:
            raise MdlError("morph modifiers require mesh flag 0x2000")
    return b"".join(body)


def serialize_puppet_v23(material, vertices, indices, skeleton, animations=(), mesh=None,
                         original_matrices=None, attachments=(), morphs=None):
    """Write one MDLV0023 skinned mesh, MDLS0004 and optional sampled MDLA0006 clips.

    Vertices are 80-byte skinned records or 84-byte records with a morph-row component. Skeleton
    fields are the decoded MDLS0004 fields; omitted metadata uses compiler defaults.
    Tracks contain little-endian local transforms, not source keyframes.
    Original pre-reference-pose local matrices can be emitted as MDLE0002. Blend rules,
    IK sets are outside this writer. Optional sampled animation
    tracks and event payloads are supported; source keyframe evaluation is separate.
    Attachments use compiled bone indices, names and 4x4 matrices stored as supplied.
    """
    mesh = mesh or {}
    vertex_format = mesh.get("vertex_format", 0x181000e if morphs is not None else 0x180000f)
    if vertex_format not in (0x180000f, 0x181000e):
        raise UnsupportedMdlError("the modern puppet writer supports the 80-byte and 84-byte skinned formats")
    stride = 84 if vertex_format == 0x181000e else 80
    if not vertices or len(vertices) % stride or len(indices) % 6:
        raise MdlError(f"vertices must be {stride}-byte records and indices whole u16 triangles")
    vertex_count = len(vertices) // stride
    if vertex_count > 65536 or any(index >= vertex_count for index in struct.unpack(f"<{len(indices) // 2}H", indices)):
        raise MdlError("indices must address at most 65536 vertices")
    if (morphs is not None) != (stride == 84):
        raise UnsupportedMdlError("sparse morph geometry requires the 84-byte vertex format and an MDMP set")
    shift = stride - 80
    for start in range(0, len(vertices), stride):
        bone_indices = struct.unpack_from("<4I", vertices, start + 40 + shift)
        weights = struct.unpack_from("<4f", vertices, start + 56 + shift)
        values = (*struct.unpack_from(f"<{10 + shift // 4}f", vertices, start), *weights,
                  *struct.unpack_from("<2f", vertices, start + 72 + shift))
        if any(not math.isfinite(value) for value in values):
            raise MdlError("vertex attributes must be finite")
        if any(weight < 0 for weight in weights) or abs(sum(weights) - 1) > 0.0001:
            raise MdlError("vertex weights must be non-negative and sum to one")
        if any(weight > 0 and index >= len(skeleton["bones"]) for index, weight in zip(bone_indices, weights)):
            raise MdlError("weighted vertex indices must refer to existing bones")
        if morphs is not None:
            row = struct.unpack_from("<f", vertices, start + 12)[0]
            if not row.is_integer() or not 0 <= row <= morphs["vertex_count"]:
                raise MdlError("vertex morph rows must be zero or a one-based index into the sparse data")
    flags = mesh.get("flags", 0x1000 if morphs is not None else 0)
    header = [b"MDLV0023\0", struct.pack("<3I", mesh.get("header_format", 0x1800009), 1, 1),
              _cstring(material), struct.pack("<I", flags)]
    if flags & 2:
        header.append(struct.pack("<I", mesh["flags_extra"]))
    header.extend([
        struct.pack("<6f", *mesh.get("bounds_min", (0, 0, 0)), *mesh.get("bounds_max", (0, 0, 0))),
        struct.pack("<I", vertex_format), _blob(vertices), _blob(indices),
    ])
    vertex_set = mesh.get("vertex_set")
    header.append(struct.pack("<B", vertex_set is not None))
    if vertex_set is not None:
        if vertex_set["count"] != 1:
            raise UnsupportedMdlError("the modern puppet writer supports one extra vertex set")
        if len(vertex_set["data"]) != vertex_count * 12 or any(
            not math.isfinite(value) for vector in struct.iter_unpack("<3f", vertex_set["data"])
            for value in vector
        ):
            raise MdlError("the extra vertex set must contain one finite xyz record per vertex")
        header.append(struct.pack("<I", vertex_set["count"]) + _blob(vertex_set["data"]))
    parts = mesh.get("parts", [(0, 0, 0, len(indices) // 2)])
    header.append(struct.pack("<B", parts is not None))
    if parts is not None:
        if any(part[2] + part[3] > len(indices) // 2 for part in parts):
            raise MdlError("mesh parts must fit inside the index buffer")
        header.append(_blob(b"".join(struct.pack("<4I", *part) for part in parts)))
    header.append(struct.pack("<I", 0))
    result = b"".join(header)
    sections = [(b"MDLS0004\0", _skeleton_v4(skeleton))]
    if attachments:
        sections.append((b"MDAT0001\0", _attachments_v1(attachments, len(skeleton["bones"]))))
    if animations:
        for animation in animations:
            for animated in animation.get("mesh_morphs") or []:
                if not animated["flags"] & 1:
                    continue
                if morphs is None or animated["scale"] != morphs["scale"] or any(
                    not 0 <= track["index"] < len(morphs["shapes"]) for track in animated["tracks"]
                ):
                    raise MdlError("morph weight tracks must refer to supplied shapes with the same scale")
        sections.append((b"MDLA0006\0", _animations_v6(animations, len(skeleton["bones"]),
                                                    len(skeleton.get("controllers", [])))))
    if morphs is not None:
        sections.append((b"MDMP0001\0", _morphs_v1(morphs, flags, vertex_count, len(skeleton["bones"]))))
    if original_matrices is not None:
        if len(original_matrices) != len(skeleton["bones"]) or any(
            len(matrix) != 16 or any(not math.isfinite(value) for value in matrix)
            for matrix in original_matrices
        ):
            raise MdlError("MDLE0002 needs one finite 4x4 matrix per bone")
        sections.append((b"MDLE0002\0", _blob(b"".join(
            struct.pack("<16f", *matrix) for matrix in original_matrices
        ))))
    for tag, body in sections:
        result += tag + struct.pack("<I", len(result) + len(tag) + 4 + len(body)) + body
    return result + b"\0"


def sample_puppet_v23(warp=False):
    """A modern static puppet built entirely from memory, without resourcecompiler or a template."""
    source = sample_puppet_source()
    if warp:
        source["puppet"]["vertices"][2]["position"] = "0 32 0"
    vertices = b"".join(
        struct.pack("<10f4I6f", *map(float, vertex["position"].split()), 0, 0, 1, 1, 0, 0, 1,
                    0, 0, 0, 0, 1, 0, 0, 0, *map(float, vertex["uvs"].split()))
        for vertex in source["puppet"]["vertices"]
    )
    indices = struct.pack("<6H", *(index for face in source["puppet"]["faces"] for index in face))
    skeleton = {"bones": [{"name": "Root", "kind": 1, "parent": -1, "matrix": (
        1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1,
    )}]}
    return serialize_puppet_v23("materials/picture.json", vertices, indices, skeleton)


def rebuild_puppet_v23(data, model):
    """Re-encode a supported modern puppet from decoded structure and raw vertex/track records."""
    if model["version"] != 23 or len(model["meshes"]) != 1 or model["skin_count"] != 1:
        raise UnsupportedMdlError("modern rebuild needs a version-23 single-mesh single-skin puppet")
    tags = [section["tag"] for section in model["sections"]]
    allowed_tags = [["MDLS0004"] + attachment + animation + geometry + original
                    for attachment in ([], ["MDAT0001"])
                    for animation in ([], ["MDLA0006"])
                    for geometry in ([], ["MDMP0001"])
                    for original in ([], ["MDLE0002"])]
    for section in model["sections"]:
        if section["tag"] in ("MDLE0002", "MDAT0001", "MDMP0001") and "error" in section:
            raise MdlError(section["error"])
    if tags not in allowed_tags or any(
        not section.get("decoded_to_end") for section in model["sections"]
    ):
        raise UnsupportedMdlError("modern rebuild needs fully decoded MDLS0004/MDAT0001/MDLA0006/MDMP0001/MDLE0002 sections only")
    mesh = {**model["meshes"][0], "header_format": model["vertex_format"]}
    if "vertex_set_count" in mesh:
        mesh["vertex_set"] = {"count": mesh["vertex_set_count"],
                              "data": data[mesh["vertex_set_offset"]:mesh["vertex_set_offset"] + mesh["vertex_set_bytes"]]}
    mesh.setdefault("parts", None)
    skeleton = next((section for section in model["sections"] if section["tag"] == "MDLS0004"), None)
    if skeleton is None:
        raise UnsupportedMdlError("modern rebuild needs a skeleton")
    parsed = next((section["animations"] for section in model["sections"] if section["tag"] == "MDLA0006"), [])
    if "MDLA0006" in tags and not parsed:
        raise UnsupportedMdlError("the modern writer does not emit an empty animation section")
    attachments = next((section["attachments"] for section in model["sections"] if section["tag"] == "MDAT0001"), [])
    if "MDAT0001" in tags and not attachments:
        raise UnsupportedMdlError("the modern writer does not emit an empty attachment section")
    morphs = next((section["meshes"][0] for section in model["sections"] if section["tag"] == "MDMP0001"), None)
    if morphs is not None and not morphs["shapes"]:
        raise UnsupportedMdlError("the modern writer does not emit an empty morph section")
    animations = [animation_samples(data, animation) for animation in parsed]
    return serialize_puppet_v23(
        mesh["materials"][0],
        data[mesh["vertex_offset"]:mesh["vertex_offset"] + mesh["vertex_count"] * mesh["stride"]],
        data[mesh["index_offset"]:mesh["index_offset"] + mesh["index_count"] * 2],
        skeleton, animations, mesh,
        original_matrices=next((section["original_matrices"] for section in model["sections"] if section["tag"] == "MDLE0002"), None),
        attachments=attachments,
        morphs=morphs,
    ) + bytes(model["padding"])


def animation_samples(data, animation):
    """Materialize decoded animation track slices for the direct writer."""
    result = dict(animation)
    for key, stride in (("tracks", FRAME.size), ("controller_tracks", FRAME.size), ("blend_tracks", 4),
                        ("texture_tracks", 4), ("bone_alphas", 4), ("draw_priority_tracks", 4)):
        tracks = animation.get(key)
        if tracks is not None:
            result[key] = [dict(track, data=data[track["offset"]:track["offset"] + track["frames"] * stride])
                           for track in tracks]
    if animation.get("mesh_morphs") is not None:
        result["mesh_morphs"] = [dict(morph, tracks=[
            dict(track, data=data[track["offset"]:track["offset"] + track["frames"] * 4])
            for track in morph.get("tracks", [])
        ]) for morph in animation["mesh_morphs"]]
    return result


def rebuild_animation_section(data, model, section):
    """Re-encode a decoded MDLA0006 body even when another model section is unsupported."""
    if section["tag"] != "MDLA0006":
        raise UnsupportedMdlError("only MDLA0006 section writing is supported")
    if "error" in section:
        raise MdlError(section["error"])
    if not section.get("decoded_to_end"):
        raise UnsupportedMdlError("animation section is not fully decoded")
    skeleton = next((section for section in model["sections"] if section["tag"].startswith("MDLS")), None)
    if skeleton is None:
        raise MdlError("animation section requires a skeleton")
    return _animations_v6([animation_samples(data, animation) for animation in section["animations"]],
                          len(skeleton["bones"]), len(skeleton.get("controllers", [])),
                          skeleton.get("blend_rule_count", 0), len(model["meshes"]))


def rebuild_puppet_v13(data, model):
    """Re-serialises a parsed MDLV0013 puppet from its decoded fields (used as a self-check)."""
    mesh = model["meshes"][0]
    vertices = data[mesh["vertex_offset"]:mesh["vertex_offset"] + mesh["vertex_count"] * mesh["stride"]]
    indices = data[mesh["index_offset"]:mesh["index_offset"] + mesh["index_count"] * 2]
    bones = next(section["bones"] for section in model["sections"] if section["tag"].startswith("MDLS"))
    parsed = next(section["animations"] for section in model["sections"] if section["tag"].startswith("MDLA"))
    animations = [dict(animation, tracks=[data[track["offset"]:track["offset"] + track["frames"] * FRAME.size]
                                          for track in animation["tracks"]]) for animation in parsed]
    return serialize_puppet_v13(mesh["materials"][0], vertices, indices, bones, animations) + bytes(model["padding"])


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
        elif section["tag"][:4] not in ("MDLS", "MDLA", "MDAT", "MDLE", "MDMP"):
            state = "not decoded"
        lines.append(f"  {section['tag']}: {size} bytes, {state}")
        if "original_matrices" in section:
            lines.append(f"    {len(section['original_matrices'])} original local bone matrices")
        if section["tag"] == "MDMP0001":
            for index, morphs in enumerate(section.get("meshes", [])):
                lines.append(f"    mesh {index}: {len(morphs['shapes'])} shapes, "
                             f"{morphs.get('vertex_count', 0)} sparse vertices, scale {morphs.get('scale', 0):g}")
        for bone_index, bone in enumerate(section.get("bones", [])):
            position = bone["matrix"][12:15]
            extra = " simulated" if bone["simulation"] else ""
            lines.append(f"    bone {bone_index}: parent {bone['parent']} kind {bone['kind']} "
                         f"at ({position[0]:.2f}, {position[1]:.2f}, {position[2]:.2f}) {bone['name']!r}{extra}")
        for animation in section.get("animations", []):
            lines.append(f"    animation {animation['id']}: {animation['name']!r} {animation['mode']} "
                         f"{animation['fps']:g} fps, {animation['frames']} frames, {len(animation['tracks'])} tracks")
            if "events" in animation:
                lines.append(f"      {len(animation.get('controller_tracks', []))} controller tracks, "
                             f"{len(animation.get('bone_alphas') or [])} alpha tracks, "
                             f"{len(animation.get('draw_priority_tracks') or [])} draw-priority tracks, "
                             f"{len(animation['events'])} events")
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
            same = rebuild_puppet_v13(data, model) == data
            states["MDLV0013 rebuilt " + ("byte-identical" if same else "DIFFERENT")] += 1
        for mesh in model["meshes"]:
            formats[f"{mesh['vertex_format']:#x}/{mesh['stride']}"] += 1
        for section in model["sections"]:
            sections[section["tag"]] += 1
            if section["tag"][:4] in ("MDLS", "MDLA", "MDAT", "MDLE", "MDMP"):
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


def verify(paths):
    verified, unsupported, failures = 0, collections.Counter(), []
    animation_sections, animation_clips, animation_unsupported = 0, 0, 0
    for filename in find_files(paths):
        try:
            with open(filename, "rb") as handle:
                data = handle.read()
            model = parse(data)
        except (OSError, MdlError) as error:
            failures.append(f"{filename}: {error}")
            continue
        animation_failed = False
        for section in model["sections"]:
            if section["tag"] != "MDLA0006":
                continue
            try:
                body = rebuild_animation_section(data, model, section)
                if body != data[section["offset"]:section["end"]]:
                    raise MdlError("animation section rebuild differs from input")
                animation_sections += 1
                animation_clips += len(section["animations"])
            except UnsupportedMdlError:
                animation_unsupported += 1
            except MdlError as error:
                failures.append(f"{filename} MDLA0006: {error}")
                animation_failed = True
        if animation_failed:
            continue
        try:
            if model["version"] == 13 and len(model["meshes"]) == 1 and model["skin_count"] == 1 and [
                section["tag"] for section in model["sections"]
            ] == ["MDLS0001", "MDLA0001"]:
                rebuilt = rebuild_puppet_v13(data, model)
            elif model["version"] == 23:
                rebuilt = rebuild_puppet_v23(data, model)
            else:
                raise UnsupportedMdlError(f"version {model['version']} has no supported puppet rebuild")
        except UnsupportedMdlError as error:
            unsupported[str(error)] += 1
            continue
        except MdlError as error:
            failures.append(f"{filename}: {error}")
            continue
        if rebuilt != data:
            failures.append(f"{filename}: rebuild differs from input")
        else:
            verified += 1
    print(f"byte-identical: {verified}; unsupported: {sum(unsupported.values())}; failed: {len(failures)}")
    print(f"MDLA0006 byte-identical: {animation_sections} sections, {animation_clips} clips; unsupported: {animation_unsupported}")
    for reason, count in unsupported.items():
        print(f"UNSUPPORTED {count}: {reason}")
    for failure in failures:
        print("FAILED", failure)
    return 1 if failures else 0 if verified else 2


def main(argv):
    if len(argv) >= 3 and argv[1] == "verify":
        return verify(argv[2:])
    if len(argv) >= 3 and argv[1] == "sample-v23":
        with open(argv[2], "wb") as handle:
            handle.write(sample_puppet_v23(warp="--warp" in argv[3:]))
        return 0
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

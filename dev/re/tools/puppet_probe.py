"""Compile PUED0002 fixtures and verify geometry, skinning, clips and attachments.

Run with python3 -I -B dev/re/tools/puppet_probe.py. Outputs stay in dev/re/out/.
Uses the real resourcecompiler64.exe through rc.sh, never the editor's project folder.
"""

import copy
import hashlib
import importlib.util
import json
import math
from pathlib import Path
import struct
import subprocess
import tempfile


HERE = Path(__file__).resolve().parent


def load(name):
    spec = importlib.util.spec_from_file_location(name, HERE / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def compile_source(document, name, project):
    (project / "models" / f"{name}.json").write_text(json.dumps(document, indent=2) + "\n")
    run = subprocess.run([
        "bash", str(HERE / "rc.sh"), "-mdl", "-i", f"models\\{name}.json",
        "-o", f"models\\{name}.mdl",
    ], cwd=project, capture_output=True, timeout=20)
    (project / f"{name}.log").write_bytes(run.stdout + run.stderr)
    return run


def probe_attachments(mdl, source, project):
    identity = (1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0)
    matrix = (*identity, 3, 4, 5, 1)
    second = (0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, -6, 7, 8, 1)
    results = {}
    for name in ("attachment", "attachment-hierarchy", "attachment-animation", "attachment-reference",
                 "attachment-unmatched", "attachment-empty-name"):
        document = copy.deepcopy(source)
        if name != "attachment-animation":
            document["animations"] = []
        parent = 999 if name == "attachment-unmatched" else 0
        if name == "attachment-hierarchy":
            document["puppet"]["bones"] = [
                {"id": 11, "name": "Root", "origin": "10 0 0", "angles": "0 0 0", "parent": -1},
                {"id": 22, "name": "Child", "origin": "20 0 0", "angles": "0 0 0", "parent": 0},
            ]
            for vertex in document["puppet"]["vertices"]:
                vertex["indices"] = "22 0 0 0"
            parent = 22
        if name == "attachment-reference":
            document["puppet"]["bones"][0]["origin"] = "10 0 0"
            document["puppet"]["referencepose"] = [{
                "id": 0, "transform": "1 0 0 0 0 1 0 0 0 0 1 0 20 0 0 1", "alpha": 1,
            }]
        document["puppet"]["attachments"] = [{
            "parent": parent, "name": "" if name == "attachment-empty-name" else "Socket",
            "transform": " ".join(map(str, matrix)),
        }]
        if name == "attachment":
            document["puppet"]["attachments"].append({
                "parent": 0, "name": "左手", "transform": " ".join(map(str, second)),
            })
        run = compile_source(document, name, project)
        assert run.returncode == 0, run.stdout
        data = (project / "models" / f"{name}.mdl").read_bytes()
        model = mdl.parse(data)
        rebuilt = mdl.rebuild_puppet_v23(data, model)
        assert rebuilt == data, f"modern writer differs from native compiler for {name}"
        (project / "models" / f"{name}-rebuilt.mdl").write_bytes(rebuilt)
        tags = [section["tag"] for section in model["sections"]]
        attachments = next((section["attachments"] for section in model["sections"]
                            if section["tag"] == "MDAT0001"), [])
        expected = [] if name in ("attachment-unmatched", "attachment-empty-name") else [{
            "bone": 1 if name == "attachment-hierarchy" else 0, "name": "Socket", "matrix": matrix,
        }]
        if name == "attachment":
            expected.append({"bone": 0, "name": "左手", "matrix": second})
        assert attachments == expected
        expected_tags = ["MDLS0004"]
        if expected:
            expected_tags.append("MDAT0001")
        if name == "attachment-animation":
            expected_tags.append("MDLA0006")
        if name == "attachment-reference":
            expected_tags.append("MDLE0002")
        assert tags == expected_tags
        result = {"exit": run.returncode, "version": model["version"], "sections": tags,
                  "sha256": hashlib.sha256(data).hexdigest(), "modern_writer_equal": True,
                  "attachments": attachments}
        if name == "attachment":
            base = mdl.sample_puppet_v23()
            base_model = mdl.parse(base)
            mesh = base_model["meshes"][0]
            independent = mdl.serialize_puppet_v23(
                "materials/picture.json", base[mesh["vertex_offset"]:mesh["vertex_offset"] + 320],
                struct.pack("<6H", 0, 1, 2, 0, 2, 3), base_model["sections"][0], attachments=expected,
            )
            assert independent == data, "from-memory attachment sample differs from native compiler"
            (project / "models/attachment-independent.mdl").write_bytes(independent)
            result["independent_writer_equal"] = True
        results[name] = result
    return results


def probe_animation_metadata(mdl, source, project):
    results = {}
    for name in ("animation-events", "animation-alpha", "animation-priority", "animation-disabled",
                 "animation-combined", "animation-initial-pose", "animation-rotation-crossing"):
        document = copy.deepcopy(source)
        animation = document["animations"][0]
        bone = animation["bones"][0]
        combined = name == "animation-combined"
        if name == "animation-events" or combined:
            animation["events"] = [{"name": "start", "frame": 0, "custom": "hello"},
                                   {"name": "end", "frame": 2, "value": 7},
                                   {"name": "missing frame"}, {"frame": 1}]
        if name == "animation-alpha" or combined:
            bone["alpha"] = [{"frame": 0, "value": 1}, {"frame": 2, "value": 0.25, "step": combined}]
        if name == "animation-priority" or combined:
            bone["priorityoffset"] = [{"frame": 0, "value": 0}, {"frame": 2, "value": 5, "step": combined}]
        if name == "animation-disabled":
            bone["enabled"] = False
        if combined:
            bone["origin"]["c0"][1]["step"] = True
        if name == "animation-initial-pose":
            document["puppet"]["bones"][0]["origin"] = "10 0 0"
            bone["origin"]["c0"] = [{"frame": 0, "value": 5}, {"frame": 2, "value": 15}]
        if name == "animation-rotation-crossing":
            bone["angles"] = {"c2": [{"frame": 0, "value": math.radians(170)},
                                     {"frame": 2, "value": math.radians(-170)}]}
        run = compile_source(document, name, project)
        assert run.returncode == 0, run.stdout
        data = (project / "models" / f"{name}.mdl").read_bytes()
        model = mdl.parse(data)
        section = next(section for section in model["sections"] if section["tag"] == "MDLA0006")
        assert section["decoded_to_end"]
        parsed = section["animations"][0]
        rebuilt = mdl.rebuild_puppet_v23(data, model)
        assert rebuilt == data, f"modern writer differs from native compiler for {name}"
        (project / "models" / f"{name}-rebuilt.mdl").write_bytes(rebuilt)
        expected_flags = (4 if name == "animation-alpha" or combined else 0) | (8 if name == "animation-priority" or combined else 0)
        assert model["meshes"][0]["flags"] == expected_flags
        assert parsed["tracks"][0]["flags"] == (1 if name == "animation-disabled" else 0)
        result = {"exit": run.returncode, "version": model["version"],
                  "sha256": hashlib.sha256(data).hexdigest(), "modern_writer_equal": True,
                  "mesh_flags": expected_flags, "track_flags": parsed["tracks"][0]["flags"],
                  "events": parsed["events"]}
        for key, end in (("bone_alphas", 0.25), ("draw_priority_tracks", 5)):
            tracks = parsed.get(key)
            if tracks is None:
                continue
            assert len(tracks) == 1 and tracks[0]["frames"] == 3
            values = struct.unpack_from("<3f", data, tracks[0]["offset"])
            start = 1 if key == "bone_alphas" else 0
            assert values[0] == start and values[-1] == end
            assert abs(values[1] - (start if combined else (start + end) / 2)) < 0.01
            result[key] = values
        if parsed["events"]:
            assert len(parsed["events"]) == 2
            assert [json.loads(event["payload"]) for event in parsed["events"]] == animation["events"][:2]
            assert abs(parsed["events"][1]["time"] - 2 / 30) < 0.000001
        if combined:
            base = mdl.sample_puppet_v23()
            base_model = mdl.parse(base)
            mesh = base_model["meshes"][0]
            independent_animation = {
                "id": 101, "name": "Move", "mode": "single", "fps": 30, "frames": 2,
                "tracks": [b"".join(struct.pack("<9f", x, 0, 0, 0, -0.0, 0, 1, 1, 1) for x in (0, 0, 20))],
                "bone_alphas": [struct.pack("<3f", 1, 1, 0.25)],
                "draw_priority_tracks": [struct.pack("<3f", 0, 0, 5)],
                "events": [{"time": event["frame"] / 30,
                            "payload": json.dumps(event, sort_keys=True, separators=(",", ":"))}
                           for event in animation["events"][:2]],
            }
            independent = mdl.serialize_puppet_v23(
                "materials/picture.json", base[mesh["vertex_offset"]:mesh["vertex_offset"] + 320],
                struct.pack("<6H", 0, 1, 2, 0, 2, 3), base_model["sections"][0],
                [independent_animation], mesh={"flags": 12},
            )
            (project / "models/animation-combined-independent.mdl").write_bytes(independent)
            assert independent == data, "from-memory animation metadata differs from native compiler"
            result["independent_writer_equal"] = True
        if name in ("animation-initial-pose", "animation-rotation-crossing"):
            track = parsed["tracks"][0]
            frames = [struct.unpack_from("<9f", data, track["offset"] + i * 36)
                      for i in range(track["frames"])]
            if name == "animation-initial-pose":
                bind_x = model["sections"][0]["bones"][0]["matrix"][12]
                assert bind_x == 10 and frames[0][0] == 15 and frames[-1][0] == 25
                result.update(bind_x=bind_x, sampled_x=[frame[0] for frame in frames])
            else:
                angles = [frame[5] for frame in frames]
                assert abs(angles[0] - math.radians(170)) < 0.00001
                assert abs(angles[1]) < 0.01 and abs(angles[-1] - math.radians(-170)) < 0.00001
                result["sampled_rotation_z_radians"] = angles
        results[name] = result
    return results


def probe_morphs(mdl, source, project):
    results = {}
    for name in ("morph-position", "morph-alpha", "morph-negative", "morph-unused", "morph-animated",
                 "morph-multiple", "morph-modifier"):
        document = copy.deepcopy(source)
        document["animations"] = []
        offset = (-3, 4, 0) if name == "morph-negative" else (0, 0, 0) if name == "morph-alpha" else (12, 0, 0)
        alpha = 0.25 if name == "morph-alpha" else 1
        shape = {"id": 201, "name": "Bend", "scriptaccess": name not in ("morph-unused", "morph-animated"),
                 "vertices": [{"id": 2, "offset": " ".join(map(str, offset)), "alpha": alpha}]}
        document["puppet"]["blendshapes"] = [shape]
        if name == "morph-multiple":
            document["puppet"]["blendshapes"].append({
                "id": 202, "name": "Lift", "scriptaccess": True,
                "vertices": [{"id": 0, "offset": "-3 4 0", "alpha": 1}],
            })
        if name == "morph-modifier":
            shape["settings"] = {"modifierbone": "0", "modifiermode": "max",
                                 "modifierstartdistance": 1, "modifierenddistance": 10}
        if name == "morph-animated":
            document["puppet"]["expressions"] = [{
                "id": 301, "blendshapematrix": [{"x": 1, "y": 0, "blendshapes": {"201": 1}}],
            }]
            document["animations"] = copy.deepcopy(source["animations"])
            document["animations"][0]["bones"] = []
            document["animations"][0]["expressionchannels"] = [{
                "id": 301, "animation": [{"frame": 0, "value": 0}, {"frame": 2, "value": 1, "step": True}],
            }]
        run = compile_source(document, name, project)
        assert run.returncode == 0, run.stdout
        data = (project / "models" / f"{name}.mdl").read_bytes()
        model = mdl.parse(data)
        mesh = model["meshes"][0]
        rebuilt = mdl.rebuild_puppet_v23(data, model)
        assert rebuilt == data, f"modern writer differs from native compiler for {name}"
        (project / "models" / f"{name}-rebuilt.mdl").write_bytes(rebuilt)
        result = {"exit": run.returncode, "version": model["version"], "mesh_flags": mesh["flags"],
                  "vertex_format": mesh["vertex_format"], "sha256": hashlib.sha256(data).hexdigest(),
                  "modern_writer_equal": True, "sections": [section["tag"] for section in model["sections"]]}
        results[name] = result
        if name == "morph-unused":
            assert result["sections"] == ["MDLS0004"] and data == mdl.sample_puppet_v23()
            continue
        section = next(section for section in model["sections"] if section["tag"] == "MDMP0001")
        assert section["decoded_to_end"]
        morphs = section["meshes"][0]
        count = 2 if name == "morph-multiple" else 1
        scale = 5 if name == "morph-negative" else 1 if name == "morph-alpha" else 12
        assert morphs["vertex_count"] == count and morphs["scale"] == scale
        assert mesh["stride"] == 84 and mesh["flags"] == (0x3000 if name == "morph-modifier" else 0x1000)
        rows = [struct.unpack_from("<f", data, mesh["vertex_offset"] + index * 84 + 12)[0] for index in range(4)]
        assert rows == ([1, 0, 2, 0] if count == 2 else [0, 0, 1, 0])
        if count == 1:
            assert morphs["shapes"][0]["positions"] == [tuple(mdl.quantize_morph(offset, scale))]
            assert morphs["shapes"][0]["alphas"] == mdl.quantize_morph([alpha])
        if name == "morph-modifier":
            modifier = morphs["shapes"][0]["modifier"]
            assert modifier["bone"] == 0 and modifier["start"] == 1 and modifier["end"] == 10
        result.update(morphs=morphs, vertex_rows=rows)
        if name in ("morph-position", "morph-alpha", "morph-negative", "morph-animated"):
            base = mdl.sample_puppet_v23()
            base_model = mdl.parse(base)
            base_mesh = base_model["meshes"][0]
            vertices = b"".join(base[base_mesh["vertex_offset"] + index * 80:base_mesh["vertex_offset"] + index * 80 + 12]
                                + struct.pack("<f", 1 if index == 2 else 0)
                                + base[base_mesh["vertex_offset"] + index * 80 + 12:base_mesh["vertex_offset"] + (index + 1) * 80]
                                for index in range(4))
            independent_morphs = {"scale": scale, "vertex_count": 1, "shapes": [{
                "id": 201, "name": "Bend", "positions": [tuple(mdl.quantize_morph(offset, scale))],
                "alphas": mdl.quantize_morph([alpha]),
            }]}
            animations = []
            if name == "morph-animated":
                animations = [{
                    "id": 101, "name": "Move", "mode": "single", "fps": 30, "frames": 2,
                    "tracks": [b"".join(struct.pack("<9f", 0, 0, 0, 0, -0.0, 0, 1, 1, 1) for _ in range(3))],
                    "mesh_morphs": [{"flags": 1, "scale": 12,
                                     "tracks": [{"index": 0, "data": struct.pack("<3f", 0, 0, 1)}]}],
                }]
            independent = mdl.serialize_puppet_v23(
                "materials/picture.json", vertices, struct.pack("<6H", 0, 1, 2, 0, 2, 3),
                base_model["sections"][0], animations, morphs=independent_morphs,
            )
            (project / "models" / f"{name}-independent.mdl").write_bytes(independent)
            assert independent == data, f"from-memory morph model differs from native compiler for {name}"
            result["independent_writer_equal"] = True
    return results


def main():
    mdl, tex = load("mdl"), load("tex")
    output_root = HERE.parent / "out"
    output_root.mkdir(exist_ok=True)
    project = Path(tempfile.mkdtemp(prefix="puppet-source-", dir=output_root))
    (project / "models").mkdir()
    (project / "materials").mkdir()
    rgba = bytes([220, 70, 40, 255]) * 64 * 64
    (project / "materials/picture.tex").write_bytes(tex.serialize(tex.from_rgba(rgba, 64, 64)))
    source = mdl.sample_puppet_source()
    results = {}
    for name in ("rest", "linear", "step", "rest-origin", "rotation", "warp", "warp-rest",
                 "hierarchy", "draw-order", "negative-offset", "reference-pose",
                 "reference-animation", "reference-hierarchy", "reference-unmatched", "wrong-version"):
        document = copy.deepcopy(source)
        if name in ("rest", "warp-rest"):
            document["animations"] = []
        elif name == "step":
            document["animations"][0]["bones"][0]["origin"]["c0"][1]["step"] = True
        elif name == "rest-origin":
            document["puppet"]["bones"][0]["origin"] = "10 0 0"
        elif name == "rotation":
            document["animations"][0]["bones"][0]["angles"] = {
                "c2": [{"frame": 0, "value": 0}, {"frame": 2, "value": math.pi / 2}],
            }
        elif name in ("hierarchy", "draw-order", "reference-hierarchy"):
            document["puppet"]["bones"] = [
                {"id": 11, "name": "Root", "origin": "10 0 0", "angles": "0 0 0", "parent": -1},
                {"id": 22, "name": "Child", "origin": "20 0 0", "angles": "0 0 0", "parent": 0},
            ]
            for vertex in document["puppet"]["vertices"]:
                vertex["indices"] = "22 0 0 0"
            document["animations"][0]["bones"][0]["id"] = 22
            if name == "draw-order":
                document["puppet"]["bones"][0].update(priority=7, priorityoffset=3)
                document["puppet"]["bones"][1].update(priority=2, priorityoffset=4)
        elif name == "negative-offset":
            document["puppet"]["bones"][0]["priorityoffset"] = -4
        elif name == "wrong-version":
            document["version"] = "PUED0001"
        if name.startswith("reference-"):
            if name != "reference-animation":
                document["animations"] = []
            document["puppet"]["bones"][0]["origin"] = "10 0 0"
            document["puppet"]["referencepose"] = [{
                "id": 22 if name == "reference-hierarchy" else 999 if name == "reference-unmatched" else 0,
                "transform": "1 0 0 0 0 1 0 0 0 0 1 0 20 0 0 1", "alpha": 1,
            }]
        if name in ("warp", "warp-rest"):
            document["puppet"]["vertices"][2]["position"] = "0 32 0"
        run = compile_source(document, name, project)
        result = {"exit": run.returncode}
        results[name] = result
        if name == "wrong-version":
            assert run.returncode == 24, run.stdout
            continue
        assert run.returncode == 0, run.stdout
        data = (project / "models" / f"{name}.mdl").read_bytes()
        model = mdl.parse(data)
        mesh = model["meshes"][0]
        assert model["version"] == 23
        assert mesh["vertex_count"] == 4 and mesh["index_count"] == 6
        assert mesh["materials"] == ["materials/picture.json"]
        attributes = {key: offset for key, offset, _ in mesh["layout"]}
        for index, (x, y) in enumerate([(-32, -32), (32, -32), (32, 32), (-32, 32)]):
            if name in ("warp", "warp-rest") and index == 2:
                x = 0
            if name.startswith("reference-") and name != "reference-unmatched":
                x += 20
            start = mesh["vertex_offset"] + index * mesh["stride"]
            assert struct.unpack_from("<3f", data, start) == (x, y, 0)
            bone_index = 1 if name in ("hierarchy", "draw-order", "reference-hierarchy") else 0
            assert struct.unpack_from("<4I", data, start + attributes["blend_indices"]) == (bone_index, 0, 0, 0)
            assert struct.unpack_from("<4f", data, start + attributes["blend_weights"]) == (1, 0, 0, 0)
        result.update(version=model["version"], vertex_format=mesh["vertex_format"],
                      vertex_count=mesh["vertex_count"], triangles=mesh["index_count"] // 3,
                      sections=[section["tag"] for section in model["sections"]],
                      sha256=hashlib.sha256(data).hexdigest())
        rebuilt = mdl.rebuild_puppet_v23(data, model)
        assert rebuilt == data, f"modern writer differs from the native compiler for {name}"
        (project / "models" / f"{name}-rebuilt.mdl").write_bytes(rebuilt)
        result["modern_writer_equal"] = True
        skeleton = model["sections"][0]
        result.update(priority_order=skeleton["priority_order"], draw_priorities=skeleton["draw_priorities"])
        if name == "negative-offset":
            assert skeleton["draw_priorities"] == [-4]
        if name.startswith("reference-"):
            if name == "reference-unmatched":
                assert result["sections"] == ["MDLS0004"]
                assert skeleton["bones"][0]["matrix"][12] == 10
                continue
            original = model["sections"][-1]
            assert original["tag"] == "MDLE0002" and original["decoded_to_end"]
            original_x = [matrix[12] for matrix in original["original_matrices"]]
            posed_x = [bone["matrix"][12] for bone in skeleton["bones"]]
            original_vertices = b"".join(struct.pack("<3f", x, y, 0)
                                         for x, y in [(-32, -32), (32, -32), (32, 32), (-32, 32)])
            assert mesh["vertex_set_count"] == 1
            assert data[mesh["vertex_set_offset"]:mesh["vertex_set_offset"] + mesh["vertex_set_bytes"]] == original_vertices
            assert original_x == ([10, 10] if name == "reference-hierarchy" else [10])
            assert posed_x == ([10, 30] if name == "reference-hierarchy" else [30])
            result.update(original_local_x=original_x, posed_local_x=posed_x, vertex_shift_x=20,
                          original_vertex_set_equal=True)
            if name == "reference-pose":
                base = mdl.sample_puppet_v23()
                base_mesh = mdl.parse(base)["meshes"][0]
                vertices = bytearray(base[base_mesh["vertex_offset"]:base_mesh["vertex_offset"] + 4 * 80])
                for index in range(4):
                    struct.pack_into("<f", vertices, index * 80, (-32, 32, 32, -32)[index] + 20)
                identity = (1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0)
                independent = mdl.serialize_puppet_v23(
                    "materials/picture.json", vertices, struct.pack("<6H", 0, 1, 2, 0, 2, 3),
                    {"bones": [{"name": "Root", "kind": 1, "parent": -1,
                                "matrix": (*identity, 30, 0, 0, 1)}]},
                    mesh={"vertex_set": {"count": 1, "data": original_vertices}},
                    original_matrices=[(*identity, 10, 0, 0, 1)],
                )
                assert independent == data, "from-memory reference-pose sample differs from native compiler"
                result["independent_writer_equal"] = True
                (project / "models/reference-pose-independent.mdl").write_bytes(independent)
            if name != "reference-animation":
                assert result["sections"] == ["MDLS0004", "MDLE0002"]
                continue
        if name in ("rest", "warp-rest"):
            assert result["sections"] == ["MDLS0004"]
            independent = mdl.sample_puppet_v23(warp=name == "warp-rest")
            assert independent == data, f"from-memory sample differs from the native compiler for {name}"
            (project / "models" / f"{name}-independent.mdl").write_bytes(independent)
            result["independent_writer_equal"] = True
            continue
        skeleton, animations = model["sections"][:2]
        assert skeleton["tag"] == "MDLS0004" and skeleton["bones"][0]["parent"] == -1
        animation = animations["animations"][0]
        assert animation["id"] == 101 and animation["frames"] == 2 and animation["fps"] == 30
        target_bone = 1 if name in ("hierarchy", "draw-order") else 0
        track = animation["tracks"][target_bone]
        frames = [struct.unpack_from("<9f", data, track["offset"] + index * 36)
                  for index in range(track["frames"])]
        translation = [frame[0] for frame in frames]
        rest = 10 if name in ("rest-origin", "hierarchy", "draw-order", "reference-animation") else 0
        assert translation[0] == rest and translation[-1] == rest + 20
        assert abs(translation[1] - (rest + (0 if name == "step" else 10))) < 0.05
        if name == "rotation":
            assert abs(frames[-1][5] - math.pi / 2) < 0.00001
        if name in ("hierarchy", "draw-order"):
            assert len(skeleton["bones"]) == 2
            assert skeleton["bones"][1]["parent"] == 0
            assert skeleton["bones"][1]["matrix"][12] == 10
            assert skeleton["priority_order"] == ([1, 0] if name == "draw-order" else [0, 1])
        result.update(translation_x=translation, rotation_z=[frame[5] for frame in frames])
        if name == "warp":
            vertices = b"".join(
                b"".join(data[mesh["vertex_offset"] + index * mesh["stride"] + offset:
                               mesh["vertex_offset"] + index * mesh["stride"] + offset + size]
                         for key, offset, size in mesh["layout"]
                         if key in ("position", "blend_indices", "blend_weights", "texcoord0"))
                for index in range(mesh["vertex_count"])
            )
            tracks = [data[entry["offset"]:entry["offset"] + entry["frames"] * 36]
                      for entry in animation["tracks"]]
            legacy = mdl.serialize_puppet_v13(
                "materials/picture.json", vertices,
                data[mesh["index_offset"]:mesh["index_offset"] + mesh["index_count"] * 2],
                skeleton["bones"], [{**animation, "tracks": tracks}],
            )
            assert mdl.parse(legacy)["version"] == 13
            (project / "models/warp-v13.mdl").write_bytes(legacy)
    results.update(probe_attachments(mdl, source, project))
    results.update(probe_animation_metadata(mdl, source, project))
    results.update(probe_morphs(mdl, source, project))
    (project / "results.json").write_text(json.dumps(results, indent=2) + "\n")
    print(json.dumps(results, indent=2))
    print(f"Evidence: {project}")


if __name__ == "__main__":
    main()

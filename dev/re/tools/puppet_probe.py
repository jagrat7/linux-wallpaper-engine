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
    (project / "results.json").write_text(json.dumps(results, indent=2) + "\n")
    print(json.dumps(results, indent=2))
    print(f"Evidence: {project}")


if __name__ == "__main__":
    main()

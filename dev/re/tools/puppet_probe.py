"""Compile a generated PUED0002 puppet and verify geometry, skinning and keyframes.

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
                 "hierarchy", "draw-order", "negative-offset", "wrong-version"):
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
        elif name in ("hierarchy", "draw-order"):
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
        if name in ("warp", "warp-rest"):
            document["puppet"]["vertices"][2]["position"] = "0 32 0"
        source_file = project / "models" / f"{name}.json"
        source_file.write_text(json.dumps(document, indent=2) + "\n")
        run = subprocess.run([
            "bash", str(HERE / "rc.sh"), "-mdl", "-i", f"models\\{name}.json",
            "-o", f"models\\{name}.mdl",
        ], cwd=project, capture_output=True, timeout=20)
        (project / f"{name}.log").write_bytes(run.stdout + run.stderr)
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
            start = mesh["vertex_offset"] + index * mesh["stride"]
            assert struct.unpack_from("<3f", data, start) == (x, y, 0)
            bone_index = 1 if name in ("hierarchy", "draw-order") else 0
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
        if name in ("rest", "warp-rest"):
            assert result["sections"] == ["MDLS0004"]
            independent = mdl.sample_puppet_v23(warp=name == "warp-rest")
            assert independent == data, f"from-memory sample differs from the native compiler for {name}"
            (project / "models" / f"{name}-independent.mdl").write_bytes(independent)
            result["independent_writer_equal"] = True
            continue
        skeleton, animations = model["sections"]
        assert skeleton["tag"] == "MDLS0004" and skeleton["bones"][0]["parent"] == -1
        animation = animations["animations"][0]
        assert animation["id"] == 101 and animation["frames"] == 2 and animation["fps"] == 30
        target_bone = 1 if name in ("hierarchy", "draw-order") else 0
        track = animation["tracks"][target_bone]
        frames = [struct.unpack_from("<9f", data, track["offset"] + index * 36)
                  for index in range(track["frames"])]
        translation = [frame[0] for frame in frames]
        rest = 10 if name in ("rest-origin", "hierarchy", "draw-order") else 0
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
    (project / "results.json").write_text(json.dumps(results, indent=2) + "\n")
    print(json.dumps(results, indent=2))
    print(f"Evidence: {project}")


if __name__ == "__main__":
    main()

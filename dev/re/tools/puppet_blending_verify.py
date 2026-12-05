"""Check the real C++ parser/evaluator with independent binary and native-compiler fixtures.

Run renderer-fork.sh probe first, then python3 -I -B puppet_blending_verify.py <native-fixture-dir> [unpacked-corpus-dir].
"""
import json
import math
from pathlib import Path
import shutil
import struct
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import mdl
import puppet_probe


def verify(fixtures, corpus=None):
    out = Path(tempfile.mkdtemp(prefix="puppet-blending-", dir=HERE.parent / "out"))
    (out / "models").mkdir()
    shutil.copytree(fixtures / "materials", out / "materials")
    source = mdl.sample_puppet_source()
    source["animations"][0]["bones"][0]["angles"] = {"c2": [
        {"frame": 0, "value": math.radians(170)}, {"frame": 2, "value": math.radians(-170)},
    ]}
    run = puppet_probe.compile_source(source, "rotation-crossing", out.resolve())
    assert run.returncode == 0
    data = (out / "models/rotation-crossing.mdl").read_bytes()
    native = mdl.parse(data)
    track = next(s for s in native["sections"] if s["tag"].startswith("MDLA"))["animations"][0]["tracks"][0]
    native_frames = [struct.unpack_from("<9f", data, track["offset"] + i * 36) for i in range(track["frames"])]
    native_rotations = [frame[5] for frame in native_frames]
    assert native_rotations[0] > 2.9 and abs(native_rotations[1]) < 0.01 and native_rotations[-1] < -2.9
    base = mdl.sample_puppet_v23()
    mesh = mdl.parse(base)["meshes"][0]
    vertices = base[mesh["vertex_offset"]:mesh["vertex_offset"] + mesh["vertex_count"] * mesh["stride"]]
    indices = base[mesh["index_offset"]:mesh["index_offset"] + mesh["index_count"] * 2]
    identity = (1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1)

    def keys(xs, scales=None, rotations=None):
        return b"".join(struct.pack("<9f", x, 0, 0, 0, 0, (rotations or [0] * len(xs))[i],
                                    *([1, 1, 1] if scales is None else [scales[i]] * 3))
                        for i, x in enumerate(xs))

    def model(name, tracks, bind=identity, disabled=(), original=None):
        animations = [{"id": i + 1, "name": f"Clip {i}", "mode": "single", "fps": 1,
                       "frames": len(track) // 36 - 1, "tracks": [{"flags": int(i in disabled), "data": track}]}
                      for i, track in enumerate(tracks)]
        path = out / "models" / f"{name}.mdl"
        path.write_bytes(mdl.serialize_puppet_v23("materials/picture.json", vertices, indices,
            {"bones": [{"name": "Root", "kind": 1, "parent": -1, "matrix": bind}]}, animations,
            original_matrices=[original] if original else None))
        return path

    posed = (*identity[:12], 30, 0, 0, 1)
    original = (*identity[:12], 10, 0, 0, 1)
    reference = model("reference", [keys([10, 20, 30])], posed, original=original)
    stale = model("stale", [keys([100, 100], [3, 3])])
    layers = model("layers", [keys([0, 10]), keys([0, 4])])
    stacking = model("stacking", [keys([5, 15]), keys([0, 10])])
    disabled = model("disabled", [keys([0, 10]), keys([0, 4])], disabled=(1,))
    shared_static = model("shared-static", [keys([100, 100], [3, 3])] * 2)
    scale = model("scale", [keys([0, 0], [1, 1.2])] * 2)
    rotation = model("rotation", [keys([0, 0], rotations=[0, 1])])
    c, s = math.cos(0.5), math.sin(0.5)
    bind = (2*c, 2*s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 3, 4, 0, 1)
    transformed_keys = b"".join(struct.pack("<9f", x, 4, 0, 0, 0, 0.5, 2, 1, 1) for x in (3, 13))
    transformed = model("transformed", [transformed_keys], bind)
    nonshared = model("nonshared", [keys([0, 0]), keys([5, 15])])
    specs, expected = [], {}

    def layer(clip, blend=1, additive=True, rate=1):
        return {"id": clip, "blend": blend, "additive": additive, "rate": rate}

    def case(name, file, time, active, tx=0, scale_x=1, angle=0, ty=0):
        specs.append({"name": name, "file": str(file), "time": time, "layers": active})
        expected[name] = (tx, scale_x, angle, ty)

    for blend in (0, 0.001, 0.5, 1):
        case(f"reference-start-{blend}", reference, 0, [layer(1, blend, False)], tx=-20*blend)
    case("reference-half", reference, 1, [layer(1, 0.5, False)], tx=-5)
    case("reference-full", reference, 1, [layer(1, 1, False)], tx=-10)
    case("stale", stale, 1, [layer(1, 1, False)], tx=100, scale_x=3)
    case("override", layers, 1, [layer(1), layer(2, 1, False)], tx=4)
    case("half-override", layers, 1, [layer(1), layer(2, 0.5, False)], tx=7)
    case("order", layers, 1, [layer(2, 1, False), layer(1)], tx=14)
    case("stack", stacking, 1, [layer(1), layer(2)], tx=25)
    case("half-stack", stacking, 1, [layer(1), layer(2, 0.5)], tx=20)
    case("disabled", disabled, 1, [layer(1), layer(2, 1, False)], tx=10)
    case("disabled-only", disabled, 1, [layer(2, 1, False)])
    case("shared-static", shared_static, 1, [layer(1), layer(2)], tx=100, scale_x=3)
    case("shared-static-half", shared_static, 1, [layer(1, 0.5), layer(2, 0.5)], tx=50, scale_x=2)
    case("fractional-reference", stacking, 1, [layer(1, 0.5), layer(2, 0.5)], tx=12.5)
    case("scale", scale, 1, [layer(1), layer(2)], scale_x=1.4)
    case("rotation", rotation, 0.5, [layer(1)], angle=0.5)
    case("clamp-low", layers, 1, [layer(1, -1)])
    case("clamp-high", layers, 1, [layer(1, 2)], tx=10)
    case("untouched", transformed, 1, [])
    case("transformed-zero-delta", transformed, 0, [layer(1, 0.5)])
    case("transformed-move", transformed, 1, [layer(1)], tx=10)
    native_path = out / "models/rotation-crossing.mdl"
    specs.append({"name": "native-rotation", "file": str(native_path), "time": 1 / 30,
                  "layers": [layer(101, 0.5)]})
    expected["native-rotation"] = (native_frames[1][0] * 0.5, 1, native_rotations[1] * 0.5, 0)
    case("continuity-override", reference, 0, [layer(1, 0.0001, False)], tx=-0.002)
    case("continuity-additive", reference, 0, [layer(1, 0.0001)], tx=-0.002)
    case("nonshared-ref", nonshared, 1, [layer(1), layer(2)], tx=10)
    case("nonshared-leading-zero", stacking, 1, [layer(1, 0, False), layer(2)], tx=10)
    case("nonshared-leading-nearzero", stacking, 1, [layer(1, 0.0001, False), layer(2)], tx=15.001)
    case("single-additive-half", stacking, 1, [layer(1, 0.5)], tx=7.5)
    specs.append({"name": "native-rotation-end", "file": str(native_path), "time": 2 / 30,
                  "layers": [layer(101, 0.5)]})
    expected["native-rotation-end"] = (native_frames[-1][0] * 0.5, 1, native_rotations[-1] * 0.5, 0)
    native_reference = fixtures / "models/reference-animation.mdl"
    for name, weight in (("zero", 0), ("half", 0.5), ("full", 1)):
        case(f"native-reference-{name}", native_reference, 0, [layer(101, weight, False)], tx=-20*weight, ty=20*weight)
    (out / "spec.json").write_text(json.dumps(specs, indent=2))
    run = subprocess.run([str(HERE.parent / "out/puppet-renderer-probe"), "--layers", str(out / "spec.json")],
                         capture_output=True, text=True, timeout=30)
    assert run.returncode == 0, run.stderr
    results = json.loads(run.stdout)
    assert len(results) == len(expected)
    for result in results:
        tx, sx, angle, ty = expected[result["name"]]
        actual = result["matrices"][0]
        c, s = math.cos(angle), math.sin(angle)
        matrix = [sx*c, sx*s, 0, 0, -sx*s, sx*c, 0, 0, 0, 0, sx, 0, tx, ty, 0, 1]
        assert max(abs(a-b) for a, b in zip(actual, matrix)) < 0.0001, result
        assert all(math.isfinite(v) for matrix in result["matrices"] for v in matrix), result
    summary = {"checks": len(results), "native_rotation_radians": native_rotations, "results": results}
    (out / "results.json").write_text(json.dumps(summary, indent=2) + "\n")
    if corpus:
        summary["corpus"] = compare_corpus(corpus, out)
        (out / "results.json").write_text(json.dumps(summary, indent=2) + "\n")
    print(json.dumps({"checks": len(results), "output": str(out),
                      "native_rotation_radians": native_rotations, "corpus": summary.get("corpus")}))


def compare_corpus(corpus, out):
    def scalar(value):
        return value.get("value") if isinstance(value, dict) else value

    cases = []
    for scene_file in sorted(corpus.glob("*/scene.json")):
        scene = json.loads(scene_file.read_text())
        for obj in scene.get("objects", []):
            layers = obj.get("animationlayers", [])
            if not layers or "image" not in obj:
                continue
            model_file = scene_file.parent / obj["image"]
            image = json.loads(model_file.read_text())
            puppet = scene_file.parent / image["puppet"]
            active = [{"id": scalar(layer["animation"]), "blend": scalar(layer.get("blend", 1)),
                       "rate": scalar(layer.get("rate", 1)), "additive": layer.get("additive", True)}
                      for layer in layers if scalar(layer.get("visible", False))]
            if not active:
                continue
            for time in (0, 0.5, 3):
                for unit in (False, True):
                    selected = [dict(layer, blend=1) for layer in active] if unit else active
                    name = f"{scene_file.parent.name}:{obj['id']}:{time}:{int(unit)}"
                    cases.append({"name": name, "file": str(puppet), "time": time, "layers": selected,
                                  "includePositions": False})
    spec = out / "corpus-spec.json"
    spec.write_text(json.dumps(cases, indent=2))
    outputs = []
    for name in ("puppet-renderer-probe-baseline", "puppet-renderer-probe"):
        run = subprocess.run([str(HERE.parent / "out" / name), "--layers", str(spec)],
                             capture_output=True, text=True, timeout=60)
        assert run.returncode == 0, run.stderr
        (out / f"{name}-corpus.json").write_text(run.stdout)
        outputs.append(json.loads(run.stdout))
    assert len(outputs[0]) == len(cases) == len(outputs[1])
    unit_error = 0
    changed = set()
    for old, new in zip(*outputs):
        assert old["name"] == new["name"]
        difference = max(abs(a-b) for left, right in zip(old["matrices"], new["matrices"])
                         for a, b in zip(left, right))
        if new["name"].endswith(":1"):
            unit_error = max(unit_error, difference)
        elif difference > 0.001:
            changed.add(":".join(new["name"].split(":")[:2]))
    assert unit_error < 0.001, unit_error
    assert changed == {"2534352251:423", "2534352251:5025", "2534352251:573", "3687241338:31"}, changed
    return {"cases": len(cases), "unit_blend_maximum_matrix_difference": unit_error,
            "authored_changed_objects": sorted(changed)}



if __name__ == "__main__":
    if len(sys.argv) not in (2, 3):
        raise SystemExit(__doc__)
    verify(Path(sys.argv[1]).resolve(), Path(sys.argv[2]) if len(sys.argv) == 3 else None)

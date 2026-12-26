"""Build four small loose-file scene projects for linux-wallpaperengine."""

import argparse
import json
from pathlib import Path
import shutil


ROOT = Path(__file__).resolve().parents[3]
ASSETS = Path.home() / ".local/share/Steam/steamapps/common/wallpaper_engine/assets"


def write(project, name, data):
    path = project / name
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")


def copy(project, source, name):
    path = project / name
    path.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(source, path)


def make_base(output, name, objects):
    project = output / name
    write(project, "project.json", {"title": name, "type": "scene", "file": "scene.json"})
    write(project, "scene.json", {
        "camera": {"center": "0 0 -1", "eye": "0 0 0", "up": "0 1 0"},
        "general": {
            "clearcolor": "0.03 0.06 0.1",
            "orthogonalprojection": {"width": 256, "height": 256},
        },
        "objects": objects,
    })
    return project


def make_image(output, name, objects, assets):
    project = make_base(output, name, objects)
    write(project, "models/background.json", {"material": "materials/background.json"})
    write(project, "materials/background.json", {
        "passes": [{"shader": "genericimage2", "textures": ["background"]}],
    })
    copy(
        project, assets / "effects/pulse/preview/materials/effectpreview.tex",
        "materials/background.tex",
    )
    return project


def make_effects(output, image, assets):
    effects = [
        {
            "file": "effects/waterripple/effect.json",
            "passes": [{"constantshadervalues": {"ripplestrength": 0.25}}],
        },
        {
            "file": "effects/pulse/effect.json",
            "passes": [{"constantshadervalues": {
                "speed": 5, "tintlow": "0.2 0.4 1", "tinthigh": "1 0.5 0.2",
            }}],
        },
    ]
    project = make_image(output, "effects", [{**image, "effects": effects}], assets)
    for effect in ("pulse", "waterripple"):
        source = assets / "effects" / effect
        copy(project, source / "effect.json", f"effects/{effect}/effect.json")
        for subtree in ("materials", "shaders"):
            for path in sorted((source / subtree).rglob("*")):
                if path.suffix in {".json", ".vert", ".frag", ".h"}:
                    copy(project, path, path.relative_to(source))
    copy(
        project,
        assets / "effects/waterripple/preview/materials/effects/waterripplenormal.tex",
        "materials/effects/waterripplenormal.tex",
    )


def make_particles(output, image, assets):
    particles = {
        "id": 2, "name": "Particles", "origin": "128 128 0",
        "particle": "particles/sparks.json",
    }
    project = make_image(output, "particles", [image, particles], assets)
    write(project, "particles/sparks.json", {
        "material": "materials/particle/halo_translucent.json",
        "maxcount": 100,
        "starttime": 1,
        "emitter": [{
            "name": "sphererandom", "rate": 35, "directions": "1 1 0",
            "distancemin": "0 0 0", "distancemax": "85 85 0",
        }],
        "initializer": [
            {"name": "lifetimerandom", "min": 1, "max": 2},
            {"name": "sizerandom", "min": 28, "max": 48},
            {"name": "velocityrandom", "min": "-20 -20 0", "max": "20 20 0"},
            {"name": "colorrandom", "min": "0 10 180", "max": "40 70 255"},
        ],
        "operator": [{"name": "movement"}, {"name": "alphafade", "fadeintime": 0.25}],
        "renderer": [{"name": "sprite"}],
    })


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--assets", type=Path, default=ASSETS)
    parser.add_argument("--output", type=Path, default=ROOT / "dev/re/out/samples")
    args = parser.parse_args()

    image = {"id": 1, "name": "Background", "origin": "128 128 0",
             "image": "models/background.json"}
    make_image(args.output, "image", [image], args.assets)
    make_effects(args.output, image, args.assets)
    make_particles(args.output, image, args.assets)
    make_base(args.output, "text", [{
        "id": 1, "name": "Caption", "origin": "128 128 0",
        "text": "Hello!", "pointsize": 28, "font": "fonts/RobotoMono-Regular.ttf",
    }])


if __name__ == "__main__":
    main()

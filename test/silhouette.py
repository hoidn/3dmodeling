"""Compare binary geometry masks from the ordinary doorway HTML in Blender."""
import base64
import hashlib
import json
from math import radians, tan
from pathlib import Path
import re
import tempfile

import bpy
from mathutils.bvhtree import BVHTree

ROOT = Path("runs/doorway")
FIXTURES = {"centered": (3.0, 3.0), "offset": (2.45, 3.65)}
VARIANTS = ("clean", "sealed", "missing")
EXPORTS = ("environment", "collision")
WIDTH, HEIGHT = 512, 320
FOV = 79
EYE = 1.60
DISTANCE = 2.60
LIMIT = 0.001
VIEWS = [(offset, side) for offset in (0, 1.10) for side in (-1, 1)]


def check_comparisons(rows):
    expected = {
        (fixture, variant, kind): variant == "clean" or (variant == "sealed" and kind == "environment")
        for fixture in FIXTURES for variant in VARIANTS for kind in EXPORTS
    }
    assert len(rows) == 12, f"Expected 12 export comparisons, got {len(rows)}"
    observed = {(row["fixture"], row["variant"], row["export"]): row["passed"] for row in rows}
    assert observed == expected, f"Unexpected silhouette verdicts: {observed}"


def world_triangles(path):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    assert bpy.ops.import_scene.gltf(filepath=str(path)) == {"FINISHED"}
    bpy.context.view_layer.update()
    vertices, triangles = [], []
    for obj in bpy.context.scene.objects:
        if obj.type == "MESH":
            base = len(vertices)
            vertices.extend(obj.matrix_world @ vertex.co for vertex in obj.data.vertices)
            obj.data.calc_loop_triangles()
            triangles.extend(tuple(base + i for i in face.vertices) for face in obj.data.loop_triangles)
    assert vertices and triangles, f"No imported triangles in {path}"
    return BVHTree.FromPolygons(vertices, triangles, all_triangles=True), len(triangles)


def masks(tree, door_x, wall_z):
    scale = tan(radians(FOV / 2)) / HEIGHT
    pixels = [((2 * i + 1 - WIDTH) * scale, (HEIGHT - 2 * j - 1) * scale)
              for j in range(HEIGHT) for i in range(WIDTH)]
    # GLB Y-up maps to Blender Z-up, and GLB +Z maps to Blender -Y.
    return [
        bytes(tree.ray_cast((door_x + offset, -wall_z - side * DISTANCE, EYE),
                            (dx * side, side, dy))[0] is not None for dx, dy in pixels)
        for offset, side in VIEWS
    ]


def compare_fixture(entries, assets, positions, path):
    captured = {}
    dense_hash = entries["clean"]["assets"]["dense"]
    rows = []
    for variant in VARIANTS:
        entry = entries[variant]
        assert entry["assets"]["dense"] == dense_hash, f"Dense reference changed for {entry['fixture']}"
        for kind in ("dense", *EXPORTS):
            digest = entry["assets"][kind]
            report = entry["report"]["exports"][kind]
            glb = base64.b64decode(assets[digest], validate=True)
            assert hashlib.sha256(glb).hexdigest() == digest == report["sha256"], (entry["fixture"], variant, kind)
            if digest not in captured:
                path.write_bytes(glb)
                tree, triangles = world_triangles(path)
                captured[digest] = masks(tree, *positions), triangles
            observed, triangles = captured[digest]
            assert triangles == report["triangles"], (entry["fixture"], variant, kind, triangles)
            if kind == "dense":
                assert all(0 < sum(mask) < WIDTH * HEIGHT for mask in observed), "Degenerate dense mask"
                continue
            reference, _ = captured[dense_hash]
            diff = [sum(a != b for a, b in zip(mask, dense)) for mask, dense in zip(observed, reference)]
            rows.append(dict(fixture=entry["fixture"], variant=variant, export=kind, sha256=digest,
                             referenceSha256=dense_hash, triangles=triangles, mismatchedPixels=diff,
                             passed=max(diff) <= WIDTH * HEIGHT * LIMIT))
    return rows


def main():
    assert bpy.app.version[:2] == (5, 2), "Use Blender 5.2"
    html = (ROOT / "index.html").read_bytes()
    data = json.loads(re.search(rb'<script id="doorway-data" type="application/json">([^<]+)</script>', html)[1])
    assert "receipt" not in data, "Use the ordinary viewer from npm run build"
    cases = {(case["fixture"], case["variant"]): case for case in data["cases"]}
    assert len(data["cases"]) == 6 and set(cases) == {(f, v) for f in FIXTURES for v in VARIANTS}
    comparisons = []
    with tempfile.TemporaryDirectory(prefix="doorway-glb-") as scratch:
        for fixture, positions in FIXTURES.items():
            entries = {variant: cases[fixture, variant] for variant in VARIANTS}
            comparisons.extend(compare_fixture(entries, data["assets"], positions, Path(scratch) / "mesh.glb"))
    check_comparisons(comparisons)
    output = Path(tempfile.mkdtemp(dir=ROOT, prefix="silhouette-")) / "results.json"
    results = dict(blender=bpy.app.version_string, inputSha256=hashlib.sha256(html).hexdigest(),
                   width=WIDTH, height=HEIGHT, verticalFovDegrees=FOV, eyeHeightMeters=EYE,
                   views=[dict(xOffsetMeters=x, zOffsetMeters=side * DISTANCE) for x, side in VIEWS],
                   fixtures={key: dict(doorX=x, wallCenterZ=z) for key, (x, z) in FIXTURES.items()},
                   maxMismatchFraction=LIMIT, comparisons=comparisons)
    output.write_text(json.dumps(results, indent=2) + "\n")
    for row in comparisons:
        print(row["fixture"], row["variant"], row["export"], row["mismatchedPixels"],
              "pass" if row["passed"] else "fail", flush=True)
    print("Silhouette comparisons in", output)


main()

"""Check the portable Twin mounts recording through Blender's glTF importer."""
import base64
import hashlib
import json
import re
import sys
from math import atan2, cos, degrees, radians, sin, sqrt
from pathlib import Path
from tempfile import TemporaryDirectory

import bpy
from mathutils import Matrix, Vector

ANGLES = tuple(i / 4 for i in range(121))
POSES = (0, 15, 30)
ANGLE_TOLERANCE = 0.0001
FIXED = ("Frame", "BearingL", "BearingR")
OUTBOARD = ("Hub", "Arm", "Grip")
DRIVEN = ("Axle", "Sash", "Glass", "Rail", *OUTBOARD)
PARENTS = {
    "Vent": None, "Shaft": "Vent",
    **dict.fromkeys(FIXED, "Vent"), **dict.fromkeys(DRIVEN, "Shaft"),
}
STUDS = [{"radius": 120, "angle": 13}, {"radius": 215, "angle": 23}]
AXIAL_START, AXIAL_END = 0.625, 0.775
MESH_TOLERANCE = 1e-6  # Metres, for imported float32 vertices and matrices.


def check_sweep(rows, fit, revised):
    assert len(fit["studs"]) == 2
    errors = []
    for index, stud in enumerate(fit["studs"]):
        base = {sample["angle"]: sample["gap"] for sample in stud["samples"]}
        samples = [row["gapsMm"][index] for row in rows]
        error = max(abs(gap - base[row["targetDegrees"]]) for row, gap in zip(rows, samples))
        assert error <= 0.10, f"Stud {index + 1} differs from Fit by {error:.6f} mm"
        if revised:
            assert min(samples) >= 3, f"Revised stud {index + 1} drops below 3 mm"
        else:
            assert min(samples) <= 0, f"Stock stud {index + 1} has no measured contact"
        errors.append(error)
    return errors


def checked_glb(encoded, expected):
    glb = base64.b64decode(encoded, validate=True)
    actual = hashlib.sha256(glb).hexdigest()
    if actual != expected:
        raise ValueError(f"GLB SHA-256 mismatch: expected {expected}, measured {actual}")
    return glb


def reject_stock_as_release(stock_encoded, release_sha):
    try:
        checked_glb(stock_encoded, release_sha)
    except ValueError as error:
        assert str(error).startswith("GLB SHA-256 mismatch")
        return str(error)
    raise AssertionError("Stock bytes were accepted as the release")


def fresh_import(path):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1
    assert bpy.ops.import_scene.gltf(filepath=str(path)) == {"FINISHED"}
    objects = {obj.name: obj for obj in scene.objects}
    parents = {name: obj.parent and obj.parent.name for name, obj in objects.items()}
    assert parents == PARENTS, f"Changed imported hierarchy: {parents}"
    assert all(objects[name].type == "EMPTY" for name in ("Vent", "Shaft"))
    assert all(objects[name].type == "MESH" for name in (*FIXED, *DRIVEN))
    assert all(not obj.constraints and not obj.modifiers for obj in objects.values())
    return scene, objects


def triangle_counts(objects):
    meshes = [obj.data for obj in objects.values() if obj.type == "MESH"]
    for mesh in set(meshes):
        assert mesh.shape_keys is None, f"Deforming mesh {mesh.name}"
        mesh.calc_loop_triangles()
        assert mesh.loop_triangles
    stored = sum(len(mesh.loop_triangles) for mesh in set(meshes))
    instanced = sum(len(mesh.loop_triangles) for mesh in meshes)
    return dict(storedTriangles=stored, instancedTriangles=instanced)


def world_vertices(obj, depsgraph):
    evaluated = obj.evaluated_get(depsgraph)
    return [evaluated.matrix_world @ vertex.co for vertex in evaluated.data.vertices]


def bounds(vertices):
    axes = list(zip(*vertices))
    return Vector([min(axis) for axis in axes]), Vector([max(axis) for axis in axes])


def centre(vertices):
    low, high = bounds(vertices)
    return (low + high) / 2


def check_scale(objects, depsgraph):
    bpy.ops.mesh.primitive_cube_add(size=1)
    cube = bpy.context.object
    reference = tuple(cube.dimensions)
    bpy.data.objects.remove(cube, do_unlink=True)
    assert reference == (1, 1, 1), f"Unexpected metre cube dimensions: {reference}"
    low, high = bounds(world_vertices(objects["Frame"], depsgraph))
    dimensions = high - low
    assert abs(dimensions.x / reference[0] - 1.2) <= 0.002
    assert abs(dimensions.y / reference[1] - 0.9) <= 0.002
    assert (centre(world_vertices(objects["Rail"], depsgraph)) -
            Vector((0, 0.8, 0))).length <= MESH_TOLERANCE
    return dict(referenceCubeMeters=reference, frameMeters=tuple(dimensions))


def key_values(curve, frames):
    keys = list(curve.keyframe_points)
    assert len(keys) == len(frames), f"Unexpected key count on curve {curve.array_index}"
    assert all(abs(key.co.x - frame) <= 1e-5 and key.interpolation == "LINEAR"
               for key, frame in zip(keys, frames)), f"Unexpected key times or interpolation on {curve.array_index}"
    return keys


def shaft_keys(scene, objects):
    animated = [obj.name for obj in objects.values() if obj.animation_data]
    assert animated == ["Shaft"], f"Unexpected animated objects: {animated}"
    data = objects["Shaft"].animation_data
    assert len(bpy.data.actions) == 1 and data.action.name == "Vent opening"
    assert not data.drivers and all(track.mute for track in data.nla_tracks)
    [layer] = data.action.layers
    [strip] = layer.strips
    [channels] = strip.channelbags
    assert channels.slot == data.action_slot
    curves = sorted(channels.fcurves, key=lambda curve: curve.array_index)
    assert [(curve.data_path, curve.array_index) for curve in curves] == [
        ("rotation_quaternion", index) for index in range(4)
    ]
    fps = scene.render.fps / scene.render.fps_base
    frames = tuple(seconds * fps for seconds in (0, 1, 2))
    channels_at_keys = [key_values(curve, frames) for curve in curves]
    keys = []
    # Linear chords between these unit quaternions preserve monotonicity on each leg.
    for angle, points in zip((0, 30, 0), zip(*channels_at_keys)):
        frame = points[0].co.x
        actual = Vector([point.co.y for point in points])
        half = radians(angle) / 2
        expected = Vector((cos(half), sin(half), 0, 0))
        assert (actual - expected).length <= 1e-6, f"Unexpected shaft key: {actual}"
        keys.append(dict(frame=frame, seconds=frame / fps, quaternionWxyz=tuple(actual)))
    return keys, fps


def set_frame(scene, frame):
    whole = int(frame)
    scene.frame_set(whole, subframe=frame - whole)


def shaft_angle(scene, shaft, depsgraph, frame):
    set_frame(scene, frame)
    matrix = shaft.evaluated_get(depsgraph).matrix_world
    quaternion = matrix.to_quaternion()
    return degrees(2 * atan2(quaternion.x, quaternion.w))


def frame_at_angle(scene, shaft, depsgraph, span, target, opening):
    low, high = span
    edge = {0: low if opening else high, 30: high if opening else low}
    if target in edge:
        frame = edge[target]
        return frame, shaft_angle(scene, shaft, depsgraph, frame)
    for _ in range(32):
        frame = (low + high) / 2
        angle = shaft_angle(scene, shaft, depsgraph, frame)
        if abs(angle - target) <= ANGLE_TOLERANCE:
            return frame, angle
        if (angle < target) == opening:
            low = frame
        else:
            high = frame
    raise AssertionError(f"Could not evaluate {target}° in frame span {span}")


def world_matrices(objects, depsgraph):
    return {name: obj.evaluated_get(depsgraph).matrix_world.copy() for name, obj in objects.items()}


def check_rigidity(objects, depsgraph, rest, angle):
    actual = world_matrices(objects, depsgraph)
    turn = Matrix.Rotation(radians(angle), 4, "X")
    for name, matrix in actual.items():
        expected = turn @ rest[name] if name in ("Shaft", *DRIVEN) else rest[name]
        delta = max((row - rest_row).length for row, rest_row in zip(matrix, expected))
        assert delta <= MESH_TOLERANCE, f"{name} moved off its rigid pose at {angle:.6f}°"


def check_span(objects, depsgraph):
    for name in (*FIXED, *DRIVEN):
        low, high = bounds(world_vertices(objects[name], depsgraph))
        if name in OUTBOARD:
            assert low.x >= AXIAL_START - MESH_TOLERANCE
            assert high.x <= AXIAL_END + MESH_TOLERANCE
        else:
            assert high.x <= AXIAL_START + MESH_TOLERANCE
    assert (world_matrices(objects, depsgraph)["Shaft"].translation).length <= MESH_TOLERANCE


def crank_triangles(objects, depsgraph):
    for name in (*OUTBOARD, "Axle"):
        obj = objects[name]
        vertices = world_vertices(obj, depsgraph)
        for face in obj.data.loop_triangles:
            points = [vertices[index] for index in face.vertices]
            if name == "Axle":
                points = [p for p in points if abs(p.x - AXIAL_START) <= MESH_TOLERANCE]
            if points:
                # glTF (X,Y,Z) is Blender (X,−Z,Y). Project onto downslope and roof normal.
                projected = [(p.y * 1000, p.z * 1000) for p in points]
                yield projected + [projected[-1]] * (3 - len(projected))


def edge_distance(point, start, end):
    u, v = end[0] - start[0], end[1] - start[1]
    x, y = point[0] - start[0], point[1] - start[1]
    length_sq = u * u + v * v
    cross = u * y - v * x
    if length_sq == 0:
        return cross, x * x + y * y
    fraction = max(0, min(1, (x * u + y * v) / length_sq))
    return cross, (x - fraction * u) ** 2 + (y - fraction * v) ** 2


def triangle_distance_sq(point, triangle):
    a, b, c = triangle
    sides = (edge_distance(point, a, b), edge_distance(point, b, c), edge_distance(point, c, a))
    sign = [cross for cross, _ in sides]
    if abs(sum(sign)) > 1e-10 and (min(sign) >= 0 or max(sign) <= 0):
        return 0
    return min(distance for _, distance in sides)


def measure_leg(scene, objects, depsgraph, rest, span, opening, centres, fps):
    shaft = objects["Shaft"]
    targets = ANGLES if opening else ANGLES[::-1]
    rows = []
    for target in targets:
        frame, angle = frame_at_angle(scene, shaft, depsgraph, span, target, opening)
        assert abs(angle - target) <= ANGLE_TOLERANCE, (frame, target, angle)
        assert not rows or frame > rows[-1]["frame"], "Shaft poses are out of order"
        check_rigidity(objects, depsgraph, rest, angle)
        triangles = list(crank_triangles(objects, depsgraph))
        gaps = [sqrt(min(triangle_distance_sq(stud, face) for face in triangles)) - 10 for stud in centres]
        row = dict(frame=frame, seconds=frame / fps, targetDegrees=target, shaftDegrees=angle, gapsMm=gaps)
        if target in POSES:
            lift = centre(world_vertices(objects["Rail"], depsgraph)).z * 1000
            assert abs(lift - 800 * sin(radians(target))) <= 2, f"Wrong rail lift: {lift} mm at {target}°"
            row["railLiftMm"] = lift
        rows.append(row)
    return rows


def point_camera(obj, target):
    obj.rotation_euler = (Vector(target) - obj.location).to_track_quat("-Z", "Y").to_euler()


def render_setup(scene, centres):
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 8
    scene.cycles.use_denoising = True
    scene.render.resolution_x, scene.render.resolution_y = 1600, 900
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.world = bpy.data.worlds.new("Grey studio")
    background = scene.world.node_tree.nodes.get("Background")
    background.inputs["Color"].default_value = (0.23, 0.23, 0.23, 1)
    clay = bpy.data.materials.new("Grey clay")
    shader = clay.node_tree.nodes.get("Principled BSDF")
    shader.inputs["Base Color"].default_value = (0.28, 0.28, 0.28, 1)
    shader.inputs["Roughness"].default_value = 0.65
    bpy.context.view_layer.material_override = clay

    x = (AXIAL_START + AXIAL_END) / 2
    for index, (s, h) in enumerate(centres, 1):
        bpy.ops.mesh.primitive_cylinder_add(vertices=64, radius=0.01, depth=AXIAL_END - AXIAL_START,
                                           rotation=(0, radians(90), 0), location=(x, s / 1000, h / 1000))
        bpy.context.object.name = f"Fixed stud {index}"
    for name, location, power, size in [
        ("Key", (2, -1, 2), 210, 1.8),
        ("Fill", (1, 2, 1.1), 145, 1.6),
        ("Rim", (-0.8, 0.2, 1.5), 175, 1.3),
    ]:
        lamp = bpy.data.lights.new(name, "AREA")
        lamp.energy, lamp.shape, lamp.size = power, "DISK", size
        obj = bpy.data.objects.new(name, lamp)
        scene.collection.objects.link(obj)
        obj.location = location
        point_camera(obj, (0.3, 0.35, 0))

    camera = bpy.data.cameras.new("Matched camera")
    scene.camera = bpy.data.objects.new("Matched camera", camera)
    scene.collection.objects.link(scene.camera)
    camera.type = "ORTHO"


def captures(scene, objects, rows, centres, output, variant):
    render_setup(scene, centres)
    images = []
    for view, location, target, scale in [
        ("side", (2.0, 1.6, 1.5), (0.045, 0.37, 0.02), 2.05),
        ("crank", (2, 0.147, 0.068), (0.69, 0.147, 0.068), 0.54),
    ]:
        for name in objects.keys() - OUTBOARD:
            objects[name].hide_render = view == "crank"
        scene.camera.location = location
        scene.camera.data.ortho_scale = scale
        point_camera(scene.camera, target)
        for row in [row for row in rows if row["targetDegrees"] in POSES]:
            set_frame(scene, row["frame"])
            image = f"{variant}-{view}-{row['targetDegrees']:02.0f}.png"
            scene.render.filepath = str(output / image)
            assert bpy.ops.render.render(write_still=True, scene=scene.name) == {"FINISHED"}
            images.append(image)
    return images


def measure_asset(path, glb, evidence, centres, output, variant):
    path.write_bytes(glb)
    scene, objects = fresh_import(path)
    counts = triangle_counts(objects)
    assert counts == {name: evidence["motion"]["metrics"][name] for name in counts}, counts
    keys, fps = shaft_keys(scene, objects)
    frames = tuple(key["frame"] for key in keys)
    set_frame(scene, frames[0])
    depsgraph = bpy.context.evaluated_depsgraph_get()
    scale = check_scale(objects, depsgraph)
    check_span(objects, depsgraph)
    rest = world_matrices(objects, depsgraph)
    open_rows = measure_leg(scene, objects, depsgraph, rest, frames[:2], True, centres, fps)
    return_rows = measure_leg(scene, objects, depsgraph, rest, frames[1:], False, centres, fps)
    errors = [check_sweep(rows, evidence["fit"]["metrics"], variant == "revision")
              for rows in (open_rows, return_rows)]
    print(variant, evidence["sha"], counts, f"Maximum Fit difference {max(map(max, errors)):.6f} mm", flush=True)
    images = captures(scene, objects, open_rows, centres, output, variant)
    return dict(sha256=evidence["sha"], **counts, **scale, fps=fps, keys=keys,
                opening=open_rows, closing=return_rows, maximumFitDifferenceMm=errors, captures=images)


def main(html):
    assert bpy.app.version[:2] == (5, 2), "Use Blender 5.2"
    content = html.read_bytes()
    data = json.loads(re.search(rb'<script id="vent-data" type="application/json">([^<]+)</script>', content)[1])
    [twin] = [r for r in data["receipts"] if r["brief"] == {"studs": STUDS, "blank": 53}]
    stock_sha, release_sha = twin["stock"]["sha"], twin["releasedSha"]
    assert twin["revision"]["sha"] == release_sha
    assets = data["assets"]
    stock = checked_glb(assets[stock_sha], stock_sha)
    revision = checked_glb(assets[release_sha], release_sha)
    rejection = reject_stock_as_release(assets[stock_sha], release_sha)
    print("Stock substituted for release rejected:", rejection, flush=True)
    centres = [(stud["radius"] * cos(radians(stud["angle"])), stud["radius"] * sin(radians(stud["angle"])))
               for stud in twin["brief"]["studs"]]
    output = html.resolve().parent / "blender"
    output.mkdir(exist_ok=True)
    with TemporaryDirectory(prefix="vent-blender-") as scratch:
        path = Path(scratch) / "vent.glb"
        results = dict(blender=bpy.app.version_string, inputSha256=hashlib.sha256(content).hexdigest(),
                       runId=twin["runId"], brief=twin["brief"], stockSubstitution=rejection,
                       stock=measure_asset(path, stock, twin["stock"], centres, output, "stock"),
                       revision=measure_asset(path, revision, twin["revision"], centres, output, "revision"))
    measurements = output / "measurements.json"
    measurements.write_text(json.dumps(results, indent=2, allow_nan=False) + "\n")
    print("Verified independent Blender imports. Measurements and captures in", output, flush=True)


if __name__ == "__main__":
    [html_path] = sys.argv[sys.argv.index("--") + 1:]
    main(Path(html_path))

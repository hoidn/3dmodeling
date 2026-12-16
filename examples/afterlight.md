# Walkthrough tests inspired by Afterlight

[Compiler design](../workflows/04-scene-compiler.md) · [Example manifests](compiler.md) · [Review record](../templates/review.md)

In [Thomas Ricouard’s Afterlight build](https://developers.openai.com/blog/building-afterlight-with-astra), a reflection broke into squares because the floor and its foundation occupied the same plane. A different defect appeared only when crossing a doorway. Both looked like lighting problems. The lesson for the compiler is to reproduce the camera movement before changing the material.

These are proposed tests for the conservatory. They use saved poses, ordinary image comparisons and local rendering. The numbers below are trial settings.

## Choose what can be lit

| Appearance in the [manifest](compiler.md) | Build step | Viewer check |
| --- | --- | --- |
| `captured` | Preserve the colors projected from photos. Use [unlit glTF materials](https://github.com/KhronosGroup/glTF/blob/main/extensions/2.0/Khronos/KHR_materials_unlit/README.md) where those colors already include illumination. | Toggle the sun with exposure locked. The photographed shadow should stay unchanged. |
| `relightable` | Supply base color without painted highlights or cast shadows. Use scale-aware material maps for grout, chipped edges and roughness. | Move sideways and check that window highlights travel across the glaze. The grout should stay fixed. |

Use `captured` for the first photogrammetry baseline. A fitted floor that inherits a photograph also inherits the lighting in it. Replacing the geometry alone cannot separate reflectance from illumination.

### Optional bake for fixed daylight

For a relightable scene, calculate diffuse bounce once for the stationary building. Store it separately so the viewer can toggle the contribution at fixed exposure. Keep highlights, puddle reflections and moving vent shadows live. Exclude moving parts from the static bake. If opening the vent substantially changes the daylight, use dynamic lighting or precompute the supported states.

Key the cache by static geometry **including openings**, placements, lightmap UVs, light-affecting materials, sky, sun direction and baker settings. Changing a doorway invalidates the affected lighting even when the floor mesh is unchanged. Moving the camera should reuse that bake. Repeated bays can share mesh buffers and still need different lightmaps.

## Reproduce a doorway blink

Afterlight’s author checked both sides of a doorway. This adaptation adds a control pair on each side to measure normal camera motion. Use the [three-bay layout](compiler.md#layout-manifest) with an open doorway at the first join. The example assumes the clear path crosses the plane `z = 3 m` at `x = 3 m`. Move the fixture if the actual opening is elsewhere.

1. Fix the camera height at 1.60 m and face along positive Z. Lock exposure, projection, resolution, time and seed. Disable grain, camera shake and temporal jitter. Wait until the scene has loaded.
2. Capture four frames at the Z coordinates below. Adjacent positions are 0.2 mm apart. Save the transforms and the actual drawing-buffer dimensions.
3. Repeat facing negative Z and traversing in reverse. Evaluate each direction separately.

| Frame | Z | Pair to compare |
| --- | ---: | --- |
| A | 2.9997 | A–B stays in the first bay |
| B | 2.9999 | B–C crosses the boundary |
| C | 3.0001 | C–D stays in the second bay |
| D | 3.0003 | End of the forward pass |

For each pair, count the fraction of pixels where any 8-bit RGB channel changes by more than 8. Compare B–C with the larger of A–B and C–D. Flag the crossing for review if the excess exceeds 0.1 percentage points. For example, a 0.35% crossing against controls of 0.02% and 0.04% has an excess of 0.31 percentage points. Inspect the flagged images before rejecting a build. A real occlusion edge can change pixels too.

## Isolate the cause

- **Only the reflection blinks.** Compare with reflections disabled. Check visibility from the mirrored camera, which may see through the opening from below the floor. Adjust the visibility test independently of the physical collider.
- **Square patches flicker from several angles.** Inspect a wireframe for duplicate surfaces or a retained scan below a replacement. Fix the geometry and replay the same views.
- **A whole room disappears.** Temporarily disable room culling. Check the doorway bounds and camera-to-room assignment. Restore culling before timing.
- **The image looks correct but frame time spikes.** Count all render passes, including reflections and shadows. Time a separate walk without screenshot capture.

Save the frame pairs, difference images, settings and verdict in the local run folder. Reuse the failing route after geometry or lighting changes. The [review record](../templates/review.md) keeps these checks separate from the physical collision walk.

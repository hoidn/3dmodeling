# 04 · Compile a collection of images into a 3D scene

[All workflows](../README.md) · [Worked examples](../examples/compiler.md) · [Brief](../templates/brief.md) · [Review record](../templates/review.md)

This is the proposed architecture for a reusable local compiler. The first deliverable is a textured, walkable room whose dimensions can be checked. The more ambitious goal is to recover reusable structures from scans while preserving fine irregular detail.

## Separate development from a build

**During development**, use the [orchestration showcase](../examples/orchestration.md) to compare candidate changes to the simplifier. Keep the evaluator and hidden test scenes outside the agents’ writable workspaces. Version the accepted code, toolchain, kit, materials and camera paths together. Prepare any optional parts in advance.

**For every new environment**, supply only input files and configuration. The build runs conventional algorithms and local scripts. Install the pinned dependencies and browser once. Each build must run with outbound traffic blocked, no credentials, no model weights and no agent session. Allow loopback for the local viewer. A local neural model would still violate that constraint. If data is insufficient, return a diagnostic with a concrete next step.

## Choose the front end

```mermaid
flowchart TD
    A[Input manifest] --> B{Mode}
    B -->|Capture| C[Register overlapping photos]
    C --> D[Recover surfaces and align scale]
    D --> E[Fit supported structures]
    B -->|Layout| F[Check plan and asset IDs]
    F --> G[Expand modules and placements]
    E --> H[Scene description]
    G --> H
    H --> I[Build render and collision meshes]
    I --> J{Validation}
    J -->|Pass| K[Export scene and report]
    J -->|Fail| L[Keep diagnostics and previous build]
```

### Capture a real place

1. **Collect coverage.** Walk around a static, textured subject. Move the camera between photos and aim to see each important patch in at least three overlapping views. Include both sides of each doorway. A camera rotating in place provides no useful translation for depth. Glass, mirrors, moving foliage and repeating bays are poor first trials. See [COLMAP’s capture guide](https://colmap.github.io/tutorial.html).
2. **Recover cameras.** For a small set, run [COLMAP’s command-line stages](https://colmap.github.io/cli.html) with a fresh database. Use `feature_extractor` with `--FeatureExtraction.type SIFT` and `exhaustive_matcher` with `--FeatureMatching.type SIFT_BRUTEFORCE`, followed by `mapper`. Verify the flags against the pinned release. Skip learned calibration, extraction and matching. See [feature options](https://colmap.github.io/features.html). Report the registered images in every connected component. Select the component containing the required views or request bridging photos.
3. **Establish coordinates.** Triangulate the supplied reference marks across registered views. A known distance sets scale. An origin and two independent directions establish orientation. Reject missing or collinear anchors. Apply one consistent similarity transform to all recovered geometry and camera poses. [COLMAP stores world-to-camera poses](https://colmap.github.io/format.html). Recover each camera center from its rotation and translation before aligning the scene. Check a separate span that was excluded from calibration.
4. **Reconstruct the surface.** Undistort the images, compute depth with PatchMatch, fuse the depth maps and mesh the surface. COLMAP’s [dense stage requires CUDA](https://colmap.github.io/faq.html). Check the device before a long job. [OpenMVS](https://github.com/cdcseacave/openMVS) is another candidate backend for dense reconstruction and texturing. Keep the aligned original and calibrated views. For a baseline, run COLMAP’s `mesh_simplifier` on a copy, then `mesh_texturer` on that reduced mesh. Flag unsupported surfaces and holes, particularly where smoothing would seal a passage.
5. **Simplify selectively.** Fit planes with [Open3D’s RANSAC plane segmentation](https://www.open3d.org/docs/release/tutorial/geometry/pointcloud.html). A fitted plane alone cannot identify a wall or its doorways. Derive bounded patches from supporting points and protect openings using the brief. Accept a replacement only if its residuals, silhouettes and passage tests pass. Remove the replaced scan faces to avoid flicker. Retain the original patch when uncertain.

**Decide whether the extra processing earns its cost.** Compare the fitted floor and the conventionally reduced scan at the same triangle budget, resolution and camera path. Check edge alignment, doorway clearance, material seams and frame intervals. Prefer the simpler pipeline if the fitted version adds no measurable value.

### Assemble a new place from references

A collection of unrelated images does not determine a unique floor plan. Supply a dimensioned layout, material tags and exact asset IDs. Check units, dimensions, socket compatibility and file availability. Expand the supplied modules with explicit transforms. Use a fixed seed for allowable variation. Report missing parts instead of asking a generator to fill them in.

For the conservatory, repeat the [bay](01-procedural.md), place the [vent](02-exaro.md) only in a matching roof opening and attach the [fern](03-generated.md) to a gatepost. Each part can also come from a hand-built library. Layout mode can run without photogrammetry.

## Compile the shared scene

Both paths produce [`scene.json`](../examples/compiler.md#shared-scene-description). Preserve stable IDs, units, placements, material and mesh references, and the origin of each part. Keep evidence for fitted geometry and a list of unknown regions. Record tool versions and hash inputs, parameters and dependencies. This lets a material edit reuse valid reconstruction work.

- **Render** — instance identical static parts, keep moving pivots independent and build levels of detail for irregular meshes. Reproject the calibrated photos or bake detail onto reduced geometry. Use [meshoptimizer](https://github.com/zeux/meshoptimizer) for simplification and packing. Measure the result in the [Three.js viewer](01-procedural.md).
- **Collision** — build separate low-detail floors, walls and boundaries. Keep visible openings passable where the brief allows travel. Never treat a gap in scan coverage as evidence of a doorway.
- **Delivery** — stage `scene.json` and its local dependencies, `environment.glb`, `collision.glb`, `viewer/` and `build-report.json`. Bundle viewer libraries and textures locally. Check each export with the [Khronos glTF Validator](https://github.com/KhronosGroup/glTF-Validator). The report records input hashes, stage timings, rejected substitutions, coverage, geometric errors and runtime measurements. Promote a build only after the required checks pass.

### Preserve appearance across the build

Carry the manifest’s `appearance` field into `scene.json`. A `captured` scene defaults to unlit photographic colors. A `relightable` scene requires materials whose base color excludes cast shadows and highlights. If the only available input is a lit photograph, request a replacement material before relighting. The first build can ship with captured appearance alone.

The [Afterlight walkthrough tests](../examples/afterlight.md) cover optional fixed daylight, lightmap cache invalidation and motion across openings. Record the selected appearance, bake status, actual render resolution and per-pass costs in the build report. Keep any custom shader and lightmap dependencies in the local viewer package. Check the portable GLB separately so that a missing viewer effect cannot hide a geometry defect.

### Record evidence for fit decisions

For a fit-sensitive item, keep the source of its geometry separate from the source of each dimension. A `kit` node can represent a measured sofa. A `scan` node may still have an unobserved back. The `appearance` field only describes lighting.

Link each check in `build-report.json` to a stable scene node and the tested pose. Record the dimension sources, error bounds, required clearance and result. Recheck after editing the item or its surroundings. If a required measurement lacks a defensible bound, keep the preview available and mark the check `indeterminate`. A required fit check must pass before the build can claim that clearance.

## Acceptance tests

Start with two different rooms. Use the same installed tools and settings for both. The tolerances below are examples to replace in the [brief](../templates/brief.md).

| Trial | Pass condition | Failure response |
| --- | --- | --- |
| New capture | All required views register in one component. The independent 2.00 m span is within 20 mm. | Report missing views or scale error. Request a targeted recapture or corrected marks. |
| Floor replacement | A known 0.90 m doorway remains open in the render and collision meshes. A 0.60 m wide test body crosses in both directions and stops at the adjacent solid wall. | Inspect both exports. Restore the original patch and preserve the opening and wall boundaries for the next attempt. |
| Doorway visibility | [Adjacent frame comparisons](../examples/afterlight.md#reproduce-a-doorway-blink) show no unexplained jumps in either direction. | Save the first failed pair. Check room culling and reflected views independently. |
| Lighting, if baked | Changing a static opening invalidates the bake. A camera-only edit reuses it. | Inspect the dependency hashes and rebuild stale lighting. |
| Furniture, if requested | The exported item and its collider move together. The [sofa test](../examples/furniture.md#worked-width-check) reports an uncertain width when the clearance range crosses the limit. | Flag any missing dimension or unsupported pass. Verify the exposed area for gaps and leftover collision geometry. |
| Optimization | No new silhouette defects from saved views. Stay within the brief’s triangle, draw-call and p95 frame interval limits. | Identify the expensive pass and compare again after one change. |
| Repeatability | A clean rerun preserves measured dimensions and placements within specified tolerances. | Compare hashes, tool versions, input ordering, seeds and device settings. |
| Independence | Room two builds from new inputs with the same executable and an empty reconstruction cache. Block outbound traffic and exclude trained models. | Report any undeclared dependency or scene-specific code change. |
| Negative case | Disconnected required views or a missing kit ID causes a failed build with an actionable report. | Keep the previous good output intact. |

Record measurements in the [review record](../templates/review.md). Small numeric differences can occur across GPU or solver versions. Compare geometry and behavior within tolerance before treating different file hashes as defects.

## Implementation order

The [doorway experiment](../examples/orchestration.md#the-doorway-test) can start with a fixed dense mesh before the capture pipeline exists. It tests simplification and export. The full compiler still needs the following steps.

1. Build capture-to-textured-mesh export and camera replay for one room.
2. Add scale verification, collision checks and offline builds for room two.
3. Test one floor replacement against the untouched scan. Add walls and repeated elements only after that comparison passes.
4. Reuse the exporter for the explicit layout mode and local asset kit.

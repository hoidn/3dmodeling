# Geometry and runtime review

[All workflows](../README.md) · [Asset brief](brief.md)

Record one baseline and one candidate per comparison. Use **pending** for a missing measurement and **N/A** for an irrelevant check. A pending check is never a pass.

- **Trial** — [asset, date, reviewer, brief and source revision]
- **One change** — [what changed, why and where to revert it]
- **Controls** — [device, browser or engine, renderer, resolution, pixel ratio, settings]
- **Reproduction** — [seed, route, camera file, starting pose and export settings]

## Compare like with like

| Metric | Target | Baseline | Candidate | Evidence |
| --- | --- | --- | --- | --- |
| Exported triangles per asset or LOD | | | | |
| Triangles drawn at the busiest saved view | | | | |
| Draw calls at that view | | | | |
| Runtime asset bytes, including external maps | | | | |
| Median frame interval over the route, ms | | | | |
| 95th-percentile frame interval, ms | | | | |
| Unintended open edges or degenerate faces | | | | |
| Motion error or clearance, mm | | | | |
| Wall time and service credits | | | | |

**Counts.** Reimport the exported file into a clean scene. Count triangles after triangulation, once per unique mesh for stored geometry. Report instance counts separately. For a rendered frame, include visible instances and every pass. Record full-frame totals. Where pass boundaries are available, also log counter differences for the main view, shadows and reflections. Mark any unavailable split as pending. In Three.js, read `renderer.info.render.calls` and `renderer.info.render.triangles`. If one frame uses several render calls, set `renderer.info.autoReset = false` and call `renderer.info.reset()` once at the beginning of the frame. See the [renderer reference](https://threejs.org/docs/pages/WebGLRenderer.html).

**Timing.** Use the same path and settings on the target device. Warm up once, then measure three runs without screenshot capture. Record intervals between consecutive animation frame timestamps. For each run, sort the intervals and use the value at one-based rank `ceil(0.95 × sample count)` for p95. Report the median of the three run medians and the worst run p95. These intervals include display scheduling. Use a GPU profiler to isolate GPU time. Record the display refresh limit if it caps the result.

## Inspect the exported asset

- [ ] Reopen the exported model in the intended viewer. Check units, orientation, pivot, missing materials and the view from behind.
- [ ] Compare matched untextured and wireframe views. Note any intentional openings, overlaps or separate shells.
- [ ] Compare the near silhouette, shaded surface and distant view. Check UV seams, normal maps and flicker in motion.
- [ ] Test the full hinge sweep or switch levels of detail at the specified distances, as applicable.
- [ ] For a GLB, run the [Khronos glTF Validator](https://github.com/KhronosGroup/glTF-Validator) locally and record errors and unresolved warnings. File validation alone cannot verify the shape or its movement.

| Saved view or pose | Baseline capture | Candidate capture | Difference and action |
| --- | --- | --- | --- |
| Overview | | | |
| Closest approach | | | |
| Reverse, underside or moving joint | | | |

## Compiler acceptance

Use this section for [workflow 04](../workflows/04-scene-compiler.md). Link each result to the build report or captures under the local run folder.

| Check | Evidence | Pass, fail or pending |
| --- | --- | --- |
| Input integrity | Registered views by component, or resolved layout IDs and dimensions | |
| Scale and alignment | Independent reference, measured span, error and axis check | |
| Structural changes | Matched views and collision overlay, doorway traversal both ways, blocked path at adjacent wall | |
| Appearance | Material source, locked exposure, actual buffer dimensions, sun toggle and optional bake invalidation | |
| [Doorway visibility](../examples/afterlight.md#reproduce-a-doorway-blink) | Forward and reverse frame pairs, control and crossing differences, reflected view and diagnosis | |
| [Furniture](../examples/furniture.md), if relevant | Reference views and unseen surfaces, move and rotate after export, check old and new collider positions | |
| [Fit decision](../examples/furniture.md#worked-width-check), if relevant | Node, pose, measured spans and bounds, clearance range and result. Keep an indeterminate result pending. | |
| Coverage | List of unobserved areas, retained scan patches and rejected substitutions | |
| Repeat build | Same input, clean build, tool versions and differences within tolerance | |
| New environment | Second input, unchanged executable, empty scene cache, outbound traffic blocked and no trained models | |
| Failure case | Invalid input, diagnostic and last good output preserved | |

For the [orchestration experiment](../examples/orchestration.md), attach this geometry review to the [paired development record](../examples/orchestration.md#paired-development-record). Keep scene performance separate from the cost of developing the compiler.

## Decision

**Keep / revise / revert** — [select one and cite the decisive measurement or image]

**Remaining risk** — [untested device, surface, angle or motion]

**Next action** — [one specific change or the approved artifact paths]

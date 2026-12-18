# Developing the scene compiler with agent-orchestration

[Project overview](../README.md) · [Compiler design](../workflows/04-scene-compiler.md) · [Review record](../templates/review.md)

The doorway proof has two local workflows. One rebuilds an intentionally sealed doorway after a complete measurement rejects it. The other runs two measurements in parallel, deliberately omits a required field once, then resumes the failed item. Both use the same evaluator as the standalone build. [Workflow source](../workflows/doorway.orc) · [Command manifest](../workflows/commands.json) · [Measurement command](../workflows/check.mjs)

## The doorway test

The centered fixture has a 0.90 m opening at x = 3 m along the wall at z = 3 m. The offset fixture uses a wider opening, a different wall depth and a different wall probe. The evaluator reopens both structural exports and sweeps a 0.60 m wide, 1.80 m tall capsule across the door and the adjacent wall in both directions. It measures the jambs and an independent 2.00 m vertical span against a 20 mm limit.

| Public fixture result | Door route | Wall route | Verdict |
| --- | --- | --- | --- |
| Clean, both fixtures | Passes in both exports | Stops in both exports | Pass |
| Injected sealed collider | Passes in the render mesh and stops in the collider | Stops in both exports | Fail |
| Injected missing wall | Passes in both exports | Passes in both exports | Fail |

For each clean fixture, simplification reduced stored render triangles from 48,384 to 5,376 (88.9 percent). The collider has 1,344 triangles. These are measurements of the shipped fixtures. Hidden-scene performance and comparisons between coding agents remain open. [Standalone build and browser check](../README.md#first-demo--can-you-walk-through-the-door)

## Reproduce the failure and replay

From the repository root with Node 20.19.4, run `npm ci` and `npm run build`. Open `runs/doorway/index.html`, turn on **Show collision** and play the **Sealed door** route. Choose **Repaired** to see the same route reach the other side. Replay the wall route in **Repaired** and **Missing wall** to see the effect of removing the wall.

Choose **Check your own doorway** to reproduce the failure with fresh measurements. The example reopens the visible wall and the sealed collider, shows the capsule stop in the waist-height slice, and plays the blocked walk. **Use repaired collider** rechecks the pair and replays the route with only the collider replaced.

### Check local wall exports

1. Isolate one straight wall with its opening and solid sections on either side. Export a visible wall and a collider from the same origin and scale. Use metres, Y up, floor at Y = 0 and the wall parallel to X. In Blender, work at metre scale with a Z-up scene and enable **+Y Up** in the GLB exporter. Export the selected structural meshes as glTF Binary (\`.glb\`). Use static triangulated meshes without floors, decoration, textures, animation or compression.
2. Use **Choose wall files** to load either or both exports and enter the four measured coordinates. Put **Door X** at the opening centre and **Solid wall X** within an adjacent solid section. Enter the midpoint between the wall faces for **Wall centre Z** and their distance for **Wall thickness**.
3. Select **Check paths**. Compare the selected path to the overall result and inspect all eight rows. For a wrong-depth stop, compare expected and measured Z. Use the plan and the striped collider overlay to locate a barrier. Select just the changed GLB to verify a repair. **Download check results (JSON)** saves the measurements and hashes so you can associate them with the exact exports.

The waist-height plan marks the capsule centre at the first stop. A low, off-centre barrier can be below the plan's slice and outside the first-person view at that stop.

| Example | Door X | Solid wall X | Wall centre Z | Wall thickness |
| --- | ---: | ---: | ---: | ---: |
| Centered opening | 3.00 m | 4.00 m | 3.00 m | 0.24 m |
| Offset opening | 2.45 m | 1.05 m | 3.65 m | 0.30 m |

Checks sweep a 0.60 m wide, 1.80 m tall capsule from ±2.60 m around the specified wall centre. Wall stops must be within 20 mm of the expected contact depth. The visible waist-height slice at Y = 0.97 m must have wall support on both sides of the opening. A pass applies to these specific routes and exports. The walkthrough's dimensional and reduction evidence stays with the public builds.

Each file must be a self-contained GLB 2 with one static scene and embedded triangle data, at most 4 MiB, 60,000 position vertices and 20,000 triangles after expanding mesh instances. World vertices must be finite and within ±1,000 m. The importer also caps the node count at 1,024, nesting at 64 levels, total declared buffer views at 8 MiB and total declared accessor elements at 500,000. Export without external or data URIs, images, textures, extensions, sparse data, skins or morph targets. A WebGL-independent plan, path table and JSON download are available in a current browser.

## Run the orchestration checks

The optional CLI test uses Workflow Lisp target 2.40. It was verified with agent-orchestration revision `a38862e57189b3391542295fe25f39e7703dab4e`. Use `npm run test:orc` with `orchestrator` on `PATH`, or point the test at an installed CLI or Python environment. [Verified CLI revision](https://github.com/hoidn/agent-orchestration/tree/a38862e57189b3391542295fe25f39e7703dab4e)

```sh
ORCHESTRATOR_CLI=/path/to/orchestrator npm run test:orc
# Equivalently, run the module from an existing local Python environment
ORCHESTRATOR_PYTHON=/path/to/venv/bin/python npm run test:orc
```

The final `Open runs/doorway/orc-<unique>/index.html` line identifies the recorded edition. Copy only that HTML and keep the raw evidence private in the run directory. Open the file offline and follow **Walk through** → **Show collision** → **Repaired** → **View workflow**. The disclosure replays the measured centered paths, shows both run IDs and lists the attempts before and after resume. **Download workflow receipt (JSON)** saves those observations on the public fixtures. The receipt has no signature. **Missing wall** is a separate geometry control.

To verify the moved recorded file at desktop and phone widths, run `CHROMIUM_PATH=/path/to/chromium npm run test:browser -- --workflow` with the same CLI configuration.

The command compiles both entries and tests that changing `initial.passed` to `initial.triangles` in a temporary copy fails with `record_field_unknown`. The repair entry receives a typed `MeshCheck` with `passed`, `door_open`, `wall_solid`, `render_triangles` and `report_path`. Its sealed measurement has `door_open` and `passed` both false, so the workflow rebuilds clean once and rechecks. The workflow returns both measurements. If the recheck still fails, its `passed` field remains false and the test fails.

For recovery, the test starts clean measurements of the centered and offset fixtures in separate working directories. It waits until `orchestrator report --format json` shows the centered result committed, then lets the offset command return a bundle without `door_open` and exit zero. The runtime rejects the missing field. The test issues `orchestrator resume <run_id> --state-dir <state-directory>` with the original code and inputs. The centered result stays committed on attempt 1 and the offset result commits on attempt 2. Each invocation has its own directory because filesystem writes survive resume. The commands run locally with no model calls.

The test prints the exact resume command and the evidence directory under `runs/doorway/orc-*`. For a local audit, read `repair-report.json` for the sealed and clean measurements, then open `recovery-before-fault.json`, `recovery-failed.json` and `recovery-resumed.json` to follow the two parallel items. The failed effect's `result_path` points to the incomplete command bundle relative to `run.run_root`. Each committed measurement's `report_path` points to its `build-report.json` relative to the checkout. The test checks each recorded result against its measurement and the SHA-256 hashes of its GLBs.

## Run the optional geometry and frame checks

From the repository root, build the ordinary viewer with Node 20.19.4 and run either check offline. Each reads the public cases embedded in `runs/doorway/index.html` and verifies the GLB SHA-256 hashes against that build's reports. The checks write separate JSON records under `runs/doorway/`.

```sh
npm run build
blender --background --factory-startup --disable-autoexec --offline-mode --python-exit-code 1 -P test/silhouette.py
CHROMIUM_PATH=/path/to/chrome-headless-shell node test/frames.mjs
```

The Blender 5.2 check casts rays from four pinhole views per fixture using world-space triangles. At 512 × 320 pixel centers and 79° vertical field of view, the eye stands 1.60 m above the floor, at X offsets of 0 and +1.10 m from the door and Z offsets of −2.60 and +2.60 m from the wall center, facing the wall. Each export passes if at most 0.1% of pixels differ from that fixture's dense hit mask in every view. The 12 comparisons exercise clean passes, sealed collider failures and missing-wall failures in both exports. The masks measure geometry coverage and omit shading and textures.

The Chromium check requires a recognized hardware WebGL 2 renderer through ANGLE Vulkan. It uses a 1440 × 900 viewport at DPR 1 and records the actual drawing buffer. In a private temporary copy, it substitutes the dense mesh for the centered clean visible export, keeping the collider, camera, lighting, conservatory and plan update in the same viewer. Each mesh has one warm-up and three recorded passes through 181 equally spaced poses from Z = 0.4 to 5.6 m at X = 3 m and eye Y = 1.6 m, with collision overlay off. Each pass records 180 animation-frame intervals and nearest-rank p50 and p95 in milliseconds. These intervals include browser refresh pacing and the viewer's updates. GPU execution time remains unmeasured. Separate renders at the start, middle and end count WebGL draw calls and submitted triangles, including scene dressing. The timing captures contain no screenshots.

The optional checks cover the shipped fixtures and the measured browser and device. The [measurement record](../docs/plans/2026-12-18-doorway-evidence.md#verification) reports the observed results. The standalone viewer and browser test run independently of Blender and hardware acceleration.

## Proposed paired development experiment

Can an orchestrated team produce a mesh simplifier that preserves shape and walkable paths on a hidden scene more often than a single coding agent with the same budget? Each approach would produce a code revision whose executable can run on new inputs without agent access.

1. **Freeze the task.** Pin the starting commit, mesh, tool versions, evaluator and limits. Let both approaches run the public checks. Keep a second mesh with a different shape inaccessible to the agents. Run the authoritative evaluator from a separate, read-only copy against fresh exports.
2. **Try two implementations in parallel.** Give each agent its own checkout. One can constrain simplification around opening boundaries. The other can fit planar patches and preserve original geometry near the jambs. Each submits a code revision and reproduction instructions.
3. **Check the results.** Save dimensions, traversal results, silhouette mismatch, draw calls, p95 frame interval and costs. Declare each threshold in advance. Use a typed summary to route measurements in the workflow.
4. **Repair or stop.** Give each candidate one repair within budget and include its failing path, overlay and measurements. If no candidate passes, retain the previous implementation and report the failure.
5. **Select and freeze.** Choose the passing revision with the fewest stored render triangles, breaking ties by lower p95 frame interval. Freeze the code and settings before opening the hidden mesh. Run offline from an empty cache. Keep failures in the record and reserve a fresh hidden scene for any later tuning cycle.

The orchestrator has examples of [parallel work in separate directories](https://github.com/hoidn/agent-orchestration/blob/main/workflows/examples/panel_review.orc), [candidate evaluation and bounded repair](https://github.com/hoidn/agent-orchestration/blob/main/experiments/mlevolve_pair/search_compact.orc) and [checking a code change](https://github.com/hoidn/agent-orchestration/blob/main/workflows/library/verified_iteration_drain/drain.orc).

### Paired development record

The primary outcome is the fraction of paired trials in which each approach delivers a revision that passes every hidden check within budget. Count a run with no eligible revision as a failure. Decide the number of pairs in advance. A single pair illustrates the workflow.

Give a single coding agent the same task, model, tools, starting revision, public checks, time limit and total spending cap as the whole orchestrated team. Charge all proposals, repairs and selection calls to the team budget. Freeze both submissions before scoring on hidden data. [Workflow experiment design guidance](https://github.com/hoidn/agent-orchestration/blob/main/docs/orc_workflow_design_lessons.md#evaluating-a-workflow)

Copy this table for each pair. Attach a [geometry review](../templates/review.md) for each submission. Mark unavailable measurements pending.

| Record | Single agent | Orchestrated team |
| --- | --- | --- |
| Run ID, base and submitted revisions | | |
| Model, settings and tool versions | | |
| Fixture and evaluator hashes | | |
| Budget, spend, elapsed time and calls | | |
| Human interventions and failed attempts | | |
| Hidden result and first failed check | | |
| Render triangles, draw calls and p95 interval | | |
| Code diff, review and run evidence | | |

Separately compare the selected algorithm with conventional mesh reduction at the same triangle budget, camera route and resolution. That comparison measures what the geometry algorithm contributes.

## Future demonstrations

| Milestone | What a visitor can verify |
| --- | --- |
| Photo reconstruction | The same executable builds a [second room from new photos](../workflows/04-scene-compiler.md#acceptance-tests) offline with an empty reconstruction cache. [Calibrate with A–B and check D–E independently](compiler.md#capture-manifest). |
| Editable objects | [Move a measured sofa](furniture.md) and confirm its collider moves with it. Check whether the evidence supports a fit decision. |
| Walkthrough | Replay the [saved camera route](afterlight.md#reproduce-a-doorway-blink) and inspect visibility, reflections and frame timing across rooms. |

Keep raw runs under `runs/` and share only reviewed examples and redacted traces.

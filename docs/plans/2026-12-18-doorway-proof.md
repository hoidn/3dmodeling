# Doorway proof implementation plan

> Use `superpowers:subagent-driven-development` to implement the tasks in order.

**Goal** — Open one local HTML file, discover why a visible doorway blocks a visitor, and replay the same measured walk after restoring the opening.

**Architecture** — Node builds two public wall fixtures, simplifies each dense mesh and exports GLBs. An evaluator reopens both files and records the paths the Three.js viewer replays. A separate command workflow demonstrates how agent-orchestration routes real evidence and recovers an incomplete evaluation.

**Scope** — Implement the [doorway test](../../examples/orchestration.md#the-doorway-test) and [camera check](../../examples/afterlight.md#reproduce-a-doorway-blink) within the [compiler design](../../workflows/04-scene-compiler.md). Structured patches keep the simplifier small and restrict it to this input topology. Arbitrary scans, image reconstruction, hidden evaluation and agent comparisons remain future work.

## Global Constraints

- Use Node 20.19.4, ES modules, exact dependency pins, npm lockfile and Node's test runner. Run only `test/*.test.js` under `npm test`. Use a supplied Chromium via Playwright Core.
- Keep generated meshes, reports, captures and HTML in ignored `runs/`. Ignore `node_modules/` and `.orchestrate/`. No network, credentials, providers or services at build or playback after installation.
- Use metres, Y up, travel along ±Z. Count stored wall triangles separately from collider triangles and decorative viewer geometry. Label injected faults and scripted repairs.
- Work from the repository root. Keep the optional Workflow Lisp 2.40 demo independent of the standalone build. Keep the geometry proof separate from the full compiler qualification. Report unmeasured silhouette and hardware timing checks as pending.

## Review Focus

- Moving a jamb in the dense input must move the exported jamb, even with the reference unchanged.
- A thin obstruction or grazing hit outside the route centre must stop the full capsule.
- A defect in just one GLB must fail the combined verdict and identify the affected export.
- Switching routes or faults mid-walk must clear the old camera state and stale result.
- Resume must preserve a committed sibling and every failed attempt's evidence.

### Task 1: Build the public meshes and simplifier

**Files** — `package.json`, `package-lock.json`, `.gitignore`, `src/fixture.js`, `src/simplify.js`, `src/glb.js`, `test/mesh.test.js`.

- [x] Write and run `node --test test/mesh.test.js` first. Require deterministic nonplanar input, changed jamb coordinates propagating from vertices, valid GLBs and at least 80% fewer stored render triangles for both fixtures.
- [x] Define `fixtures` and `denseMesh(spec)`. Start with a 6 m wall at z=3, door centred at x=3, width 0.90, probe x=4. Use another width, z, door width, offset and probe in the second public case. Include a measured 2.00 m vertical course on a solid return, separate from the aperture. Fix jamb and span error limits at 20 mm.
- [x] Use seeded shallow relief on indexed rectangular face grids with fixed perimeters and solid jambs, reveals and lintel. Implement `simplify(mesh, stride)` by retaining actual samples on a coarser grid and retriangulating, keeping perimeter corners and matching seams. Fit the collider with coarser sampling. Keep reference coordinates outside the simplifier.
- [x] Write `dense.glb`, `environment.glb` and `collision.glb` per case. Use local Three.js and validate with `gltf-validator`. Rerun the tests and require zero validation errors.

### Task 2: Check the files and retain failed walks

**Files** — `src/evaluate.js`, `src/build.js`, `test/evaluate.test.js`, npm scripts.

- [x] Run `node --test test/evaluate.test.js` against two injected controls first. Seal only the collider and remove the tested wall in both exports. Require specific failed routes, including both directions. Also exercise a thin off-axis blocker, excessive span error, shifted jamb and malformed GLB.
- [x] Implement `evaluate(directory, spec)` using independently parsed GLB bytes and world-space triangles. Measure actual jambs and span endpoints, validate each export, count stored triangles and hash the files. Use node IDs only to select geometry. Measure from positions in the exported world frame. Missing witnesses must fail dimension checks with a diagnostic. Keep intentional wall removal observable as a clear wall route.
- [x] Sweep an upright 0.60 m wide, 1.80 m tall capsule in both directions at each probe on each export. Use segment-to-triangle distance with conservative advancement or an equivalent continuous test. Treat every surface in the two structural exports as blocking, regardless of its name. Keep the floor and scene dressing in the viewer only. The capsule axis spans y=0.30 to 1.50. Treat tangency as contact, declare a small numeric tolerance and include a positive-clearance test. For ±Z the axis sweeps a rectangle. Test distance to this rectangle over the route prefix, then bisect the earliest contact. Record start, end, first contact, expected and observed passage for all eight paths. Require every route, dimension and reduction check for a pass.
- [x] Implement `buildCase(spec, variant, directory)` for clean, sealed and missing variants. Save separate GLBs and `build-report.json` per attempt. Make `npm run build` check both clean cases and expected control failures before packaging. Verify with `npm test && npm run build`. Keep previous good output on error.

### Task 3: Deliver the offline conservatory

**Files** — `viewer/index.html`, `viewer/style.css`, `viewer/main.js`, `viewer/conservatory.js`, `src/package.js`, `test/package.test.js`, build script.

- [x] Start with a failing packaging check for one movable HTML file containing the report and corresponding GLB bytes. Inline CSS, assets, third-party notices and an esbuild browser bundle in `runs/doorway/index.html`. Parse embedded bytes using GLTFLoader. Show an actionable error when WebGL 2 fails.
- [x] Compose a bright botanical glasshouse around the opening. Use repeated iron ribs and glazing, warm masonry, grouted tiles, layered fern silhouettes, planters, filtered daylight and directional shadows. Frame the view through to the next bay. Keep dressing clear of both probes and the measured opening.
- [x] Pair the large walk view with a synchronized collision view or cutaway. Let visitors toggle the actual collider overlay, choose scene, door or wall and direction, and replay. Start with the injected invisible barrier. Stop the camera at measured collider contact. Show why deleting the wall fails, then switch to the clean exports and replay the selected path. Reset playback on input changes.
- [x] Keep controls keyboard accessible with clear focus, readable mobile stacking and concise verdicts. Expose individual checks, measured dimensions, counts and downloadable evidence. Verify `npm run build && node --test test/package.test.js` and inspect the local file at desktop and phone sizes.

### Task 4: Verify the walkthrough in Chromium

**Files** — `test/browser.mjs`, camera controls in `viewer/main.js`, npm scripts.

- [x] Add `npm run test:browser`. Open a copied HTML file with outbound traffic denied, fail on page or rendering errors and capture both desktop and mobile. Assert actual camera endpoints against reports for both directions, both probes, both controls and repair. Test switching mid-walk and the offset fixture.
- [x] Replay the first clean opening at eye height 1.60 m and z=3 ±0.0001 and ±0.0003 m, with fixed exposure and projection, then reverse. Save poses, drawing-buffer sizes and frames. Compare RGB deltas above 8 and flag crossing excess above 0.1 percentage points over the larger adjacent control for inspection.
- [x] Rerun the browser check and inspect frames for clipping, lost overlays, blank views or unreadable controls. Keep captures separate from any timing run. Mark unmeasured performance and appearance metrics explicitly.

### Task 5: Demonstrate typed repair and resume

**Files** — `workflows/doorway.orc`, `workflows/commands.json`, `workflows/check.mjs`, `test/orchestration.mjs`, npm scripts, `README.md`, `examples/orchestration.md`, `examples/compiler.md`.

- [x] Add optional `npm run test:orc` against an installed agent-orchestration CLI. Require compilation to reject an undeclared field in a temporary workflow copy. Accept an explicit local CLI path. Verify the real workflow compiles and runs from this checkout.
- [x] Bind Node commands with declared source closure and write `MeshCheck` JSON to `ORCHESTRATOR_OUTPUT_BUNDLE_PATH`. Include passed, door_open, wall_solid, render_triangles and report_path. Feed a complete failing measurement into one conditional clean rebuild and recheck. Preserve both reports and surface any remaining failure.
- [x] Exercise a two-item parallel evaluation with distinct working directories and fresh attempt folders. In recovery mode only, omit door_open once on one item and exit zero. Ensure the sibling has committed before injecting the fault, with a bounded wait on a public run-state witness if necessary. Keep outputs outside command source closure. Assert runtime rejection, sibling commit and unchanged `resume <run_id>` with invocation counts 1 and 2. Save the observed trace and check its paths against the report files.
- [x] Document the quick start, standalone limits, optional CLI revision, workflow source and reproducible failure-to-replay example. Distinguish measured public results from future experiments. Recheck `npm ci && npm test && npm run build && npm run test:browser && npm run test:orc`. Inspect the diff and verify generated artifacts stay ignored.

## Verification

Verified at `2e1283a` on the two public fixtures. A fresh checkout from a
Git archive passed offline dependency installation from cache, all 13
Node tests, the build, Chromium and the optional CLI checks with outbound
traffic blocked. The local and clean HTML files were identical. The
independent review caught a partial jamb deletion that had passed with
one surviving witness. Requiring both named patches per side fixed all
16 single-patch deletion cases across fixtures and exports.

- Both clean exports kept the door open and the wall solid in both
  directions. Render triangles went from 48,384 to 5,376. Each clean
  collider has 1,344 triangles. The structural counts exclude dressing.
- All 24 camera endpoints matched. The forward and reverse crossing
  excesses were +0.0060 and −0.0634 percentage points on SwiftShader.
  Neither exceeded the 0.1 percentage point inspection threshold.
- On agent-orchestration `a38862e57`, the repair workflow retained the
  sealed report and measured one clean rebuild. The recovery workflow
  resumed its original run ID, retained centered attempt 1 and committed
  offset attempt 2. All five attempts retained their evidence. Their
  15 GLB hashes matched the corresponding standalone cases.

The fixtures, injected faults and rebuild are scripted. No model calls
or experiment spend were required. These checks do not establish
photo reconstruction, hidden-scene generalization, hardware performance
or an advantage over a single coding agent.

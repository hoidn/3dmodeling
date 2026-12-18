# Check your own doorway implementation plan

> Use `superpowers:subagent-driven-development` to implement the tasks in order.

**Goal** — Let an artist reproduce an invisible barrier, replace one GLB and verify the fix in the same offline HTML file.

**Architecture** — Share the existing capsule evaluator between Node and the browser. Read two bounded GLBs into world-space triangles and use those triangles for measurement, the plan and playback. Reusing the walkthrough keeps one download and requires explicit separation between recorded evidence and fresh checks. A local Chromium feasibility check already hashed and validated all 12 embedded GLBs with Web Crypto and the bundled validator under file:// with networking disabled.

**Scope** — Extend the [doorway proof](2026-12-18-doorway-proof.md) after its browser and workflow checks land. This pilot covers two specified paths through a static wall section. Arbitrary scenes, automatic alignment, repairs to user files, material rendering and performance claims stay out of scope.

## Global Constraints

- Use Node 20.19.4, ES modules and existing pinned dependencies. Run from the repository root with `CHROMIUM_PATH` set to the supplied Chromium and the local orchestrator CLI available for workflow checks. Keep generated data and captures in ignored `runs/`.
- Preserve `npm test`, `npm run build`, `npm run test:browser`, optional `npm run test:orc`, the recorded reports, camera checks and `window.doorway` hooks.
- Keep `runs/doorway/index.html` movable and functional under `file://`. No network, providers, credentials, persistent file storage or service. Only an explicit download saves local results.
- Use aligned structural triangles in metres, Y up, floor at zero, wall parallel to X. Exclude floor and decoration. Every triangle blocks, regardless of name, winding or material.
- Accept up to 4 MiB and 20,000 expanded triangles per GLB. Keep the measured geometry unchanged. Label injected faults, examples and each local source separately.

## Review Focus

- Walking around the end of a wall must fail even when a distant return or lintel extends the bounding box.
- An off-axis obstruction in one export must identify that export and preserve the other export’s outcome.
- A stop at the wrong depth must fail even when the capsule stops in both directions.
- Small files with inflated counts, repeated meshes, deep hierarchies or external references must fail safely.
- Late reads, same-name replacements and mode changes must never restore stale results, downloads or camera motion.

### Task 1: Share measured routes and verify the opening

**Files** — `src/evaluate.js`, new `src/paths.js`, `test/paths.test.js`, `test/wall.mjs` and the evaluator source list in `workflows/commands.json`.

- [x] Start with `node --test test/paths.test.js`. Build independent unnamed meshes with nested transforms, door X −2, wall X −1, Z 1 and thickness 0.24 m. Require a clear 0.90 m opening and wall stops at Z 0.58 and 1.42 m within 0.00001 m. Add a thin obstruction 0.28 m off centre to either export and both. Remove the adjacent wall, then displace it by 0.05 m. Require distinct failures.
- [x] Test blank, nonfinite and equal probes, nonpositive thickness and insufficient start clearance and an actual obstruction at the start within 20 mm of expected contact. Move the door probe beyond one end while keeping a valid wall route. Add a lintel above the opening and a return outside the measured depth. Require a failed opening check with all eight route results retained.
- [x] Move `capsule`, `worldGeometry(scene)`, `routes(triangles, spec)` and their sweep helpers into browser-safe `src/paths.js`. Preserve Node I/O, dimensions, reduction, failure handling and report shape in `evaluate.js`. Include the shared module in workflow source closure.
- [x] Add `probeSpec(doorCenter, wallProbeX, wallZ, wallThickness)` for finite metre values and distinct X positions. Require positive thickness with half-thickness plus the 0.30 m radius and 0.000001 m contact tolerance below 2.60 m. Reject collapsed endpoints. Use the existing 0.60 × 1.80 m capsule, eye Y 1.60 m and Z ±2.60 m sweeps. Require clear starts, clear doors and wall stops within 0.020 m of Z ± (half-thickness + radius).
- [x] Add `waistSegments(triangles)` at Y 0.97 m and `checkPaths(environment, collision, spec)` over the two world triangle lists. Require visible slice segments on both sides of the door outside its capsule radius, clipped to the wall depth plus 0.020 m. Require positive X extent in each clipped portion, excluding points and depth-only returns. Return the support result and diagnostic separately from `exports.environment.routes` and `exports.collision.routes`. Overall passage requires support and eight passing routes.
- [x] Rerun `node --test test/paths.test.js test/evaluate.test.js && npm run build && npm run test:orc`. Require unchanged public verdicts, workflow recovery and independent route failures.

### Task 2: Admit and fingerprint local wall exports

**Files** — new `src/local-glb.js`, `test/local-glb.test.js`, plus `test/wall.mjs`, `src/package.js` and `test/package.test.js`.

- [x] Start with `node --test test/local-glb.test.js test/package.test.js`. Exercise exact caps and one over each, including an oversized file whose read must never start. Cover corrupt chunks, invalid indices, truncated validation, unsupported features, nonfinite transforms, empty scenes, repeated references, cycles and excessive depth. Accept indexed and unindexed triangles with ordinary transforms. Compare SHA-256 against Node crypto.
- [x] Implement `readWall(file)` for a File or named example File. Check size before reading. Inspect GLB 2 framing, JSON and the embedded BIN before validator or loader work. Require one static scene, backed accessors and triangle primitives. Reject external and data URIs, images, textures, extensions, sparse data, animations, skins, morphs and other primitive modes. Identify the offending feature and how to re-export.
- [x] Bound work before decoding. Check declared ranges against actual bytes, cap node depth at 64 and nodes at 1,024, reject repeated node traversal and count each mesh use. Cap expanded POSITION counts at 60,000 alongside 20,000 triangles. Limit summed declared accessor counts to 500,000 and total buffer view bytes to 8 MiB, including aliased byte ranges. Allow ordinary normal and UV data. Reject invalid or unreasonable coordinates before the sweep. Document these pilot limits.
- [x] Use the named `validateBytes` export from `gltf-validator`. Set maxIssues to 100. Reject errors and truncated issues. Keep GLTFLoader URL denial, extract finite world vertices and require nonempty triangles. Return triangles, source filename and hex SHA-256 of the original bytes via Web Crypto. Release parsed objects and retain no file contents in the report.
- [x] Inline `gltf-validator/LICENSE` and `gltf-validator/NOTICES` alongside the Three.js licence. Rerun `node --test test/local-glb.test.js test/package.test.js && npm run build`. Require rejection before unsafe loads, correct hashes and intact portable packaging.

### Task 3: Replay a freshly checked example in the walkthrough

**Files** — `viewer/index.html`, `viewer/style.css`, `viewer/main.js`, `viewer/structure.js`, `viewer/evidence.js`, new `viewer/pilot.js`, `test/browser.mjs`.

- [x] Start with a failing `npm run build && npm run test:browser` check in the copied offline HTML. Enter from each scene, verify the sealed door and visible overlay, swap the collider and verify the replay. Compare downloaded hashes, route identities, outcomes and stop coordinates to Node within 0.00001 m. Require unchanged visible hash, coordinates, direction and probe through the swap.
- [x] Keep Fern House first. Add **Check your own doorway** beside **Inspect evidence**, wrapping below the title on narrow screens. Enter with the selected scene’s sealed pair labelled as an injected fault, defaulting to the door. Use fixture coordinates, including 3, 4, 3 and 0.24 m for the centred scene. Run both embedded files through `readWall` and `checkPaths`. Play the blocked walk. **Use repaired collider** replaces only the collider and checks and replays the same route.
- [x] Reuse walk controls, camera, striped overlay and plan. Flatten the measured triangles per export into double-sided geometry with neutral stone, simple lights and a reference grid. Remove conservatory dressing in this mode. Fit both meshes and probe endpoints, including negative X. Label the waist-height slice and mark the capsule centre at first stop. Keep collider playback tied to its measured endpoint. Derive status from both results so incorrect stops never get called expected.
- [x] Show both selected-path results and a separate overall verdict. List eight checks with export, direction, expected and observed passage, first stop and diagnostics. Distinguish blocked door in either or both exports, missing wall, wrong contact depth with expected and measured Z, and missing visible support. Download JSON with these checks, coordinates, tolerances, capsule, sources, hashes and overall verdict. Keep public dimensions, reduction and orchestration receipts exclusive to the walkthrough.
- [x] Restore the original scene, variant, route, direction, overlay and evidence with **Back to walkthrough**. Rerun `npm run build && npm run test:browser`. Require fresh hashing and validation in Chromium under `file://`, no requests or browser errors and intact walkthrough checks.

### Task 4: Replace either file and verify the artist workflow

**Files** — `viewer/index.html`, `viewer/style.css`, `viewer/main.js`, `viewer/pilot.js`, `viewer/structure.js`, `test/browser.mjs`, `test/wall.mjs`, `README.md` and `examples/orchestration.md`.

- [x] Start with `npm run build && npm run test:browser`. Feed all six public GLB pairs through the file pickers and repeat the Node comparisons from Task 3. Use independent transformed negative-X exports, replace just the faulty file under the same name and require the corrected hash and verdict. Check an open wall, wrong depth, unsupported opening and a passing selected path with a failing overall result.
- [x] Replace build controls in this mode with **Visible wall GLB**, **Collision GLB**, labelled door X, solid wall X, wall centre Z and thickness fields in metres, and **Check paths**. Show export assumptions, limits and local processing before selection. Keep File objects in memory and read on explicit check. Use step="any" and valueAsNumber for metre fields. Preserve the other source and coordinates on replacement. Show both source labels, hide the sample swap after any local selection and offer **Reset to example**.
- [x] Allow same-name reselection. On file or field edits cancel motion, invalidate verdicts and downloads immediately and preview valid probes on the plan. Reuse the generation guard for asynchronous success and error paths, reset and exit. Dispose replaced or superseded geometry. Render filenames and actionable file or field errors as text. Test hostile filenames, invalid, oversized and URI-bearing files, delayed reads overtaken by edits and exit mid-walk.
- [x] Exercise keyboard focus, live feedback, reduced motion, mobile layout and no WebGL. Require a usable plan, all results and download without 3D. Inspect desktop and mobile captures for clipping and misleading stops. Document the sealed-to-repaired demonstration, local export recipe, sample coordinates, pilot limits and the two-path scope of a pass.
- [x] Run `npm test && npm run build && npm run test:browser && npm run test:orc`. Inspect the diff and ignored outputs. Require the original walkthrough and workflow checks to pass alongside the local checks with no outbound traffic.

## Verification

A clean git archive, network disabled, Node 20.19.4 and Chromium 159 reproduced the ordinary HTML byte for byte. All 32 Node tests, portable browser check and standalone orchestration checks passed. The browser validated the six public pairs through the file pickers, same-name replacements, delayed reads, keyboard replay, mobile layout and the plan and download without WebGL. Independent checks matched all 48 public routes, 20 first contacts, 18 exported GLBs and five CLI attempts, including retention of the completed sibling across a failed handoff and resume.

An additional local probe used a Blender wall made from three boxes with bevels, a 36-triangle proxy, door X −1.7, solid wall X −0.2, wall centre Z 0.7 and thickness 0.28 m. A 1 mm thick latch starting 0.24 m off centre at height 0.90 m stopped the capsule at Z 0.5195 m forward and 0.8805 m reverse. Replacing only the collider with the proxy passed. Removing the right pier or shifting the collider by 0.125 m failed. All 32 routes across these four pairs matched the Node reference in offline Chromium on desktop, at phone width and without WebGL. These are controlled checks on two paths. Other engines and user environments remain unverified.

A separate adapter check covered 138 validator-accepted POSITION layouts with varying strides, offsets and partial final padding. All 138 produced the original positions and file hash. Review also isolated a different layout where the first element crosses a stride boundary, such as a 12-byte position at offset 8 with stride 16. The follow-up read all 84 validator-accepted layouts that cross a stride boundary and all 138 original layouts with exact positions and SHA-256 hashes.

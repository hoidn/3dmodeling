# Recorded doorway workflow implementation plan

> Use `superpowers:subagent-driven-development` to implement the tasks in order.

**Goal** — Share one offline file that shows why a doorway failed, what the scripted rebuild changed and which parallel check ran again after resume.

**Architecture** — Package a second copy of the pilot viewer inside each verified CLI run. Match the observed reports against a fresh six-case build before embedding a small receipt. This repeats six builds and limits the demonstration to those fixtures.

**Scope** — Extend the [doorway proof](2026-12-18-doorway-proof.md) after the local pilot. Keep the [two command workflows](../../examples/orchestration.md#reproduce-the-failure-and-replay) unchanged. A copy records observations without authenticating its contents. Leave agent comparisons and unseen scenes open.

## Global Constraints

- Run from the repository root with Node 20.19.4 and existing pins. Keep generated files in ignored `runs/`. No network, providers or credentials.
- Keep the ordinary build and browser check independent of the CLI, Blender and hardware acceleration. Use the installed CLI for `test:orc` and supplied `CHROMIUM_PATH` for browser runs.
- Use current CLI observations. Never discover a latest run or accept a trace path. Keep user models, filenames and local checks out of the receipt.

## Review Focus

- A complete negative measurement can trigger repair. A missing field has no passage verdict.
- A changed sibling digest, run ID or mesh must prevent publication.
- A visitor switching to a missing wall or local file must know which evidence applies.

### Task 1: Package verified workflow observations

**Files** — `test/orchestration.mjs`, `src/package.js`, `test/package.test.js`.

- [x] Start with `node --test test/package.test.js` and `npm run test:orc`. Require no receipt in ordinary data and a new `index.html` in the CLI run. Compare its parsed receipt to the actual four CLI snapshots. Assert exact keys at every level. Mutate a recovery ID, remove or change the committed digest and alter a mesh hash individually. Require rejection before publishing.
- [x] Return snapshots and verified reports from `repair(root)` and `recovery(root)`. Use repair identities for initial and rebuilt. Match recovery by workspace and identity. In `test/orchestration.mjs`, implement `makeReceipt(repair, recovery, manifest)`. Require distinct alphanumeric and hyphenated run IDs, the SHA-256 of workflows/doorway.orc as the workflow checksum in all four snapshots, the same recovery ID and an unchanged SHA-256 centered result digest through witness, failure and resume. Verify the rejected bundle lacks only `door_open`. Compare the remaining fields to the report without inserting a substitute verdict.
- [x] Call `buildProof(join(root, 'proof'))` after the CLI checks. Deep-compare the four committed reports including hashes to the corresponding fixture and variant. Require equal centered visible hashes and distinct collider hashes across repair.
- [x] Project only checksum, both run IDs, ordered repair fixture, variant and verdict pairs, observed omitted field and recovery rows with fixture, before and after status and attempt, plus both centered digests. Exclude raw reports, paths, logs and arguments. Add optional `receipt` to `packageViewer(proof, output, receipt)` through the existing escaped JSON and atomic write. Rerun both checks and print `Open runs/doorway/orc-<unique>/index.html`.

### Task 2: Explain and replay both runs offline

**Files** — `viewer/index.html`, `viewer/main.js`, `viewer/evidence.js`, `viewer/style.css`, `test/browser.mjs`, `test/orchestration.mjs`, `README.md`, `examples/orchestration.md`.

- [x] Start with `npm run test:browser -- --workflow`. In this mode import the CLI harness and copy only its exported `viewerPath` into the existing offline browser check. At desktop and phone widths require keyboard access, readable IDs, correct downloaded JSON, fixed attribution after selecting Missing wall and the offset scene. Keep workflow evidence, actions and receipt downloads out of local mode, including local results JSON. Verify restoration on exit.
- [x] With a receipt, relabel the masthead **View workflow**. Place **Recorded .orc runs · two injected faults** inside the disclosure before `#evidence-body`. Label selected geometry separately. Use textContent and the existing download helper. Identify these as recorded public fixture commands. Show both run IDs and link the centered sealed and clean outcomes to their existing measured paths. Explain the unchanged visible mesh, changed collider and solid wall after one scripted rebuild.
- [x] Explain the separate clean parallel run and deliberate offset omission after centered committed. Show centered passed on 1 and kept 1, offset rejected on 1 and passed on 2. State that the harness resumed the same run. Keep the missing-wall control separate.
- [x] Document copying only the printed HTML, keeping raw evidence private and following Walk through → Show collision → Repaired → View workflow. Run `npm test && npm run build && npm run test:browser && npm run test:browser -- --workflow`. Inspect both widths and confirm the ordinary file retains its original link and no receipt.

### Task 3: Reproduce optional measurements separately

**Files** — new `test/silhouette.py`, `test/frames.mjs`, `examples/orchestration.md`, `viewer/evidence.js`.

- [x] Start with assertions for 12 export comparisons, the expected fault pattern, three complete timed passes per mesh and rejection of software rendering. Run `npm run build` and the commands below. Read only the ordinary HTML’s embedded public cases. Verify input hashes and save JSON in fresh directories under `runs/doorway/`.
- [x] Run `blender --background --factory-startup --disable-autoexec --offline-mode --python-exit-code 1 -P test/silhouette.py` with Blender 5.2. Import decoded temporary GLBs. Ray-test world triangles with Blender BVH at 512 × 320 pixel centers, vertical FOV 79°, eye 1.60 m, X offsets 0 and +1.10 m from each door, facing the wall from Z ±2.60 m. Reject if any of four binary geometry masks differs by over 0.1% of all 512 × 320 pixels from its same-fixture dense reference. Exclude shading and textures. Require clean passes, sealed collision failures only and both missing exports failing per fixture.
- [x] Run `node test/frames.mjs` with supplied headless Chromium and verified hardware WebGL 2. Record renderer, browser, viewport 1440 × 900, DPR 1 and actual buffer. Request ANGLE Vulkan and fail on unknown or software renderers. In a private temporary copy swap only the centered clean visible asset for dense. For each version use `doorway.setPose` at 181 evenly spaced forward positions from Z 0.4 to 5.6 m, X 3, Y 1.6. Warm up once then record three passes of animation frame intervals, raw samples and nearest-rank p50 and p95. Use 180 animation intervals between 181 poses and require identical drawing buffers for both variants. Include the plan update. Report refresh-paced animation intervals independently of GPU execution time. Count WebGL draws and submitted triangles at start, middle and end separately after timing. Keep screenshots out of timing.
- [x] Document commands, measured controls and limits. Record fresh results in the plan with device, renderer and buffer size. Refresh pacing limits interpretation. Claim no speedup. Mark optional checks as separate in the viewer. Recheck `npm test && npm run build && npm run test:browser` without Blender or GPU access.

## Verification

### What the visitor can verify

A clean checkout built with Node 20.19.4, Chromium 159.0.8154.6 and the [documented CLI revision](../../examples/orchestration.md#run-the-orchestration-checks) passed all 34 Node tests and both offline browser checks. The ordinary build and the CLI build contained identical geometry and reports. The ordinary edition had no receipt. Reconstructing the recorded edition’s receipt from all four CLI reports reproduced each field. Both editions worked as moved files, including the plan and local results without WebGL.

- The complete sealed result triggered one scripted rebuild. The centered visible GLB was unchanged. The collider changed and the adjacent wall remained solid. Keyboard replay stopped at Z 2.675 m for the sealed path and reached Z 5.600 m after repair.
- In a separate parallel run the offset command deliberately omitted `door_open`. Its first attempt supplied no usable passage verdict. The same run resumed and accepted attempt 2. The centered item kept attempt 1 and its result digest. All 15 GLBs across the five command attempts matched their standalone cases.
- The harness rejected a changed run ID, a missing or altered retained digest, a changed mesh hash and an ambiguous run directory. A recorded file is an unsigned account of these two public command runs. Raw traces stay in the run directory. No model calls or priced experiment tokens were used.

A second run using agent-orchestration `28a0fb264` from a folder named `Fern House – QA` matched the documented revision. Across three recordings, only run IDs and path-dependent result digests differed. The same desktop and phone assertions passed. A disposable copy that left the overlay off on the second replay triggered the intended assertion.

### Geometry and frame measurements

[Reproduction commands](../../examples/orchestration.md#run-the-optional-geometry-and-frame-checks) use the ordinary build. In the network-isolated run at `c20f118` its HTML SHA-256 was `d4913ce9c46cd7659dd4717b04c2f8f9ce7ca05b8cffd368460156a0e7cbc28e`.

Blender 5.2.0 LTS compared 48 geometry masks against the two dense fixtures. At 512 × 320, all 16 clean comparisons matched pixel for pixel. The sealed collider changed 10,041–13,948 pixels across the eight affected views. The missing wall changed 84,853–122,408 pixels per view in both exports. Each injected failure exceeded the 0.1% threshold. These four views per fixture cover silhouettes only.

Chromium used WebGL 2 through ANGLE Vulkan 1.4.351 on one NVIDIA GeForce RTX 5080. Both copies used a 1440 × 900 viewport, DPR 1 and a 982 × 593 drawing buffer. After a warmup each mesh ran three forward passes of 181 poses and 180 intervals each. The probe rejected a run without a GPU.

| Visible mesh | Median per pass (ms) | p95 per pass (ms) | Draw calls at start, middle, end | Submitted triangles at start, middle, end |
| --- | --- | --- | --- | --- |
| Dense | 16.7 / 16.7 / 16.7 | 16.8 / 16.7 / 16.7 | 66 / 33 / 19 | 341,376 / 338,604 / 333,072 |
| Simplified | 16.7 / 16.7 / 16.7 | 16.8 / 16.7 / 16.8 | 66 / 33 / 19 | 298,368 / 295,596 / 290,064 |

The structural mesh shrank by 88.9%. Across the dressed scene, each sampled pose submitted 43,008 fewer triangles, a 12.6% reduction at the start. Draw calls stayed the same. The animation intervals reflect refresh pacing and viewer work. These results establish no frame-rate advantage. GPU execution time, other devices, unseen inputs and comparisons with coding agents remain unmeasured.

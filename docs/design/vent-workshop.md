# The vent workshop

**Product design** · [Conservatory brief](../../workflows/02-exaro.md) · [Asset contract](../../templates/brief.md) · [Review record](../../templates/review.md)

A roof vent looks right shut. It looks right fully open. **Can the handle get there?** Turn the shaft and the crank runs into a mounting stud. Watch ORC send the exported model through two inspections, commission a new arm, then give the result to the same inspectors. Take home the working animated model and a receipt for that exact file.

## Why lead with the vent

A visitor should understand the collision in seconds, an artist should want the asset, and an engineer should be able to change the problem. The useful product claim is narrow. A workflow can turn a measurable defect into a constrained change and withhold delivery when the change fails. Every pass and every hold must have evidence a visitor can inspect.

The [doorway](../../examples/orchestration.md) makes an invisible collider visible. Its scripted repair already knows the clean replacement. The [carved fern](../../workflows/03-generated.md) invites close inspection but its visual quality needs judgement and the generation exercise needs model weights. The vent makes a bad part unmistakable in motion. Which replacement works depends on measurements supplied at launch.

Adopt the guide's assembly and measurements. Generate original geometry in pinned local Three.js, keeping the editable brief and construction code as source. The guide's Exaro exercise remains available separately. Keep the existing doorway commands, exports, viewer and static wall importer intact. This is a digital asset exercise. It makes no claims about load capacity, manufacturing, installation safety, reconstruction from photographs or relative agent performance.

## What the visitor sees

Open one movable HTML file. An oblique studio view catches morning light across bevelled bottle-green iron, rubbed bronze fittings, a turned grip and pale glass. Broad highlights trace the moving sash. Repeating roof ribs, leaf shadows and a few out-of-focus fronds give scale behind it. Keep the silhouette against daylight. Spend geometry on hinge knuckles, lips, corners and the crank's continuous curve. Use material roughness and restrained vertex colour for wear. The downloadable asset carries its own finish. Scenery and site hardware belong to the exhibit.

| Moment | Composition and action | Visible evidence |
| --- | --- | --- |
| First look | The whole vent and a large aligned end view of the handle at first contact. Outline the same two fixed studs in both. | **Crank hits the roof mount**. A compact strip shows Build → Fit and Motion in parallel → Repair → Recheck → Release. Mark it as a recording. |
| Try the turn | Replay from closed, stopping at measured contact. Scrub through the blocked arc as a labelled interference inspection. | Mark contact on the metal, with an angle cursor crossing a clearance plot. Show the 3 mm line separately from physical contact. |
| Compare arms | Switch stock and revised at the identical pose, lens and scale. Keep the old outline available. Play the whole repaired opening and return. | Only the crank changes shape. The gap stays visible beside the nearest stud. The lower rail rises 400 mm. |
| Inspect ORC | Select a step to expose its actual source, result, attempt, measurement and file digest. | Trace the rejected file into repair and both checks back to the selected export. No invented command for a pure conditional. |
| Take it away | Offer the released GLB and its receipt. Switch installations to see a straight pass and a hold. | Keep the current run and outcome beside the downloads. A hold explains the limit and offers its receipt alone. |

Start about 32° from +X toward downslope and 34° above the roof. Widen framing to prevent clipping. Keep a synchronised side elevation of the grip and both studs visible throughout. Use one labelled angle control, play/pause, direct pose buttons and a camera reset. Pause on a selection change, cancel stale loads and update evidence, pose and downloads together. On a phone stack the detail immediately under the wide view, ahead of the trace. Keep labels outside the mechanism. Provide keyboard operation, visible focus, text and patterned contact markers, touch-sized controls and reduced-motion jumps. Without WebGL 2 retain the measured end projection, pose controls, results, source and eligible downloads. No fake progress, live execution, upload or server.

## What stays fixed

Use metres in a self-contained GLB 2. Place the origin at the hinge midpoint. Orient +X along the shaft toward the crank, −Z downslope and +Y normal to the closed roof plane. Positive opening rotates about +X. The fixed frame measures 1,200 × 900 mm. A single shaft carries sash, glazing, lower rail and outboard crank together. Name each part and give it a stable parent. The frame and bearings remain stationary. Bake one rotation clip from 0° to 30° and back, with linear quaternion interpolation and no other animated channels. The lower rail's measured centre starts 800 mm downslope at shaft height. Its normal lift must match `800 sin θ` within 2 mm at 0°, 15° and 30° on both legs.

Use a rigid round arm of radius 8 mm. Fix its centreline in the stock crank's outboard plane `X = X_crank`. In rotating coordinates `s` runs along the straight stock arm and `h` toward opening. The shaft and grip centres remain at (0, 0) and (320, 0) mm. Only the arm centreline between them may change. It must be continuous, monotone in `s`, rounded at turns and free of self-intersections, with both ends attached to the stock hub and grip. The blank limit applies to the centreline `|h|` at every point. The round section extends beyond it by up to 8 mm.

Two site studs of diameter 20 mm run parallel to X. Fix their axial span to enclose the whole outboard hub, arm and grip, with the stationary frame, bearings and inboard moving parts outside that span. Show the studs anchored to a stationary roof bracket clear of the moving assembly. The bracket and studs belong to the exhibit. Locate the stud centres in polar coordinates in the closed plane, measured from the shaft toward opening. Require at least 3 mm surface separation throughout travel. The fixed axial span and rigid shaft make a continuous planar check possible. Vents with staggered mounts or a linked crank would need a different clearance model.

| Installation | First stud | Second stud | Centreline blank limit | Expected consequence |
| --- | --- | --- | --- | --- |
| Twin mounts | 120 mm, +13° | 215 mm, +23° | 53 mm | Repair and recheck |
| Clear mounts | 120 mm, −15° | 215 mm, +40° | 53 mm | Release stock |
| Narrow blank | 120 mm, +13° | 215 mm, +23° | 40 mm | Hold |

Treat these rows as acceptance examples. The editable JSON brief supplies only the two mount positions and blank limit, as integers in millimetres and degrees. Support radii 90–250 mm, angles −20° to +45° and blank limits 20–60 mm. Reject extra fields, nonfinite or out-of-range values, overlapping studs and placements outside the supported mounting region before launch. Keep identifiers, route points, verdicts and repair hints out of inputs. Start all three runs with identical straight stock bytes.

## Why the repair is feasible

In the arm's coordinates a stud at radius r traces the arc from its mounting angle φ to φ − 30°. A centreline must clear that arc by 8 + 10 + 3 = 21 mm. For ideal round stock, the smallest gaps at closed and open are respectively 8.99 and 8.20 mm. The first stud touches it at `13° − asin(18/120) ≈ 4.37°`. At 13° and 23° respectively the stud centres cross the stock centreline.

The first arc reaches h = −35.08 mm, closing the lower escape within a ±53 mm blank. The arm must pass above its +26.99 mm end. The second arc extends up to +84.01 mm, forcing passage below its −26.20 mm end. A ±40 mm blank closes both escapes at the first stud.

For a paper feasibility check only, join (0, 0), (92, 52), (134, 52), (196, −52), (230, −52), (320, 0) in millimetres. The near horizontal sections clear their arcs by at least 25.00 and 25.79 mm centre to centre. The opposite sections are over 60 mm away along s. For the diagonal, projection onto its normal (104, 62) increases with polar angle throughout both arcs. The closest supporting-line distances occur at +13° and −7°, exceeding 27 and 28 mm. The outer ramps are over 22 mm away by horizontal separation except the last ramp against stud two, whose supporting line stays over 30 mm away. Rounding with a 12 mm centreline radius trims under 2 mm perpendicular to each adjoining segment at the bisector of the sharpest turn. This leaves room for discretisation. **Never ship these points as a route, seed or fallback.**

Search a finite grid of increasing s and bounded h. Use a directed graph with a length cost on each segment. Reject entire edges that enter an inverse-rotated stud envelope inflated by 21 mm plus rounding and sampling allowances. Choose the shortest surviving path with deterministic tie breaks. Simplify visible straight spans, round turns and check again. Bound grid size, candidate count and rounding attempts explicitly. Retain search settings, explored count, winning centreline and distance margins or exhaustion. A failed search means no route found within those limits. It cannot establish impossibility in general.

## Two inspections of the bytes

Both inspectors reopen the same hashed export independently. They receive the immutable brief and artifact references. Neither imports the generator or router, accepts precomputed clearances or measures a viewer proxy. Permit only the declared self-contained animated triangle format. Fail closed on incomplete geometry, nonfinite transforms or unexpected animation.

**Fit** verifies the premises of the clearance certificate from the decoded GLB. Check the fixed pivot, the sole +X shaft rotation over the prescribed stroke, the monotone interpolation on each leg, and rigid attachment of the hub, arm and grip. Check that their full geometry lies within the stud span and that the rest of the vent lies outside its interior. Include any shared shaft end face at a stud end in the projection. A failed premise withholds the certificate. Project the hub, arm and grip triangles onto the crank plane. Keep their interiors and any degenerate projections as line segments or points. Define the signed gap as the shortest distance from the stud centre to this union, less the 10 mm stud radius.

Require a continuous lower bound. Inverse-rotate each stud through the verified stroke. Between angular samples separated by Δ radians, distance can decrease from the nearer sample by at most `2r sin(Δ/4)`. Subtract this allowance and a documented numerical tolerance. A 0.25° grid at r = 215 mm costs 0.47 mm of margin. Refine uncertain intervals to a fixed limit. Pass only when the lower bound is at least 3 mm across the stroke. A measured margin violation requires a sampled upper bound below 3 mm. Certified contact requires a sampled upper bound at or below zero. An interval that still straddles zero at the refinement limit has unresolved contact, including possible tangency. Report unresolved margin separately when the evidence establishes neither a pass nor a violation. Record the stud, angle, closest point, signed gap and bounds. Mark a bracket as first contact only after certifying positive clearance on the earlier travel outside the bracket, to the stated angular precision. Otherwise show the contact witness and the earlier uncertainty.

**Motion and quality** requires zero local glTF Validator errors, records warnings, and counts at most 15,000 stored triangles per module with instances reported separately. Inspect decoded hierarchy, materials, topology, bearing positions, frame dimensions, pivot, shaft keys, grip and rail geometry. Measure the actual rail through the clip. Verify stationary parts and rigid attachments, including the return. Check moving against fixed parts every 5°, listing allowed contacts such as the closed seat and bearing journals explicitly. This sampled inspection covers the vent's internal motion. Fit certifies site clearance over the full stroke.

Recover the arm centreline from successive cross-sections of the decoded triangle mesh. Require one continuous tube attached at both stock terminals, with a round 8 mm section within 0.15 mm of radial tessellation error, including between section vertices. Check the whole decoded centreline for planarity within 0.10 mm of `X_crank`, monotone `s`, `0 ≤ s ≤ 320 mm`, the brief's `|h|` bound, and self-intersection. Compare a revision's decoded centreline with the selected rounded route to within 0.10 mm in both directions, including between stations. Compare decoded non-arm geometry, materials, transforms and animation with stock after revision. Renaming, omitting or detaching a witness fails.

## One executable decision

`npm run showcase` records the three installations in sequential runs. `npm run showcase -- --brief <file>` records one edited installation. Use the [existing local CLI selection](../../examples/orchestration.md#run-the-orchestration-checks) and pinned Node dependencies. Require no network, credentials, service, model or Blender at build or playback after setup.

Each run executes the same Workflow Lisp 2.40 entry `vent::build`. The launcher validates and binds the brief by value, allocates private state under ignored `runs/` and precreates distinct check directories for stock and revision. Declare command scripts, imported sources and package metadata in the command manifest closure. Use absolute script paths, typed command input documents and the runtime's output bundle target. Resolve files against the correct outer root. Give every invocation a fresh attempt directory. Separate working directories provide write separation on a trusted machine, without sandboxing.

1. ORC orders a stock export. Its typed result identifies the brief, recipe and GLB by digest and gives private artifact references.
2. A reusable inspection procedure runs a fixed pair via `list/map-effect` with `:max 2 :parallel 2` and separate workspaces. Each typed result identifies inspector, input hashes, pass flag, reason and measurement reference with digest. Require exactly one matching result per role. Use pure `list/map` predicates with `list/any` for presence and `list/all` for agreement.
3. ORC branches over those values. Only a measured stock clearance violation with motion and quality passing can request one repair. Bind the router's typed route or exhaustion to the immutable brief, stock GLB digest and failed fit measurement digest. The revised exporter and both inspectors receive that same lineage and the selected route digest. They verify those hashes against the referenced bytes. The original builder exports the selected route, then the same inspection procedure checks the revised GLB. Motion and quality verifies the decoded centreline against the bound route. Require the revision and both inspection results to identify the same lineage before release.
4. Return the checked history and a typed release identifying the selected hash, or a hold with a reason. JavaScript implements individual tools, verifies the recording and displays it. It cannot select a replacement, initiate another pass or promote a hold.

| Observation | Consequence |
| --- | --- |
| Both stock checks pass | Release stock directly |
| Unresolved clearance margin, valid quality rejection, exhausted route or either revised check fails | Hold with evidence, no release |
| Missing field, broken tool, unexpected identity or unreadable evidence | Operational failure, no publication |
| Changed or substituted bytes anywhere in the recording | Refuse publication and preserve earlier output |

A complete negative measurement is a successful command. An incomplete bundle fails even on exit zero. Preserve the failed attempt. Resume the unchanged run using its original state directory. ORC reuses committed work and retries missing work. Revalidate artifact hashes before consumption because filesystem writes survive failure. Changed briefs start fresh runs.

## A recording worth sharing

ORC's checked program and memo own execution. After `orchestrator report --format json` has successfully read the expected completed run, match the launch compilation's `program_digest` against the checked private `run.json` header. Reject a report with rebased program lineage. Check exact source bytes and declared tool closure hashes separately against the launch record. [Run state contract](https://github.com/hoidn/agent-orchestration/blob/a38862e57189b3391542295fe25f39e7703dab4e/specs/state.md#evaluated-execution-persistence-profile-target-235)

Use the fresh report to verify bound inputs, typed results and returned decision, command boundary names, workspaces and latest attempt ordinals. Match each committed typed result to its original bundle bytes and digest. Confine references to their expected directories, reject escaping links, rehash artifacts and repeat the measurements on the bytes being packaged. Reject disagreements with the recorded outcome. The report omits the ordinary run's program digest, evaluated argv and earlier attempts. Preserve pre-resume report snapshots only for the recovery demonstration, where they show the failed attempt and the committed sibling before retry.

Project an unsigned JSON receipt from an explicit field list. Include version, run ID, public brief, exact ORC source, checked program digest, tool revisions, source and artifact SHA-256 hashes, latest attempt ordinals, measured values and bounds, route or exhaustion, decision and released digest if applicable. Exclude local paths, environment, raw state, logs and arbitrary diagnostic text. Follow the [single-file packaging pattern](../../src/package.js) for escaped data, bundled code, licences, digest-keyed assets and atomic publication. Verify the downloaded GLB against the receipt. Inspection geometry in the HTML is extractable. A hold withholds endorsement. Verification at packaging cannot authenticate a subsequently altered HTML file.

## Evidence required for acceptance

The parallel contract, two-batch fixture and doorway CLI proof support the individual mechanisms. An open prerequisite is a real CLI proof that the same reusable inspection procedure can run both parallel batches with typed input documents and resume after a failed item in the second batch. [Parallel contract](https://github.com/hoidn/agent-orchestration/blob/a38862e57189b3391542295fe25f39e7703dab4e/docs/lisp_workflow_drafting_guide.md#173-parallel-map-target-237) · [Two-batch fixture](https://github.com/hoidn/agent-orchestration/blob/a38862e57189b3391542295fe25f39e7703dab4e/tests/test_workflow_host_input_e2e.py#L461) · [Doorway CLI proof](../../test/orchestration.mjs)

- From a clean offline checkout with dependencies installed, compile and execute all three briefs and a new perturbed mounting through the real CLI. Show changed interference and a derived route. Repeat identical inputs and compare GLB bytes and measurements, excluding run metadata.
- Exercise grazing, a strike between sample poses, missing parts, an altered pivot, a displaced grip, a changed return, excess triangles and a still-failing revision. Reject a thinned arm, an axially displaced arm, a severed arm and a decoded centreline outside the blank.
- Break one second-batch inspection bundle in a test only. Capture the rejected attempt and committed sibling before resume. Show that the sibling kept its ordinal and digest and only the failed inspector retried. Reject substituted routes, evidence from a different brief, rebased runs, and swapped source, decisions or GLBs.
- Independently import stock and release into clean offline Blender scenes. Check scale with a metre cube, hierarchy, triangle counts, animation, lift and stud clearance. Compare matched side and crank captures at 0°, 15° and 30° in flat grey at 1,600 × 900. Review shaded silhouette, reverse, contact and moving glass. Keep unmeasured performance pending.
- Move only the HTML. Test desktop and phone Chromium offline, rapid switching, keyboard, reduced motion, WebGL loss, downloads and privacy. Inspect actual frames. Preserve the doorway regression checks and document reproduction, limits and recovery in the README.

Revisit the design if the search needs fixture-specific hints, the verifier cannot distinguish an altered export, or the collision needs narration to locate. Keep unsupported claims out of the exhibit.

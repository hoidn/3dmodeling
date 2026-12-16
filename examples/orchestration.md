# Developing the scene compiler with agent-orchestration

[Project overview](../README.md) · [Compiler design](../workflows/04-scene-compiler.md) · [Review record](../templates/review.md)

**Proposed experiment.** Can [agent-orchestration](https://github.com/hoidn/agent-orchestration) help coding agents simplify a room while preserving its shape and the paths a visitor can walk? The first deliverable is a change to the compiler that anyone can test on a new mesh. The workflow, fixtures and results still need to be built.

Agents write and revise code during development. Once a revision is selected, run its executable on new inputs without the orchestrator, agents, model weights, credentials, MCP servers or outbound network access.

## The doorway test

Start with a dense, uneven mesh of the [conservatory](compiler.md#layout-manifest). Keep an accurate reference model and save the camera route. Place the first doorway at `x = 3 m` on the wall at `z = 3 m`. Make the opening 0.90 m wide and leave solid wall at `x = 4 m`. Reserve a second mesh with different dimensions and an off-center door for final evaluation. Keep it inaccessible to the agents.

Before asking an agent to change anything, test the evaluator with two deliberately broken exports. Seal the door in the collision mesh alone, then try a version with the entire wall missing. The checks must catch both. Label these examples as injected faults in the demo.

| Independent check | Proposed acceptance rule |
| --- | --- |
| Door and wall | Reopen `environment.glb` and `collision.glb` independently. Sweep a 0.60 m wide, 1.80 m tall capsule across the wall in both directions. It must pass at the opening and stop on the adjacent solid section in each export. |
| Dimensions | Check the jamb positions against the reference using the tolerance in the [brief](../templates/brief.md). A separate 2.00 m span must measure within 20 mm. Use each room’s own reference coordinates. |
| Appearance | Compare projected silhouettes with the reference from fixed cameras. Set a maximum mismatch before the trial. Inspect flagged [doorway frame pairs](afterlight.md#reproduce-a-doorway-blink) for culling or reflection errors. |
| Geometry and performance | For a first trial, target at least 80% fewer stored render triangles than the dense input. Report collider triangles separately. Check draw calls and p95 frame interval against the brief. |

For example, a million-triangle input gives a 200,000-triangle target. A 120,000-triangle export that blocks the door fails. A 190,000-triangle export that passes every check is eligible. These numbers illustrate the decision rule.

## How the workflow uses the evidence

1. **Freeze the task.** Pin the starting commit, mesh, tool versions, evaluator and limits. Allow both approaches to run the public checks. Run the authoritative evaluator from a separate, read-only copy against fresh exports.
2. **Try two implementations in parallel.** Give each agent its own checkout. One can constrain simplification around opening boundaries. The other can fit planar patches and preserve the original geometry near the jambs. Each submits a code revision and reproduction instructions.
3. **Check the results.** A separate command measures the exports and saves dimensions, traversal results, image errors and costs. It returns a typed summary to the workflow. The orchestrator validates its structure. The evaluator determines whether the geometry passes.
4. **Repair or stop.** A well-formed report of a blocked door is useful evidence. Record it and send the failing path, overlay and measurements back to that candidate for one repair within budget. If no candidate passes, retain the previous implementation and report the failure.
5. **Select and freeze.** Choose the passing revision with the fewest stored render triangles, breaking ties by lower p95 frame interval. Freeze the code and settings before opening the hidden mesh. Run offline from an empty cache. Keep failures in the results and reserve a fresh hidden scene for any later tuning cycle.

The orchestrator already has examples of [parallel work in separate directories](https://github.com/hoidn/agent-orchestration/blob/main/workflows/examples/panel_review.orc), [candidate evaluation and bounded repair](https://github.com/hoidn/agent-orchestration/blob/main/experiments/mlevolve_pair/search_compact.orc) and [checking a code change](https://github.com/hoidn/agent-orchestration/blob/main/workflows/library/verified_iteration_drain/drain.orc). The 3D evaluator and workflow would be specific to this project.

### What the orchestrator checks

This proposed Workflow Lisp record is a fragment of the development workflow. Each Boolean for the door and wall summarizes both directions and both exports. The evaluator sets `passed` only when all required checks pass.

```lisp
(defrecord MeshCheck
  (passed Bool) (door_open Bool) (wall_solid Bool)
  (render_triangles Int) (p95_ms Float) (report_path String))
```

| Event | Expected behavior |
| --- | --- |
| A selection step reads `check.triangles` | Compilation fails before any agent runs. The declared field is `render_triangles`. |
| The evaluator omits `door_open` | The runtime refuses to commit an incomplete result. |
| The evaluator returns a complete record with `door_open` and `passed` both false | The workflow can use the committed failure report for a bounded repair. |

**Recovery demo.** Outside the quality comparison, have one retry-safe evaluator omit `door_open` on its first call. Let the other evaluation finish and commit its result. Run [`resume`](https://github.com/hoidn/agent-orchestration/blob/c19ec147259a57534e4c0550fae243d150cb6536/docs/lisp_workflow_drafting_guide.md#L3586-L3679) with unchanged code and inputs. Expect one invocation for the successful evaluator and two for the retried one. Use separate output directories for each attempt because resuming a run does not undo filesystem writes.

## Paired development record

**Primary outcome** — the fraction of paired trials in which each approach delivers a revision that passes every hidden check within budget. Count a run with no eligible revision as a failure. Decide the number of pairs in advance. A single pair illustrates the workflow but cannot establish a reliable advantage.

Give a single coding agent the same task, model, tools, starting revision, public checks, time limit and total spending cap as the whole orchestrated team. Allow it to test and revise its own code. Charge all proposals, repairs and selection calls to the team budget. Freeze both submissions before scoring either on hidden data. Follow the orchestrator’s [experiment design guidance](https://github.com/hoidn/agent-orchestration/blob/main/docs/orc_workflow_design_lessons.md#evaluating-a-workflow).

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

## What to show

Pair the browser walkthrough with a short trace linking a failing path to its report, code diff and replay. Let viewers toggle the collider. Include the workflow source, pinned revisions, public fixture, test command and paired results so someone can verify the final export without agent access. Keep raw runs under `runs/` and share only reviewed examples and redacted traces.

| Milestone | What a visitor can verify |
| --- | --- |
| Simplification | A fixed mesh gets smaller while the doorway and the wall still work. |
| Photo reconstruction | The same executable builds a [second room from new photos](../workflows/04-scene-compiler.md#acceptance-tests) offline with an empty reconstruction cache. [Calibrate with A–B and check D–E independently](compiler.md#capture-manifest). |
| Editable objects | [Move a measured sofa](furniture.md) and confirm its collider moves with it. Check whether the evidence supports a fit decision. |
| Walkthrough | Replay the [saved camera route](afterlight.md#reproduce-a-doorway-blink) and inspect visibility, reflections and frame timing across rooms. |

The first milestone tests geometry processing. A claim about reconstructing unseen rooms from photographs requires the second milestone.

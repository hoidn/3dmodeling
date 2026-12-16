# 01 · Build one walkable conservatory bay

[All workflows](../README.md) · [Asset brief](../templates/brief.md) · [Review record](../templates/review.md)

Use this route for repeated architecture and a moving camera. Build the first bay in plain gray. Walk under its arch, look back, and approach the wet tile floor closely enough to see individual grout lines. That short route becomes the test for every proposed shortcut.

**Compiler handoff.** Save the bay generator, material definitions and camera route as versioned files. Give the [scene compiler](04-scene-compiler.md) a callable generator with dimensions and a seed. New builds can reuse it with no Codex session.

## Prepare the viewer

Use a browser with WebGL 2, a local Node.js project, Three.js and Playwright with Chromium. Start in a fresh local folder under `runs/` or an existing viewer project. In a fresh project, ask Codex to set up a minimal Vite page, install the dependencies and keep the lockfile. Run the dev server on loopback. Check that Playwright can load the page, capture a frame and report a rendering error if WebGL is unavailable. This route needs no modeling MCP.

Record the GPU, browser, drawing buffer size and device pixel ratio. Keep the camera field of view, exposure, lights and random seed fixed. Disable film grain, wind and automatic exposure for comparison captures. Save those settings alongside the generator.

## Build the baseline

1. **Define a module.** Start with one bay 3 m long and 6 m wide, with a 4 m ridge. Use Y up and repeat along Z. Expose length, span, arch profile, pane count and weathering seed as parameters. Name the frame, glazing, floor and trim groups. Leave a 1.20 × 0.90 m opening for the [vent](02-exaro.md) in one roof panel and mark a gatepost anchor for the [finial](03-generated.md).
2. **Test the joins.** Place three bays. Give each shared post one owner and cap only the exposed ends. Inspect a cutaway, a reverse view and an unlit wireframe. Walk both directions across each join. Fix duplicates in the generator so they stay fixed when the bay count changes.
3. **Record three views.** Save a wide entrance view, a close grazing view along the floor and a reverse view through a glazed door. Store camera position, target and projection data. Add a repeatable ten-second route connecting them. Capture the first acceptable version before optimizing.

## Spend geometry where it shows

| Experiment | Change only this | Reject the change if |
| --- | --- | --- |
| Floor and panel seams | Compare shallow modeled joints with a material mask and normal map | The near view loses a visible edge or the grout moves against the floor |
| Repeated ribs | Share geometry and material with `InstancedMesh`, grouped by adjacent bays | The reverse view drops ribs or hidden sections become expensive to draw |
| Rust and staining | Use masks below fittings and drip paths beneath vents | A recognizable stain repeats down the whole aisle |
| Reflections | Compare a live reflection on wet patches with a cheaper approximation away from the path | The frame flickers or the reflection breaks while walking |

Keep real thickness around openings, broken glass edges visible in silhouette and the handrail. Instancing can cut draw calls even when the same number of triangles are drawn. Split batches spatially if an entire wing stays visible to the renderer because one rib is in view.

For small debris, compare a close view underfoot with the view across the aisle. Cull fragments that project below the chosen pixel threshold. Let only the larger pieces cast individual shadows. Walk through the transition and check that hidden batches stop submitting triangles. Repeat with reflections on, since they may show a bay outside the main view.

## Verify the result

Use [Playwright screenshots](https://playwright.dev/docs/screenshots) at the saved cameras. Run the [Afterlight doorway test](../examples/afterlight.md#reproduce-a-doorway-blink) from both sides. It compares equal camera movements across and beside a boundary. Save the failing pose and difference image. Recheck reflections from the mirrored camera as well as the player’s view.

As a trial goal, try six bays at 1,920 × 1,080 with a 95th-percentile frame interval under 20 ms on your chosen device. Use one warm-up pass and three measured walks. Compare the worst p95 of the three runs to the target. Capture screenshots in a separate run. If the target is missed, toggle shadows, glass and reflections individually before simplifying more geometry. Log the tradeoffs in the review record.

## Copy into Codex

```text
Read workflows/01-procedural.md and my completed brief. Build the
conservatory locally in Three.js. Show one gray bay first and save
three test cameras. Check joins in three bays, then benchmark six.
Replay the doorway test in both directions with fixed exposure.
Include shadow and reflection passes in frame totals.
Keep a baseline. Try at most two changes, one at a time. Compare
the same walk, screenshots, draw calls and frame times before and
after each change. Revert visible regressions. Return the local
preview, editable generator, capture script and review record.
Identify anything unmeasured. Do not publish or use paid services.
```

## Design references

[Afterlight’s author](https://developers.openai.com/blog/building-afterlight-with-astra) describes shader-based tiles, debris culling and a doorway regression test. The [HN thread](https://news.ycombinator.com/item?id=50899965) records visible defects. The conservatory and its budgets are proposals. The [Three.js instancing guide](https://threejs.org/docs/pages/InstancedMesh.html) and [renderer counters](https://threejs.org/docs/pages/WebGLRenderer.html) explain what to measure.

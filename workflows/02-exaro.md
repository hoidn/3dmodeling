# 02 · Build a working conservatory roof vent with Exaro Model

[All workflows](../README.md) · [Asset brief](../templates/brief.md) · [Review record](../templates/review.md)

Build one cast-iron roof vent for an aging botanical conservatory. A hand crank turns the hinge shaft and lifts a glazed sash. Duplicate the unit across the roof only after the first copy opens cleanly. A convincing still can hide a bad pivot.

**Compiler handoff.** Add the approved GLB, its opening dimensions and hinge metadata to a local kit. The [scene compiler](04-scene-compiler.md) can place it at an explicit matching opening and replay the animation without calling Exaro. A missing or mismatched asset should produce a diagnostic.

## What’s documented

In the [Hacker News discussion](https://news.ycombinator.com/item?id=50899945), one commenter reported using Astra with Exaro to model a horse. They gave no mesh counts, wireframes or exact Astra version. [Exaro’s documentation](https://www.exarostudio.com/docs/model) describes a Blender MCP server for building, inspecting and exporting models, with checks for floating parts, overlaps, clearance and z-fighting. The following GPT-6.3 Astra exercise is a proposed test. All asset dimensions, budgets and tolerances are suggested targets.

## Set up the connection

Exaro requires 64-bit Windows 10 or 11 and Blender 5.0 or newer. [Exaro Studio + Model](https://www.exarostudio.com/model) lists US$99.99 monthly or US$899.99 yearly as of December 2026, plus your own Codex access. Exaro runs checks and fixes on its online Build Service and retains build data for product improvement. Use references cleared for that service.

Install and activate Exaro Model through Exaro Studio. Open Blender with its add-on enabled and leave it running. In the Exaro sidebar, select **Connect your AI**, choose Codex and follow the generated configuration. In a fresh Codex session with GPT-6.3 Astra, ask it to inspect the open scene and identify the active file. Confirm the filename before editing.

## Build and verify one module

1. **Lay out the assembly.** In the brief, record a 1,200 × 900 mm outer frame and a sash hinged along its uphill edge. Model the frame, hinge bearings, shaft, crank, sash and glass as named parts. Keep the bearings fixed. Parent the crank and sash to the same shaft for a direct drive. Keyframe the shaft from 0° to 30° and back. Save the untextured assembly as `vent-source.blend`.
2. **Measure the motion.** Track a point on the sash’s lower rail, 800 mm downslope from the hinge axis and level with it in the closed roof plane. Measure its lift from that plane along the roof normal. At 0°, 15° and 30°, expect 0, 207 and 400 mm respectively, within 2 mm. The check uses `lift = 800 × sin(angle)`. Run Exaro’s overlap and clearance checks every 5°. Record intended contact at the closed seat separately.
3. **Capture a baseline.** Save a side camera and a close view of the crank. Export `vent-before.glb` with baked object animation. Import it into an empty scene and count triangles. Render all three poses in flat gray with the saved cameras and fixed lighting at 1,600 × 900.
4. **Reduce cost.** Work on a copy. Reduce radial segments on small fasteners and use fewer bevel segments on distant edges. Preserve the hinge silhouette and moving parts. Put flaking paint and rust streaks in the material. Aim for 15,000 triangles or fewer per exported module.
5. **Repeat and compare.** Export `vent-after.glb` with baked object animation. Reimport it and repeat the same measurements and views. Log both triangle counts, lift errors and remaining defects in the review record. If the pivot drifts, restore the source hierarchy and rebake transforms. If the crank clips a bearing, adjust its axial offset and retest the sweep.

## Copy into Codex

```text
Read workflows/02-exaro.md and the asset brief. Use Exaro Model MCP
in the open Blender file to build one hand-cranked roof vent. Keep
the source editable. Run one baseline and at most two revision passes.
Compare the exported GLBs using identical cameras and poses. Check
the 15,000-triangle target, lift within 2 mm and clearance every 5°.
Flag any unavailable checks as pending. Return the exports, source and
a completed review with unresolved issues. Do not purchase services
or publish anything.
```

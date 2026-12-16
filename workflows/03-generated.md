# 03 · Generate and simplify a carved stone finial with 3D Gen Studio

[All workflows](../README.md) · [Asset brief](../templates/brief.md) · [Review record](../templates/review.md)

An aging botanical conservatory needs an ornate stone fern on each gatepost. From the path, visitors should see daylight through the curled tip. Up close, they should see the veins and weathering. **Keep the curl and gaps in the mesh. Bake the shallow carving into surface maps.**

**Compiler handoff.** TRELLIS.2 performs neural inference even when run locally. Keep this exercise in asset preparation. The [scene compiler](04-scene-compiler.md) can reuse the approved meshes and maps, or apply conventional simplification and baking to a new scan. It never needs to generate another fern.

## What’s documented

This workflow pairs GPT-6.3 Astra in Codex with [3D Gen Studio](https://github.com/visualbruno/3DGenStudio) by visualbruno. An indexed comment on a [removed Reddit post](https://www.reddit.com/r/codex/comments/1y1jm0j/removed/) described queuing local image-to-3D jobs with a custom MCP server and cleaning the meshes in Blender. The choice of Studio here is a proposed adaptation.

## Prepare the local tools

1. Launch 3D Gen Studio. In Settings, point it at the running local ComfyUI instance and start the Python Mesh Tools service. Mesh Tools uses Blender’s `bpy` module. Opening Blender separately is optional.
2. Verify that a local TRELLIS.2 image-to-mesh workflow has its nodes and weights installed. Microsoft’s [reference implementation](https://github.com/microsoft/TRELLIS.2) was tested on Linux and specifies at least 24 GB of NVIDIA GPU memory. Check the requirements of your particular ComfyUI implementation.
3. Register Studio’s [built-in MCP endpoint](https://github.com/visualbruno/3DGenStudio/blob/main/docs/mcp.md) in [Codex](https://developers.openai.com/codex/mcp/). Substitute the port shown by Studio if its backend moved from 3001.

   ```sh
   codex mcp add genstudio --url http://localhost:3001/mcp
   ```

4. Ask Astra to call `list_workflows` and `inspect_workflow`. Confirm the image input, mesh output, available seed controls and local execution of every node. Stop if a dependency is missing or any node requires a hosted service. Local geometry processing still leaves Astra itself running through Codex.

## Build and inspect

1. **Choose the source.** Import an isolated three-quarter reference with a visible base, side relief and clear gaps between fronds. Record the workflow ID, model version, settings and seed if exposed. Supply the reference’s Studio asset ID to `run_workflow`. On timeout, poll `get_run_status` with the returned `promptId`.
2. **Check the shape.** Inspect the back and underside in Studio. Reject a fused curl, paper-thin sides or a duplicated base. A second attempt should address one specific defect. Preserve the raw source. Uniformly scale a working copy to 0.60 m tall and center the pivot under the flat base. Keep all derivatives aligned for baking.
3. **Repair selectively.** Run `inspect_mesh` and save its report. Use `repair_mesh` on a copy for duplicate faces, degenerate triangles or non-manifold edges. Check that the repair preserved the opening. Revert if it sealed the curl.
4. **Reduce and measure.** Use `auto_retopo_mesh` or `optimize_mesh` for the nearest level of detail (LOD0), then `generate_lods`. These are example budgets for one finial.

| Level | Triangles | Test distance | Preserve |
| --- | ---: | ---: | --- |
| LOD0 | 12,000 | 1 m | Carved edges and open curl |
| LOD1 | 4,000 | 4 m | Gaps and side profile |
| LOD2 | 1,000 | 12 m | Crown and base silhouette |

If you requested quads, check `stats.tool.quad` for a fallback to triangles. Read `stats.achieved_ratio` and `stats.seam_limited` if reduction stalls. Excessive UV seams can block simplification. Rework the UVs on a copy and bake again after any seam changes.

## Bake and verify

Check each reduced mesh for overlapping UVs. Use `auto_uv_mesh` as needed, then `bake_mesh_maps` from the aligned high-detail source to each target. Studio saves separate normal and ambient occlusion images. Attach the maps in the Mesh Editor or target engine. MCP alone cannot assign them.

Repeat `inspect_mesh`. Reimport each GLB in the target viewer or Blender. Compare the source and each level from fixed front, side and rear views at 1,600 × 900 under grazing light. If the tip disappears at a transition, increase that level’s budget or move the switch farther away. Record actual counts, seams, failed checks and screenshots in the review record.

## Copy into Codex

```text
Read workflows/03-generated.md and my brief. Use the supplied fern
reference and verified local TRELLIS.2 workflow in 3D Gen Studio.
Run at most two generations and one repair pass per candidate.
Use no external generation service or paid fallback. Stop if local
prerequisites fail. Keep the original and preserve the open curl.
Build 0.60 m copies targeting 12k, 4k and 1k triangles. Inspect each,
bake normal and AO maps, and export separate GLBs and maps. Record
measured counts, unresolved defects and any manual material setup.
Mark unverified views as pending.
```

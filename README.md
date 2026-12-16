# 3D modeling with GPT-6.3 Astra

Three candidate workflows for building a real-time botanical conservatory. Each answers a different question about the mesh. Can you change the building without rebuilding it by hand? Can a window open without its hardware clipping? Can a carved ornament keep its silhouette at a fraction of the original triangle count?

**Start with [one walkable bay](workflows/01-procedural.md)** for an [Afterlight](https://afterlight-piscine-des-ormes.openai.chatgpt.site/)-style scene. A working camera gives you a way to judge how much geometry the other assets deserve.

| What you need | Workflow and tools | First decision |
| --- | --- | --- |
| Repeated architecture and a browser preview | [01 · Procedural environment](workflows/01-procedural.md) · Codex, Three.js, Playwright | Can you replace modeled tile joints with a shader at the closest view? |
| An editable assembly with moving parts | [02 · Hand-cranked roof vent](workflows/02-exaro.md) · Blender, Exaro Model MCP | Does the exported sash actually clear the frame through its full arc? |
| An ornate object from a reference image | [03 · Carved stone finial](workflows/03-generated.md) · 3D Gen Studio MCP, ComfyUI, TRELLIS.2 | Can the reduced mesh keep the open curl visible from the path? |

**Setup costs vary.** Route 01 needs a local browser and JavaScript tooling. Route 02 needs Windows, Blender 5+ and a paid service. Route 03 needs a configured image-to-3D pipeline and a compatible GPU. Each guide includes an Astra prompt. You can use each one independently.

## Run a first trial

1. Copy the [asset brief](templates/brief.md) and [review record](templates/review.md) into a local folder such as `runs/bay-01/`. Keep raw references and exports in that folder. Git ignores `runs/`. Fill in the target viewer, hardware, closest camera, required details and time or credit limit.
2. Pick one guide and run its preflight. Only the chosen route needs to be installed. Confirm which Model Context Protocol (MCP) tools are available in Codex before sending work to them.
3. Give Astra the completed brief and the guide’s **Copy into Codex** prompt. Keep the editable source, first export and camera positions. Change one expensive detail at a time.
4. Review the exported result in the intended viewer. Put matching views side by side, record the measurements and keep the simplest version that passes the brief.

## Combine the three assets

Use meters throughout. Keep the building generator in charge of placement. Give the vent a frame-relative origin and its own hinge pivot. Put the stone ornament’s origin at its base. Check a one-meter reference cube after importing into the viewer to catch scale and axis mistakes. Test the vent animation after import, then place repeated instances of the static ornament.

A dense source mesh can stay in the authoring project. Ship only the geometry and material maps needed at each viewing distance. Measure file size, draw calls and frame time separately. Instancing a rib mesh can reduce draw calls while leaving the visible triangle count unchanged.

## Evidence and limits

These are **proposed experiments**, written in December 2026. The worked dimensions, performance budgets and pass criteria are starting values. No model outputs or benchmark results are claimed. The guides link to the build reports, community discussions and tool documentation behind each choice.

- The [Afterlight discussion on Hacker News](https://news.ycombinator.com/item?id=50899965) raised questions about hidden geometry, intersections and rendering cost. [The developer’s account](https://developers.openai.com/blog/building-afterlight-with-astra) describes how fixed views, procedural detail and replayable tests helped refine the scene.
- The [Exaro discussion](https://news.ycombinator.com/item?id=50899945) reports an attractive result. The vent exercise adds measurable checks for motion and mesh cost.
- The generated route uses [visualbruno’s 3D Gen Studio](https://github.com/visualbruno/3DGenStudio) to separate generation, inspection, repair and baking. Its MCP is distinct from the similarly named hosted 3D AI Studio service.

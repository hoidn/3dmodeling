# Asset brief

[All workflows](../README.md) · [Review record](review.md)

Copy this file into the local trial folder and replace the bracketed fields. Mark irrelevant fields N/A. The guide’s sample numbers are starting points. Decide which limits are hard requirements before generating anything.

## Intent

- **Asset and workflow** — [name, guide number, version]
- **Viewer and interaction** — [engine, device, closest view, movement or animation]
- **Must survive simplification** — [three silhouette, clearance or material details]
- **May be approximated** — [small parts, hidden backs, surface relief]
- **Source inputs** — [local reference paths, dimensions, which view establishes scale]
- **Data handling** — [local-only inputs, allowed services, assets cleared for those services]

## Contract

| Property | Target or constraint |
| --- | --- |
| Real size and axes | [dimensions in meters, up and forward axes] |
| Origin and pivots | [placement anchor, moving axes, resting pose] |
| Topology | [closed solid, intentional openings, moving parts, acceptable intersections] |
| Triangle limits | [per asset per level, maximum simultaneously visible copies] |
| Materials and maps | [material slots, map sizes, UV overlap policy] |
| Runtime | [hardware, resolution, renderer, target frame interval and draw calls] |
| Deliverables | [editable source, runtime format, maps, scripts, evidence] |
| Effort | [time limit, number of revisions, credit ceiling and stop condition] |

## Compiler inputs

For a [compiler trial](../workflows/04-scene-compiler.md), record the inputs that decide whether a build is possible. Use N/A for a standalone asset.

- **Mode and manifest** — [capture or layout, file path and input hashes]
- **Capture** — [required views, origin, axis anchors, known length, independent check length and tolerance]
- **Layout** — [plan dimensions, units, kit version, allowed modules and material tags]
- **Furniture, if relevant** — [visual match, independent placement or specific fit decision, item ID, pose, dimension sources, error bounds and required clearance]
- **Critical geometry** — [openings, traversal path, surfaces allowed to remain unknown]
- **Appearance** — [captured or relightable, material sources, fixed or moving lights, optional bake dependencies]
- **Doorway fixture** — [opening center, travel direction, test cameras and which surfaces reflect the doorway]
- **Build boundary** — [pinned tools, local asset roots, offline test device, empty-cache run ID]

## Reproduction

- **Workspace** — [local trial folder, tool versions, MCP servers, workflow IDs]
- **Determinism** — [seed if available, inputs, lighting, exposure, time of day]
- **Views** — [camera file or position, target, lens and distance for each]
- **Motion test** — [route, sweep, or level-of-detail transitions]
- **First variable to change** — [one change and its expected effect]
- **Reject the result if** — [specific visible defect or failed numerical limit]

## Example decision

For a fern finial viewed from four meters, preserve the opening inside the curl and target at most 4,000 triangles. The grooves on the leaf can move into a normal map. Reject a version that closes the opening even if its triangle count falls below the target.

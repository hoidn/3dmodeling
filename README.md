# Compile images into 3D environments

**Design proposal.** This repository contains workflow guides and example data. The compiler, scene assets and benchmarks are still to be built.

The goal is to turn a new collection of images into a textured model, a collision mesh and a browser walkthrough **without AI during compilation**. GPT-6.3 Astra can help write the tools and prepare reusable assets during development. Once installed, the compiler should run locally with no agent, model weights, MCP server or hosted service.

**Start with [04 · Image-to-3D scene compiler](workflows/04-scene-compiler.md)** and the [worked input and output examples](examples/compiler.md).

## What kind of images do you have?

| Input | Mode | What the compiler can recover |
| --- | --- | --- |
| Overlapping photos of one static place from different camera positions | **Capture** | Camera poses and observed surfaces. Supply a measured span and orientation anchors for a scene in meters. |
| Reference photos of different places, a dimensioned plan and a local parts library | **Layout** | An authored environment assembled from the plan. Tagged images provide materials or help select prepared assets. |
| A single picture or an unrelated mood board alone | **Insufficient input** | Request more viewpoints or a layout. These images leave distances, hidden surfaces and room connections ambiguous. |

## First milestone

Reconstruct one room with opaque, textured surfaces with a doorway. Keep the raw reconstruction, fit a simpler floor, and compare both from the same cameras. Check that the doorway stays open, a second measured span still agrees, and the simplified scene costs less to render. Then run a **different room** with network access disabled, no trained model weights and the same executable. That second build tests whether the workflow generalizes.

Record each trial with the [brief](templates/brief.md) and [review record](templates/review.md). Keep inputs, outputs and captures under `runs/`, which Git ignores. The [compiler guide](workflows/04-scene-compiler.md#acceptance-tests) defines what to measure and when to reject a build.

## Where the three authoring workflows fit

The botanical conservatory is a shared example. The building, hand-cranked vent and carved fern each need a different kind of geometry. Use the guides independently to develop a reusable kit.

| Guide | Prepare during development | Reuse during a build |
| --- | --- | --- |
| [01 · Procedural environment](workflows/01-procedural.md) | Build one walkable bay in Three.js and save a Playwright camera route. | Geometry functions, instance placement, lighting and recorded camera tests. |
| [02 · Hand-cranked roof vent](workflows/02-exaro.md) | Model and verify the joint in Blender with Exaro Model MCP. This exercise requires Windows and a paid service. | An exported GLB with a named frame, hinge pivot and tested motion. |
| [03 · Carved stone finial](workflows/03-generated.md) | Use a compatible GPU with TRELLIS.2 and 3D Gen Studio to make an optional asset. | Approved levels of detail, material maps and a base anchor. New captures can also use conventional mesh reduction. |

To try an authoring guide, copy the brief and review record into a local trial folder. Pick one guide, check its prerequisites and pair the filled brief with its **Copy into Codex** prompt. If the entire project must exclude AI, supply hand-built or scanned parts and write the procedural functions directly.

Use meters throughout. Check a one-meter reference cube after import to catch scale and axis mistakes. Keep the building generator in charge of placement. Give the vent its own hinge pivot and place the fern’s origin at its base. Test the joint after export, then instance the static ornament. Measure asset size, draw calls and frame time separately.

## Background

The [Afterlight build notes](https://developers.openai.com/blog/building-afterlight-with-astra) and [Hacker News discussion](https://news.ycombinator.com/item?id=50899965) motivated the focus on wasted geometry, moving viewpoints and regression tests. The proposed compiler adds classical photogrammetry and a shared scene description. All sample budgets and acceptance thresholds are starting points for experiments.

# Compile images into 3D environments

The runnable doorway proof simplifies two public wall meshes, tests their geometry, and packages an offline browser walkthrough. [Compiler design](workflows/04-scene-compiler.md)

The goal is to turn a new collection of images into a textured model, a collision mesh and a browser walkthrough **without AI during compilation**. GPT-6.3 Astra can help write the tools and prepare reusable assets during development. Once installed, the compiler should run locally with no agent, model weights, MCP server or hosted service.

## ORC showcase · One crank for two roofs

Stop at **East jam** and **West jam**, then select the passing arm at the same angle. Play the spare open and back to see its 400 mm lift. Open the **ORC recording** to inspect the three checks of each export, the approval pause and the designer commits kept on restart. [Shared crank design](docs/design/shared-crank.md)

Run the offline rehearsal from the repository root with Node 20.19.4, the pinned packages, Orchestrator 0.4.0 with its pinned price table and a local Chromium executable. See the [local CLI setup](examples/orchestration.md#run-the-orchestration-checks) and the [tested public Orchestrator revision](https://github.com/hoidn/agent-orchestration/tree/a38862e57189b3391542295fe25f39e7703dab4e).

```sh
ORCHESTRATOR_PYTHON=/path/to/venv/bin/python CHROMIUM_PATH=/path/to/chrome-headless-shell node test/shared-browser.mjs
```

You can also select the installed Python console script with `ORCHESTRATOR_CLI` or put it on PATH. Use `ORCHESTRATOR_PYTHON` if your launcher is a shell wrapper. The rehearsal uses a closed PATH with a local stand-in and synthetic metering. It prints the retained, moved **Release HTML** and **Hold HTML** paths. Open either file offline with WebGL 2 or use the elevation and two end views when WebGL is unavailable.

For a live commission, use the trusted host with a ChatGPT subscription login in Codex. The provider can access that host. If selecting a CLI with an environment variable, export it for launch, resume and packaging. Run `node src/shared/record.js --live` from the repository root. The commission allows at most two gpt-6-luna calls at high effort with a 180-second timeout each. ORC checks the USD 0.25 priced-token threshold before dispatch. A running call can exceed it. [Recording plan and spending ledger](docs/plans/2026-12-18-shared-crank.md#coordinator-acceptance-and-spending-ledger)

A direct hold completes without a release question. At suspension, inspect the printed candidate, three measurements, question and hashes. Set `OPERATOR` for attribution and use the printed command to settle the exact request with `RELEASE` or `HOLD`. Use the printed resume command to continue the same unchanged private recording with zero provider spend. Then package the completed recording.

```sh
node src/shared/package.js "$root"
```

Set `root` to the printed private recording root. Share only the published `index.html`. Packaging verifies the underlying evidence and preserves an earlier publication if verification fails. Holds supply only the receipt. A released GLB is downloadable while its arm is selected after the browser checks its SHA-256. The receipt is unsigned and the preview geometry is extractable from the HTML.

## ORC showcase · The Vent Workshop

Can this roof vent open all the way? Replay the stock crank to its first measured strike, compare the revised arm at the same angle, then play its opening and return. The recording shows ORC's parallel Fit and Motion checks, the conditional search for a replacement arm and the checks on the revised export. Choose a command to see its result, attempt, input and artifact digests, and exact source position.

From the repository root with Node 20.19.4 and the pinned packages installed, use the [local Orchestrator CLI setup](examples/orchestration.md#run-the-orchestration-checks). Set `ORCHESTRATOR_CLI` to an executable, set `ORCHESTRATOR_PYTHON` to the Python interpreter that can import `orchestrator`, or put `orchestrator` on PATH. The executable setting takes precedence. Build and playback use no network, credentials, models or Blender.

```sh
npm run showcase
npm run showcase -- --brief examples/vent/twin.json
npm run showcase -- --resume "$batch"
CHROMIUM_PATH=/path/to/chrome-headless-shell node test/vent-browser.mjs
```

The default build records [Twin mounts](examples/vent/twin.json), [Clear mounts](examples/vent/clear.json) and [Narrow blank](examples/vent/narrow.json) in that order. A custom JSON brief has exactly two studs and a blank limit. Use integer stud radii from 90 to 250 mm, integer angles from −20° to +45° measured from closed toward opening, and an integer blank limit from 20 to 60 mm. The stud centres must be at least 20 mm apart. The blank bounds the arm's centreline offset in both directions. Copy and edit an example, then start a fresh run with `--brief`.

Run one ORC recording or resume at a time per checkout. Set `batch` to the private directory printed when the command starts. On publication the command prints the path to its `index.html`. Copy just the HTML to share or open locally. Keep the batch and its numbered member directories private. An unchanged batch can be resumed from the same checkout and tool versions even if the original editable JSON has moved. ORC reuses committed commands and retries incomplete commands. An ambiguous partial launch or altered binding stops publication. Start a fresh batch if an interrupted member never bound its original run.

The shaded workshop uses WebGL 2. Drag the vent to orbit or focus the view and hold Shift while pressing the arrow keys. Scroll or pinch to zoom and choose **Reset camera** to restore the starting view. The crank end view and clearance plot follow the same pose as the shaded vent. Without WebGL 2, or if the browser loses the context, the vent elevation and crank end view keep following the pose. Playback, recorded evidence and eligible downloads work in either view. The roof scenery and mounting hardware are part of the workshop display. The GLB contains the animated vent.

Motion samples internal clearances every 5° and checks the exported geometry, animation and construction. Fit conservatively bounds site clearance continuously between measurements and requires at least 3 mm throughout the turn. A measured gap below 3 mm can fail Fit even when the crank completes the turn. In a Fit receipt, `firstContact.stud` identifies the witness at `firstContact.to`, the upper end of the global first-contact bracket across both studs. Contact order within the bracket can remain unresolved. The plot marks earlier unresolved contact when applicable. Unresolved clearance can cause a hold. Search exhaustion means no route was found within the recorded limits. An operational failure, such as a broken tool bundle or substituted evidence, stops publication and preserves any earlier HTML.

The viewer checks the downloadable GLB against the recorded release SHA-256. On a hold it offers the receipt alone. The HTML embeds inspection geometry and an unsigned receipt. Packaging checks the recording and file lineage at publication. Authenticating a subsequently altered copy requires an independent trusted digest.

### Independent Blender import

Copy the default workshop HTML to a scratch directory, then run the check from the repository root with Blender 5.2 and CPU rendering. Set `batch` to the default run's published batch directory.

```sh
scratch=$(mktemp -d runs/vent/blender-XXXXXX)
cp "$batch/index.html" "$scratch/index.html"
blender --background --factory-startup --disable-autoexec --offline-mode --python-exit-code 1 \
  -P test/vent-blender.py -- "$scratch/index.html"
```

The check reads the Twin mounts receipt and GLBs from the moved HTML. It verifies both SHA-256 digests, rejects stock bytes in place of the release and imports the two assets in fresh scenes. It checks the imported scale, hierarchy, triangle counts and shaft keys. Blender and the browser interpolate the keys differently, so the check finds matching shaft angles on each leg, then measures the rail lift and both stud clearances from evaluated vertices. The Blender clearance check samples every 0.25° and compares each measurement with Fit's recorded sample.

Open `blender/measurements.json` beside the moved HTML for the import measurements. The same directory contains twelve 1,600 × 900 flat-grey PNGs. Compare stock and revised side and crank views at 0°, 15° and 30°.

## First demo · Can you walk through the door?

A doorway looks open in the browser, but the camera hits an invisible wall. Switch on **Show collision** to see where the capsule hits. Choose **Repaired** and replay the same route. Compare the wall route in **Repaired** and **Missing wall** to see why removing the whole wall also fails.

From the repository root with Node 20.19.4, install the pinned packages and build the proof.

```sh
npm ci
npm test
npm run build
```

Open `runs/doorway/index.html` in a current browser. You can move the single HTML file and open it offline. The first-person view uses WebGL 2. The plan, path checks and JSON download also work without it. Once the dependencies are installed, both the build and playback run locally without agent-orchestration, model access, credentials or network services. The simplifier uses the rectangular face grids of the two public fixtures. Arbitrary meshes, photo reconstruction and general compiler qualification are future work. [Worked examples](examples/compiler.md)

Run `CHROMIUM_PATH=/path/to/chromium npm run test:browser` after the build to verify playback in a local Chromium.

The optional `npm run test:orc` uses a separately installed CLI to record a scripted rebuild and a parallel resume. Copy only the printed `runs/doorway/orc-<unique>/index.html` for offline playback. Keep the raw evidence in the private run directory. Open the recorded file and follow **Walk through** → **Show collision** → **Repaired** → **View workflow**. [Orchestration walkthrough and CLI setup](examples/orchestration.md#run-the-orchestration-checks)

## Check your own doorway offline

Choose **Check your own doorway** beside the walkthrough title. The bundled example replays a walk stopped by an injected collider. Choose **Use repaired collider** to replace that export and replay the same route. The visible wall and probe coordinates stay in place.

Choose **Visible wall GLB** and **Collision GLB** for your own aligned exports. Enter the four measurements in metres and select **Check paths**. To verify a repair, select just the changed export, even if it has the same filename, and check again. The report shows the two doorway sweeps, the two adjacent wall sweeps and their first stops for each export. **Download check results (JSON)** saves the measurements and source SHA-256 hashes. **Reset to example** reloads the injected fault for the selected scene.

A pass covers these two measured paths, in both directions, in both exports. Use a static wall section with one opening, 4 MiB and 20,000 triangles maximum per export. Files stay in the current tab and the checks run offline. [Export recipe, sample coordinates and limits](examples/orchestration.md#check-local-wall-exports)

## What kind of images do you have?

| Input | Mode | What the compiler can recover |
| --- | --- | --- |
| Overlapping photos of one static place from different camera positions | **Capture** | Camera poses and observed surfaces. Supply a measured span and orientation anchors for a scene in meters. |
| Reference photos of different places, a dimensioned plan and a local parts library | **Layout** | An authored environment assembled from the plan. Tagged images provide materials or help select prepared assets. |
| A single picture or an unrelated mood board alone | **Insufficient input** | Request more viewpoints or a layout. These images leave distances, hidden surfaces and room connections ambiguous. |

## What existing tools already solve

If the goal is a textured model from overlapping photos, start with an existing photogrammetry tool. [Meshroom](https://meshroom-manual.readthedocs.io/en/latest/command-line/batch.html) can process a folder of photos end to end. [COLMAP](https://colmap.github.io/cli.html) exposes reconstruction, simplification and texturing as separate commands. The proposed capture path uses COLMAP so we can explicitly select [classical feature extraction and matching](https://colmap.github.io/features.html).

The extra work starts at a doorway. A hole in a reconstructed wall might be a passage, a mirror or a patch that the cameras missed. The compiler needs evidence to decide where to put collision geometry. It also needs to preserve the opening when simplifying the wall and keep the next room visible as the camera crosses it. The [walkthrough tests](examples/afterlight.md) show how to check that last step.

### When does a better furniture model matter?

Moving an existing sofa is already a feature of some room planners. Judge **visual resemblance, independent editing and physical fit** separately. A measured box can settle a width question that a detailed mesh leaves open. The [sofa and alcove example](examples/furniture.md) compares current tools, works through an uncertain fit and proposes a test of whether the extra work is worth paying for.

## First photo-reconstruction milestone

Reconstruct one room with textured, opaque walls and an open doorway. Keep the raw reconstruction, fit a simpler floor, and compare both from the same cameras. Check that the doorway stays open, a second measured span still agrees, and the simplified scene costs less to render. Then run a **different room** with outbound traffic blocked, no trained model weights and the same executable. That second build tests whether the workflow generalizes.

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

The [Afterlight build notes](https://developers.openai.com/blog/building-afterlight-with-astra) and [Hacker News discussion](https://news.ycombinator.com/item?id=50899965) motivated the focus on wasted geometry, moving viewpoints and regression tests. Thomas Ricouard used a generated concept image to guide Astra as it modeled the pool in code. Its rendering and testing techniques apply once we have geometry. Our capture path obtains that geometry from multiple observations. All sample budgets and acceptance thresholds are starting points for experiments.

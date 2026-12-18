# Example compiler inputs and outputs

[Project overview](../README.md) · [Compiler design](../workflows/04-scene-compiler.md) · [Review record](../templates/review.md)

## Run the doorway proof

With the pinned Node dependencies installed, run `npm run build` and open `runs/doorway/index.html`. The build generates two public fixtures with seeded relief on rectangular face grids and independently measures the exported GLBs. Each case has `dense.glb`, `environment.glb`, `collision.glb` and `build-report.json` under the printed build directory. The HTML embeds the measured files and recorded routes so it can replay them offline. [Quick start](../README.md#first-demo--can-you-walk-through-the-door)

The proof uses fixed scene dimensions and authored browser dressing. The manifest examples below describe the proposed photo capture and layout formats. They use invented measurements for a stone entrance hall at a botanical conservatory. Their input paths are relative to the manifest and their output paths are relative to the build directory.

## Capture manifest

Save a manifest alongside a photo directory and a file of reference marks. The proposed command would be `scenecompiler build runs/hall/capture.json --out runs/hall/build`.

```json
{
  "version": 1,
  "mode": "capture",
  "appearance": "captured",
  "images": "photos/",
  "required_views": ["entrance.jpg", "interior.jpg", "reverse.jpg"],
  "marks": "marks.json",
  "frame": { "origin": "A", "positive_x": "B", "up_hint": "C" },
  "scale": { "points": ["A", "B"], "meters": 3.0 },
  "check": { "points": ["D", "E"], "meters": 2.0, "tolerance_m": 0.02 },
  "limits": { "triangles": 150000, "p95_frame_ms": 20 }
}
```

The three required photos identify views that must register within the same reconstruction. Include the intervening photos in `photos/` too. In `marks.json`, record observations of each named point as image filenames and pixel coordinates in the original images. Observe each mark in at least two registered images from different positions. Mark A at the floor corner, B along the wall and C directly above A. Use D and E for the independent check.

**Worked scale check.** If A–B spans 1.5 reconstruction units, multiply distances by 3.0 / 1.5 = 2.0 meters per unit. A D–E span of 0.994 units becomes 1.988 m. The 12 mm error passes the 20 mm tolerance. A span of 0.970 units becomes 1.940 m. Its 60 mm error fails the check. Do not use D–E to refit the calibration.

## Layout manifest

Use `layout` when reference images come from different places. The layout supplies the geometry and placement. The slate image supplies base color for the floor slot. Use a source without directional shadows or highlights. A production implementation would validate the slot name and texture scale against the kit.

```json
{
  "version": 1,
  "mode": "layout",
  "appearance": "relightable",
  "kit": "kits/conservatory-v1/",
  "seed": 17,
  "materials": {
    "floor": { "albedo": "refs/slate.png", "tile_width_m": 0.30 }
  },
  "modules": [
    {
      "id": "aisle",
      "asset": "bay-v1",
      "origin_m": [0, 0, 0],
      "count": 3,
      "step_m": [0, 0, 3]
    }
  ],
  "limits": { "triangles": 150000, "p95_frame_ms": 20 }
}
```

For this test, the `bay-v1` kit spans 6 m along X and 3 m along Z, with a centered doorway at each join. The first anchor is at the origin. The others sit 3 m and 6 m along positive Z. Three 3 m bays span 9 m. If `bay-v1` is missing, the build should name the unresolved ID in its report and leave the last successful build untouched.

## Shared scene description

The compiler writes `scene.json` in meters with right-handed, Y-up coordinates. A node carries a unique ID, a source, a geometry reference or inline primitive and a placement. This example shows a fitted floor and a retained piece of carved stone from capture mode. The mesh path refers to local geometry already expressed relative to its anchor.

```json
{
  "version": 1,
  "units": "m",
  "up": "Y",
  "appearance": "captured",
  "nodes": [
    {
      "id": "hall-floor",
      "source": "fitted",
      "geometry": { "type": "rectangle_xz", "size_m": [6, 9] },
      "origin_m": [0, 0, 0],
      "material": "materials/floor.png",
      "evidence": { "support_views": 8, "rms_distance_m": 0.006 }
    },
    {
      "id": "carving",
      "source": "scan",
      "geometry": { "type": "mesh", "path": "meshes/carving.glb" },
      "origin_m": [1.2, 0, 4.5]
    }
  ],
  "unknown_regions": ["behind-fixed-cabinet"]
}
```

The scene inherits the capture manifest’s `appearance`. Replacing the floor geometry preserves its photographed lighting. The layout example uses `relightable` materials, so the viewer can compute the response to a different light. See the [material and lighting checks](afterlight.md#choose-what-can-be-lit).

Here the rectangle starts at its minimum X and Z corner and has an upward normal. Layout mode would instead emit three `kit` nodes sharing one geometry reference, with the three distinct placements calculated above. Both modes use the same mesh exporter, collision checks and viewer.

## Failure report

A failed run keeps its own diagnostics outside the last successful build. Here the side of the doorway facing the exit is in a disconnected reconstruction.

```json
{
  "status": "failed",
  "stage": "registration",
  "code": "DISCONNECTED_REQUIRED_VIEWS",
  "components": [["entrance.jpg", "interior.jpg"], ["reverse.jpg"]],
  "next_action": "Take overlapping photos while walking through the doorway, looking back toward the first room.",
  "promoted": false
}
```

Use the [acceptance tests](../workflows/04-scene-compiler.md#acceptance-tests) to decide which diagnostics block delivery. A preview may be useful even when the result is incomplete. Mark it as a preview and keep the published output unchanged.

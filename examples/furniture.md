# Will the existing sofa fit?

[Compiler design](../workflows/04-scene-compiler.md) · [Asset brief](../templates/brief.md) · [Review record](../templates/review.md)

A homeowner wants to move their sofa into a new apartment. They have a photo of the sofa, a scan of the living room and a tape measure. Start by asking which decision they need to make.

| Question | Evidence to collect | What a pass establishes |
| --- | --- | --- |
| Does it look right? | Compare the silhouette, color and visible details with reference views. Mark unseen surfaces. | A useful visual preview from those views. |
| Can I rearrange it? | Move and rotate the exported sofa independently. Check its collider and the space it leaves behind. | The layout is editable in the target viewer. |
| Is the alcove wide enough? | Check the widest part of the actual sofa and the narrowest usable span at its intended position. Record uncertainty for both. | A width decision for that pose and clearance requirement. |

These checks are independent. A plain box with a measured width can answer the third question. A beautifully textured model may still lack the evidence to answer it.

## What the market already offers

Furniture reconstruction overlaps with room design. [Planner 5D](https://support.planner5d.com/en/articles/16109431-about-home-scan) documents placeholders and catalog matches. [Remodeled AI](https://remodeled.ai/features/your-own-furniture) lets users place an approximation of their own furniture from a photo and correct estimated dimensions. [Polycam](https://learn.poly.cam/hc/en-us/articles/48565771018772-Which-Capture-Mode-Should-I-Use) offers separate object photogrammetry for furniture. Even when a [walkthrough video produces a floor plan](https://briqarc.com/), the dimensions can be estimates.

These sources describe vendor features. Use independent measurements to evaluate accuracy. Whether customers will pay for a more reliable fit decision remains an open question.

## Worked width check

The following proposed excerpt from `build-report.json` uses meters. The sofa stays upright and parallel to the back wall. Measure the usable width across the full depth and height the sofa will occupy, accounting for trim. The brief asks for 30 mm of spare width **in total**.

```json
{
  "node_id": "sofa-01",
  "placement": "alcove-01",
  "pose": "upright_parallel_to_back_wall",
  "check": "alcove_width",
  "geometry_source": "kit",
  "sofa_width": { "source": "measured", "m": 2.000, "bound_m": 0.010 },
  "usable_width": { "source": "measured", "m": 2.040, "bound_m": 0.010 },
  "required_total_clearance_m": 0.030,
  "clearance_range_m": [0.020, 0.060],
  "result": "indeterminate"
}
```

Each bound is an assumed maximum absolute error for this example. The nominal gap is 40 mm. The narrowest alcove minus the widest sofa gives 2,030 − 2,010 = 20 mm. The widest alcove minus the narrowest sofa gives 2,050 − 1,990 = 60 mm. The interval straddles the requirement.

| Rule | Result | Next action |
| --- | --- | --- |
| Minimum gap ≥ required clearance | `pass` | Record the width check and pose. |
| Maximum gap < required clearance | `fail` | Change the position or choose another piece. |
| Otherwise, or a required bound is unknown | `indeterminate` | Identify the uncertain span and request a better measurement. |

If a second measurement supports ±3 mm for each width at the same nominal values, the gap becomes 34–46 mm. The width check now passes without changing the visual model. Recompute after a change of pose, scale, obstruction or item. Depth, height, door swings and the delivery route require separate checks.

## Test whether the extra work helps

Use the same rooms, furniture and measurements for both workflows. Compare a conventional layout with manually corrected dimensions against the proposed compiler. Check both decisions against independent measurements. Include time spent on corrections and follow-up requests. Count false passes, false failures and unresolved cases separately.

Use the simplest representation that gives a dependable answer. Try a detailed object scan only when shape affects the decision, such as a projecting arm beside a window ledge. Before investing in automated reconstruction, check whether designers return with a second paid project after seeing the result.

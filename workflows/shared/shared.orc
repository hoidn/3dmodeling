(workflow-lisp (:language "0.1") (:target-dsl "2.40")
  (defmodule shared)
  (import std/host :only (HostReply))
  (export commission Evidence)

  (defpath Evidence :kind relpath :under "artifacts" :must-exist true)
  (defrecord Ref (path Evidence) (sha String))
  (defrecord Stud (radius Int) (angle Int))
  (defrecord Brief (studs List[Stud]) (blank Int))
  (defrecord Job (briefs List[Brief]) (briefs_sha String) (recipe_sha String) (script String))
  (defrecord Point (s Int) (h Int))
  (defrecord Proposal (points List[Point]))
  (defrecord Asset
    (round String) (briefs_sha String) (recipe_sha String)
    (stock_sha String) (proposal_sha String) (glb Ref))
  (defunion Form (BUILT (asset Asset) (stations Ref)) (REJECTED (reason String)))
  (defrecord Mount (angle_deg Float) (lower_mm Float) (upper_mm Float) (s_mm Float) (h_mm Float))
  (defrecord Summary
    (role String) (reason String) (passed Bool) (mounts List[Mount])
    (minimum_lower_mm List[Float]) (lifts_mm List[Float]) (min_h_mm List[Float])
    (max_h_mm List[Float]) (blank_mm List[Float]) (stored_triangles List[Int]))
  (defrecord Check
    (role String) (round String) (briefs_sha String) (recipe_sha String)
    (stock_sha String) (proposal_sha String) (glb_sha String) (measurement Ref) (summary Summary))
  (defenum Decision RELEASE HOLD)
  (defrecord Outcome (decision String) (reason String) (released_sha String))

  (defprompt design (:fills (rules :text) (briefs :value List[Brief]) (checks :value List[Summary])) -> Proposal
    "{rules}\nEast and West briefs in order\n{briefs}\nStock measurements\n{checks}")
  (defprompt redesign
    (:fills (rules :text) (briefs :value List[Brief]) (checks :value List[Summary])
            (previous :value List[Point])) -> Proposal
    "{rules}\nEast and West briefs in order\n{briefs}\nYour last arm measured as built\n{checks}\nRevise these interior points for both roofs. Submit the complete replacement list.\n{previous}")
  (defprompt release (:fills (sha :text) (checks :value List[Summary])) -> Decision
    "Release this single spare for both roofs? Choose RELEASE or HOLD. Check the exported GLB with SHA-256 {sha} and its three measurements. East and West report certified minimum gap bounds in minimum_lower_mm. Motion reports the sampled travel check.\n{checks}")

  (defun constraints () -> String
    (string/concat
      "Design one rounded vent crank arm that clears all four fixed studs through the entire opening and return on both roofs. Use only this prompt. Do not browse the workspace, access the network, call other models or start agents. You may calculate locally in memory. Write only the required result bundle at the supplied locator. Write a single JSON object containing only points, an array of objects with integer s and h fields.\n"
      "In the rotating plane, s runs along the stock arm from pivot to grip and h is perpendicular toward positive angles. Lengths are mm and angles are degrees. For each stud the brief gives polar distance r (radius) and closed bearing a (angle). At opening t from 0 to 30 its centre in this frame is (r cos(a - t), r sin(a - t)). The arm radius is 8 and stud radius is 10. A surface gap of at least 3 requires at least 21 from every stud centre to the rounded centreline at every t. Allow margin for mesh and clearance bounds.\n"
      "Supply only 1 to 6 interior points with strictly increasing 0 < s < 320. The fixed terminals (0,0) and (320,0) are added automatically. Keep the entire centreline inside the blank |h| <= 53. Redundant collinear points are removed. Each change of direction must be at most 75 degrees. A radius 12 tangent fillet trims 12 tan(half the turn magnitude) from each adjoining span. Trims must not overlap. Arcs use steps of at most 8 degrees. Degenerate spans, reversals and excursions are rejected.\n"
      "Fit lists mounts in stud order. Each gives a closest opening angle, signed gap bounds and closest point on the projected part in arm coordinates. Motion lists centreline extrema and rail lifts at 0, 15, 30 degrees on opening and 30, 15, 0 on return. The full lift must remain 400 mm within 2 mm."))

  (defproc inspect_three ((job Job) (asset Asset) (stock Asset)
                          (forms List[Form]) (proposals List[Proposal])) -> List[Check]
    (list/map-effect ((role (list "east" "west" "motion")))
      :max 3 :parallel 3 :workspace (string/concat "artifacts/" asset.round "/" role)
      (command-result inspect :argv ("node" job.script "inspect")
        :inputs ((job job) (role role) (asset asset) (stock stock) (forms forms) (proposals proposals))
        :returns Check)))

  (defun ordered_three ((values List[String])) -> Bool
    (and (= (list/length values) 3)
         (= (or-else (list/head values) "") "east")
         (= (or-else (list/head (list/rest values)) "") "west")
         (= (or-else (list/head (list/rest (list/rest values))) "") "motion")))

  (defun distinct_digests ((values List[String])) -> Bool
    (let* ((east (or-else (list/head values) ""))
           (west (or-else (list/head (list/rest values)) ""))
           (motion (or-else (list/head (list/rest (list/rest values))) "")))
      (and (!= east west) (!= east motion) (!= west motion))))

  (defun measured ((r Summary)) -> Bool
    (if (= r.role "motion")
      (and (= r.passed (= r.reason "pass"))
           (or (not r.passed)
               (and (= (list/length r.lifts_mm) 6)
                    (= (list/length r.min_h_mm) 1) (= (list/length r.max_h_mm) 1))))
      (and (= r.passed (= r.reason "clear"))
           (if (or r.passed (= r.reason "violation"))
             (and (= (list/length r.mounts) 2) (= (list/length r.minimum_lower_mm) 1)
                  (if r.passed
                    (>= (or-else (list/head r.minimum_lower_mm) 0.0) 3.0)
                    (list/any (list/map ((m r.mounts)) (< m.upper_mm 3.0)))))
             true))))

  (defun agrees ((asset Asset) (checks List[Check])) -> Bool
    (and (ordered_three (list/map ((c checks)) c.role))
         (distinct_digests (list/map ((c checks)) c.measurement.sha))
         (list/all (list/map ((c checks))
           (and (= c.role c.summary.role) (measured c.summary) (= c.round asset.round)
                (= c.briefs_sha asset.briefs_sha) (= c.recipe_sha asset.recipe_sha)
                (= c.stock_sha asset.stock_sha) (= c.proposal_sha asset.proposal_sha)
                (= c.glb_sha asset.glb.sha) (!= c.measurement.sha ""))))))

  (defun asset_matches ((job Job) (round String) (stock_sha String) (asset Asset)) -> Bool
    (and (= asset.round round) (= asset.briefs_sha job.briefs_sha) (= asset.recipe_sha job.recipe_sha)
         (= asset.stock_sha stock_sha) (!= asset.glb.sha "")
         (= (= round "stock") (= asset.proposal_sha ""))))

  (defun hold ((reason String)) -> Outcome
    (record Outcome :decision "hold" :reason reason :released_sha ""))

  (defun invalid () -> Outcome
    (record Outcome :decision "invalid" :reason "identity-mismatch" :released_sha ""))

  (defproc ask_release ((glb Ref) (checks List[Check])) -> Outcome
    (let* ((summaries (list/map ((c checks)) c.summary))
           (paths (list/map ((c checks)) c.measurement.path))
           (east (or-else (list/head paths) glb.path))
           (west (or-else (list/head (list/rest paths)) glb.path))
           (motion (or-else (list/head (list/rest (list/rest paths))) glb.path))
           (reply (request-input (release :sha glb.sha :checks summaries)
                    :timeout-sec 3600 :show (glb.path east west motion))))
      (match reply
        ((ANSWERED answer)
          (if (= answer.value Decision.RELEASE)
            (record Outcome :decision "release" :reason "approved" :released_sha glb.sha)
            (hold "operator-hold")))
        ((CANCELLED _) (hold "cancelled"))
        ((EXPIRED _) (hold "expired")))))

  (defunion Review (FINISHED (outcome Outcome)) (CHANGE (checks List[Check])))

  (defproc assess ((job Job) (asset Asset) (stock Asset)
                   (forms List[Form]) (proposals List[Proposal])) -> Review
    (let* ((checks (inspect_three job asset stock forms proposals))
           (verified (command-result attest :argv ("node" job.script "attest")
                       :inputs ((job job) (asset asset) (checks checks)) :returns Bool)))
      (if (and verified (agrees asset checks))
        (let* ((results (list/map ((c checks)) c.summary)))
          (if (list/all (list/map ((r results)) r.passed))
            (let* ((answer (ask_release asset.glb checks)))
              (variant Review FINISHED :outcome answer))
            (if (list/any (list/map ((r results)) (= r.reason "failed-premise")))
              (variant Review FINISHED :outcome (hold "failed-premise"))
              (if (list/any (list/map ((r results)) (and (= r.role "motion") (not r.passed))))
                (variant Review FINISHED :outcome (hold "motion-failed"))
                (if (list/all (list/map ((r results)) (or r.passed (= r.reason "violation"))))
                  (variant Review CHANGE :checks checks)
                  (variant Review FINISHED :outcome (hold "unresolved-clearance")))))))
        (variant Review FINISHED :outcome (invalid)))))

  (defproc form_arm ((job Job) (round String) (stock Asset) (previous Asset)
                     (checks List[Check]) (proposal Proposal)) -> Form
    (command-result form :argv ("node" job.script "form")
      :inputs ((job job) (round round) (stock stock) (previous previous) (checks checks) (proposal proposal))
      :returns Form))

  (defproc revise ((job Job) (stock Asset) (first List[Form]) (previous Asset)
                   (checks List[Check]) (original Proposal)) -> Outcome
    (let* ((rules (constraints))
           (summaries (list/map ((c checks)) c.summary))
           (proposal (provider-result providers.designer :model "gpt-6-luna" :effort "high" :timeout-sec 180
                       :prompt (redesign :rules rules :briefs job.briefs :checks summaries :previous original.points)))
           (part (form_arm job "revision" stock previous checks proposal))
           (history (list/append first part)))
      (match part
        ((REJECTED failed) (hold failed.reason))
        ((BUILT built)
          (if (and (asset_matches job "revision" stock.glb.sha built.asset) (!= built.stations.sha ""))
            (match (assess job built.asset stock history (list original proposal))
              ((FINISHED done) done.outcome)
              ((CHANGE _) (hold "revision-exhausted")))
            (invalid))))))

  (defproc design_arm ((job Job) (stock Asset) (checks List[Check])) -> Outcome
    (let* ((rules (constraints))
           (summaries (list/map ((c checks)) c.summary))
           (proposal (provider-result providers.designer :model "gpt-6-luna" :effort "high" :timeout-sec 180
                       :prompt (design :rules rules :briefs job.briefs :checks summaries)))
           (part (form_arm job "first" stock stock checks proposal))
           (history (list part)))
      (match part
        ((REJECTED failed) (hold failed.reason))
        ((BUILT built)
          (if (and (asset_matches job "first" stock.glb.sha built.asset) (!= built.stations.sha ""))
            (match (assess job built.asset stock history (list proposal))
              ((FINISHED done) done.outcome)
              ((CHANGE again) (revise job stock history built.asset again.checks proposal)))
            (invalid))))))

  (defworkflow commission ((job Job)) -> Outcome
    (let* ((stock (command-result stock :argv ("node" job.script "stock") :inputs ((job job)) :returns Asset)))
      (if (asset_matches job "stock" stock.glb.sha stock)
        (match (assess job stock stock (list :of Form) (list :of Proposal))
          ((FINISHED done) done.outcome)
          ((CHANGE needed) (design_arm job stock needed.checks)))
        (invalid)))))

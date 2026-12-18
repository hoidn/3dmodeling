(workflow-lisp (:language "0.1") (:target-dsl "2.40")
  (defmodule vent)
  (export build)

  (defrecord Ref (path String) (sha String))
  (defrecord Stud (radius Int) (angle Int))
  (defrecord Brief (studs List[Stud]) (blank Int))
  (defrecord Job (brief Brief) (brief_sha String) (recipe_sha String) (directory String) (script String))
  (defrecord Asset
    (brief_sha String) (recipe_sha String) (glb Ref) (stock_sha String) (fit_sha String) (route_sha String))
  (defrecord Check
    (role String) (brief_sha String) (recipe_sha String) (glb_sha String)
    (stock_sha String) (fit_sha String) (route_sha String) (passed Bool) (reason String) (measurement Ref))
  (defrecord Plan (brief_sha String) (stock_sha String) (fit_sha String) (found Bool) (evidence Ref))
  (defrecord Outcome
    (stock Asset) (checks List[Check]) (plans List[Plan]) (revisions List[Asset]) (rechecks List[Check])
    (decision String) (reason String) (released_sha String))

  (defproc inspect_pair ((job Job) (phase String) (asset Asset) (stock Asset)
                         (checks List[Check]) (plans List[Plan])) -> List[Check]
    (list/map-effect ((role (list "fit" "motion")))
      :max 2 :parallel 2 :workspace (string/concat job.directory "/" phase "/" role)
      (command-result inspect :argv ("node" job.script "inspect")
        :inputs ((job job) (role role) (asset asset) (stock stock) (checks checks) (plans plans))
        :returns Check)))

  (defun agrees ((checks List[Check]) (asset Asset)) -> Bool
    (and (= (list/length checks) 2)
         (list/any (list/map ((check checks)) (= check.role "fit")))
         (list/any (list/map ((check checks)) (= check.role "motion")))
         (list/all (list/map ((check checks))
           (and (= check.brief_sha asset.brief_sha) (= check.recipe_sha asset.recipe_sha)
                (= check.glb_sha asset.glb.sha) (= check.stock_sha asset.stock_sha)
                (= check.fit_sha asset.fit_sha) (= check.route_sha asset.route_sha)
                (!= check.measurement.sha ""))))))

  (defun passed ((checks List[Check])) -> Bool
    (list/all (list/map ((check checks)) check.passed)))

  (defun hold ((history Outcome) (reason String)) -> Outcome
    (record-update history :decision "hold" :reason reason))

  (defun recheck_result ((history Outcome) (revision Asset)) -> Outcome
    (if (agrees history.rechecks revision)
      (if (passed history.rechecks)
        (record-update history :decision "release" :reason "revision-pass" :released_sha revision.glb.sha)
        (hold history "revision-failed"))
      history))

  (defproc revise ((job Job) (previous Outcome) (plan Plan)) -> Outcome
    (let* ((asset (command-result export_revision :argv ("node" job.script "export_revision")
                   :inputs ((job job) (stock previous.stock) (checks previous.checks) (plan plan))
                   :returns Asset))
           (history (record-update previous :revisions (list asset))))
      (if (and (= asset.brief_sha job.brief_sha) (= asset.recipe_sha job.recipe_sha)
               (= asset.stock_sha plan.stock_sha) (= asset.fit_sha plan.fit_sha)
               (= asset.route_sha plan.evidence.sha) (!= asset.glb.sha ""))
        (let* ((rechecks (inspect_pair job "revision" asset history.stock history.checks history.plans)))
          (recheck_result (record-update history :rechecks rechecks) asset))
        history)))

  (defproc seek_route ((job Job) (previous Outcome)) -> Outcome
    (let* ((plan (command-result repair :argv ("node" job.script "repair")
                  :inputs ((job job) (stock previous.stock) (checks previous.checks))
                  :returns Plan))
           (history (record-update previous :plans (list plan))))
      (if (and (= plan.brief_sha job.brief_sha) (= plan.stock_sha history.stock.glb.sha)
               (!= plan.evidence.sha "")
               (list/any (list/map ((check history.checks))
                 (and (= check.role "fit") (= plan.fit_sha check.measurement.sha)))))
        (if plan.found (revise job history plan) (hold history "route-exhausted"))
        history)))

  (defproc evaluate_stock ((job Job) (history Outcome)) -> Outcome
    (let* ((checks history.checks))
      (if (passed checks)
        (record-update history :decision "release" :reason "stock-pass" :released_sha history.stock.glb.sha)
        (if (list/any (list/map ((check checks))
              (and (= check.role "fit") (= check.reason "failed-premise"))))
          (hold history "failed-premise")
          (if (list/any (list/map ((check checks)) (and (= check.role "motion") check.passed)))
            (if (list/any (list/map ((check checks))
                  (and (= check.role "fit") (not check.passed) (= check.reason "violation"))))
              (seek_route job history)
              (hold history "unresolved-clearance"))
            (hold history "stock-quality"))))))

  (defworkflow build ((job Job)) -> Outcome
    (let* ((stock (command-result export_stock :argv ("node" job.script "export_stock")
                   :inputs ((job job)) :returns Asset))
           (initial (record Outcome :stock stock :checks (list :of Check) :plans (list :of Plan)
                      :revisions (list :of Asset) :rechecks (list :of Check)
                      :decision "invalid" :reason "identity-mismatch" :released_sha "")))
      (if (and (= stock.brief_sha job.brief_sha) (= stock.recipe_sha job.recipe_sha)
               (= stock.stock_sha stock.glb.sha) (!= stock.glb.sha "")
               (= stock.fit_sha "") (= stock.route_sha ""))
        (let* ((checks (inspect_pair job "stock" stock stock initial.checks initial.plans))
               (history (record-update initial :checks checks)))
          (if (agrees checks stock) (evaluate_stock job history) history))
        initial))))

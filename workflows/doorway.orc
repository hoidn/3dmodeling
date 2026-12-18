(workflow-lisp (:language "0.1") (:target-dsl "2.40")
  (defmodule doorway)
  (export repair recovery)

  (defrecord MeshCheck
    (passed Bool) (door_open Bool) (wall_solid Bool)
    (render_triangles Int) (report_path String))

  (defworkflow repair ((script String) (evidence String)) -> List[MeshCheck]
    (let* ((initial (command-result measure
                     :argv ("node" script evidence "centered" "sealed" "repair")
                     :returns MeshCheck)))
      (if initial.passed
        (list initial)
        (let* ((rebuilt (command-result measure
                         :argv ("node" script evidence "centered" "clean" "repair")
                         :returns MeshCheck)))
          (list initial rebuilt)))))

  (defworkflow recovery ((script String) (evidence String)) -> List[MeshCheck]
    (list/map-effect ((fixture (list "centered" "offset")))
      :max 2 :parallel 2 :workspace (string/concat evidence "/" fixture)
      (command-result measure
        :argv ("node" script evidence fixture "clean" "recovery")
        :returns MeshCheck))))

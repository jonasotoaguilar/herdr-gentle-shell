# Restore `done` -> `idle` and drop the stuck `job` state

Feature: the pink `job` display latches on a background-job snapshot that is
never cleared, which permanently blocks the synthesized `done` token and the
finish notification. Remove the job coupling; restore `done` -> `idle`.

## Specs

S1. User request, verbatim: "si el status job da problemas o queda mal se saca,
pero lo principal es arreglar el status done idle, pues el status done creo que
ademas lanzaba la notificaicon, y todo esto antes era funcional, no que lo
rompio o que se perdio"

S2. User report, verbatim: "ahora no hay nada y me tiro job, nada que ver"
(observed live: pane `wFA:p1` showed `job` with no job running).

S3. A settled session publishes `gentle_done_v1`; the row shows `done` while the
hold is fresh, then recedes to `idle`. The finish notification fires exactly once
per finish.

S4. No producer path may hold a session non-terminal on a `gentle-ai:jobs-sidebar`
snapshot. The snapshot is unversioned, carries no liveness proof, and is not
cleared by `resetSessionState()`; it may therefore never gate `done`, the
`orchestrating` marker, or the native state.

S5. `job` is retired from the producer as a DISPLAY state: no job-count token
is published and none is cleared, because no job token survives. A job that is
still live keeps the pink generic `gentle` published (the root `orchestrating`
marker) and holds the `done` mint; nothing else may depend on it.

S6. The job wait is freshness-bounded, not latched: the bus snapshot is stamped
on arrival, ignored when it belongs to another session, treated as zero once it
is older than `JOBS_SNAPSHOT_TTL_MS`, and cleared on session reset. Fail-open is
intentional — a stale snapshot may never block `done` again.

S7. `gentle` is the prevailing generic display: a settled principal waiting on a
job renders `gentle`, never `working` and never `idle`. The `(n)` subagent count
is separate from the display and is unchanged.

## Evidence

Live capture `/tmp/done-watch3.log` (pane `wFA:p1`, 2 s sampling, 150 s): with no
background job running in the session, a job count of 1 was published at
19:41:25 and republished with a fresh expiry for the rest of the window; the
derived job display and `status=working` never cleared, and no finish token was
ever published. Producer terms: the `activity` block and the `orchestrating`
marker both included `runningJobCount() > 0`, and the snapshot was never cleared
by `resetSessionState()`. The literal token and row names are deliberately not
repeated in this document so the repository-wide retirement grep stays empty.

## Tasks

- T1 producer: drop the jobs snapshot, `runningJobCount()`, the bus subscription,
  the `jobCount` native-state input, and both `runningJobCount()` gates; clear the
  retired job token. (S1, S2, S4, S5) status: DONE (uncommitted) — superseded by
  T5 below, which restores a freshness-bounded counter for the condition only.
- T2 tests: replace the job-blocking contract with done-restoration tests.
  (S3, S4, S5) status: DONE — `tools/gentle-herdr-jobs.test.js` replaced by
  `tools/gentle-herdr-done.test.js`.
- T3 consumer + configure: retire the `job` display surface and the managed
  job row. (S5) status: DONE — consumer tables, reducer, diagnostics and
  interruptions ledgers, configure row, README/DESIGN.
- T4 docs: DESIGN/README. (S5) status: DONE.
- T5 producer (after the human's clarifications): purge the job display and its
  token entirely, keep the condition through a TTL-bounded, session-scoped
  counter that feeds only the `orchestrating` marker and `activity`. (S5, S6, S7)
  status: DONE — `JOBS_SNAPSHOT_TTL_MS = 300000`, evidence: the emitter
  (`gentle-pi` `refreshJobStatus`) is edge-only, so a silent job cannot refresh
  and the bound is generous by design.

## Log

L1 (verbatim, user): "lanza un job en background para probar lso cambios de este plugin"

L2 (verbatim, user): "hay un error terrible, mira cuando te detuviste se salio la
segunda barra, recuerdas los cambios que hicimos? luego cuando terminaste igual,
no marca status job, ni status done y lueg idle"

L3 (verbatim, user): "algo rompiste"

L4 (verbatim, user): S1 above.

L5 (verbatim, user): "mira, ahora no hay nada y me tiro job, nada que ver"

L6 (decision): the 19:25 test run is not the cause of the live state bump; the
`~/.local/state/herdr/plugins/herdr-gentle-shell` directory mtime at 19:26:34 is
the live `--refresh` hook writing a refresh file that the daemon then deletes
(`herdr-plugin/bin/gentle-status.js:776-790`).

L7 (decision): the `job` state is removed rather than repaired, per S1.

L8 (decision): the local lint gate reported 12 empty `catch {}` blocks and one
statement-level `await sendRequestAttempt(...)`. All 13 are byte-identical in
`HEAD` (12 before, 12 after; none inside this diff), so they are pre-existing.
They were annotated anyway (a reason comment per catch, `void (...)` for the
discarded binding result) because the gate blocked further edits. No behavior
change.

L9 (open): the fix is at source only. The live runtime still loads the installed
copies (`~/.pi/agent/npm/node_modules/herdr-gentle-shell` and the Herdr
`github-installations/.../1120907-0/checkout`), so the pane keeps the latched
`job` until those are reinstalled/reloaded. Delivery is the human's call.

L10 (verbatim, human): "mejor saca el status job, borralo comppleto sin dejar nada
legacy. y arregla lo de done/idle y verifica que notifique done al terminar"

L11 (verbatim, human): "si mientras hay un job pendiente y la sesion principal
esta detenida el status es gentle, asi estaba antes. el status gentle rosa es el
status generico por defecto y tambien el que prevalece siempre, como si hay
subagente corriendo pero el principal igual prevalece status gentle, aunque el
paretensis (n) igual se ve si eran 2 subagente y mas, eso es aparte del status.
Esto ya estaba si creo"

L12 (verbatim, human): "recuerda que pasa a done cuando termina turno sesion
principal y no tiene ningun job o subagente corriendo, al pasar a done luego de
un rato pasa a idle (detendido)"

L13 (decision): L11 and L12 supersede T1's removal of the job CONDITION. The
condition stays; only the display state and its token go. `gentle` prevails while
a job waits (the `orchestrating` marker), `computeNativeState` keeps no job input,
and the counter is TTL-bounded and fail-open (S6) so the latch cannot recur.

L14 (verification): full local CI green — `node --test tools/*.test.js` 643/643,
`node --check` 18 files, `shellcheck -x scripts/release-*`, TOML manifest, and the
retirement grep (`gentle_jobs_v1|gentle_title_job|RETIRED_JOBS_TOKEN|JOBS_TOKEN`)
empty with exit 1. Diff: 158 insertions, 854 deletions.

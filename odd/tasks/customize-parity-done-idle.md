# Customize parity, done→idle sequence and a notifications toggle

Feature: make the plugin's Customize panel visually match Gentle Shell's own,
guarantee the `done` → `idle` sequence with its finish notification, and expose
an on/off switch for the plugin's notifications.

## Specs

S1. «esta mal customize deberia verse asi [Image#3]» — the plugin's Customize
panel must use the Shell's layout: one left `CATEGORIES` list, one right pane
headed `<Category> · n/m` with the setting rows, no separate preview band, and
the Shell's footer/keys (`Click · ←/→ or Tab panes · ↑/↓ move · Enter apply ·
p profiles · Esc close`) instead of the current
`←/→ or Tab panes · ↑/↓ or j/k move · Enter toggle · Esc close` plus
`Preview · …` line.

S2. «cuando termina todo debe pasar a done y luego de un rato a idle» — a
session that completes its work must publish `done` first and only become
`idle` after a delay. `done` may never be skipped. «igual recuerda que no pasa a
done y luego idle hasta terminar todo, creo que eso estaba bien si, o sea,
terminar sesion principal, y sin agents o jobs pendiente» — `done` requires the
principal session to be finished AND no delegated agents AND no pending jobs;
until then the row must not read `done` or `idle`.

S5. «Igual agrega el status job de color rosa, que aparece solo si no tiene
agentes delegado y cuando principal se detuvo, o sea, aparece cuando termino
todo menos uno o mas jobs pendiente (en este estado si son mas de un job los
pone en parentesis (n) la cantidad)» — a pink `job` state shown only when the
principal settled and no delegated agents run while one or more background jobs
are still pending, with the pending count in parentheses when it is above one.

S3. «No me lanzo la notificacion de terminado, nose si esta mal o es porque se
salta estado done» — the finish notification must fire when the transition to
`done` happens.

S4. «hay que agregar ahi a customize en herdr agents la opcion para apagar/prender
las notificaciones del plugin este» — Customize must offer a row that turns the
plugin's notifications on and off.

## Design notes

D1. The producer only ever publishes native `working|blocked|idle`
(`extensions/gentle-herdr-state.ts:1035`), and the consumer's `done` branch
requires the host to report `agent_status === 'done'`
(`herdr-plugin/lib/gentle-tokens.js:782-793`). The host owns that status and
there is no evidence it ever emits `done`, so today `done` is unreachable and
the row jumps from `working` straight to `idle` — that is the reported defect,
not a regression. S2 therefore needs a synthesized finish signal owned by the
producer, not the host's vocabulary.

D2. Finish signal: the producer publishes a fresh token at the settle edge
(principal settled, no delegated agents, no pending jobs) carrying an expiry;
the consumer shows `done` while it is fresh and `idle` afterwards. The delay
lives in the token expiry (no new timer), defaults to 60 s and is overridable.

D3. S3's notification must hang off that synthesized `done` edge, not off
`working -> idle` as it does today
(`extensions/gentle-herdr-state.ts:3241-3252`).

D4. S5's `job` state reads the existing Gentle Shell jobs snapshot
(`jobsSnapshot` / `runningJobCount` / `JOBS_SIDEBAR_EVENT`,
`extensions/gentle-herdr-state.ts:2504-2541`) and must outrank `done`: the
consumer's `done` branch also needs the job input, which today it lacks.

## Tasks

- T1 (S1) Port the Customize layout and footer to the Shell's shape.
  Route: worker. Commit: one.
- T2 (S2, S3) Guarantee `done` then delayed `idle`, and fire the finish
  notification on that transition. Route: worker. Commit: one.
- T3 (S4) Add the notifications on/off row. Route: worker. Commit: one.
- T4 (S5) Add the pink `job` state with its pending-job count. Route: worker.
  Commit: one.
- T5 Verify (S1-S5), release 1.1.0 and reinstall. Route: parent.

Order: T2 and T4 first (same files: producer tokens, consumer reducer, pink
row), then T1 and T3 (customize renderer and the toggle row), then T5.

## Log

L1 (user, verbatim): «esta mal customize deberia verse asi [Image#3].

ademas el cambio de estado esta mal, cuando termina todo debe pasar a done y luego de un rato a idle. No me lanzo la notificacion de terminado, nose si esta mal o es porque se salta estado done.

Igual hay que agregar ahi a customize en herdr agents la opcion para apagar/prender las notificaciones del plugin este»

L2 (parent, evidence): the installed artifacts are now the published ones —
`npm:herdr-gentle-shell@1.0.0` in `~/.pi/agent/npm` and the Herdr plugin from
`jonasotoaguilar/herdr-gentle-shell/herdr-plugin@herdr-v1.0.0` — so this feature
reaches the user only through a new release plus a reinstall, and running Pi
sessions need `/reload`.

L3 (parent, delivery slice): one PR for the whole feature, `size:exception`,
linked to issue #97. Three commits keep the review separable — `d00a09c` states
(S2, S3, S5), `fab624f` Customize parity and the notifications row (S1, S4),
`c5e31b9` the 1.1.0 bump — roughly 1780 authored lines total. Splitting further
would cut through `extensions/gentle-herdr-state.ts`, `README.md` and `DESIGN.md`,
which every unit edits, so the slice boundary is the PR itself.

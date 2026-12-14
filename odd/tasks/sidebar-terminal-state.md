# Sidebar terminal state: one state dir, no premature done, done until viewed

Feature: fix the state-directory split that left the sidebar updating only on the
polling fallback, stop the pane from reporting a terminal Herdr status while
work is still live, and hold `done` visible until the human actually looks at the
pane.

Branch `fix/sidebar-terminal-state`, worktree
`/home/jona/dev/projects/herdr-gentle-shell-worktrees/fix-sidebar-terminal-state`.

## Specs

S1. One state directory. The Herdr-spawned daemon (which receives
`HERDR_PLUGIN_STATE_DIR`, currently
`~/.local/state/herdr/plugins/herdr-gentle-shell`) and every producer/helper that
runs without it (Pi extension, `lib/*`, `bin/*`, which resolve
`~/.local/state/herdr/plugins/herdr-gentle-agents`) MUST always resolve the SAME
directory, so the producer's `gentle-status.refresh` flag reaches the daemon.
The stored canonical directory wins whenever it holds any file of the known
family; the injected directory is used only when neither holds a known file
(fresh install). A single stray known file in the injected directory may never
win, and the choice may never become self-perpetuating (the daemon writes its
pidfile into the directory it resolves, which is what locked the split in
place). The five resolvers keep byte-identical known-file families:
`extensions/gentle-herdr-state.ts` (`sidebarEffectiveDir`), `lib/perf-trace.js`,
`lib/gentle-sidebar.js`, `herdr-plugin/bin/gentle-status.js` (`stateRoot`),
`herdr-plugin/lib/gentle-diagnostics.js`.

S1c. An injected state directory is honoured only when it IS a directory this package owns: its
basename equals the active plugin id (`herdr-gentle-shell`) or the stored canonical
segment (`herdr-gentle-agents`), AND it is the path this package derives from the
resolved state home. A basename match under a DIFFERENT root is ignored, because it is
exactly the case that splits the daemon (which receives the variable) from the
producer (which derives the active-id candidate from its own state home): independent
verification of the final pass found an owned basename under another root selecting
there while a context without the variable selected the XDG canonical dir. Any other injected path — a third plugin id, a stale
name from a future or past rename, a dev/linked id — is IGNORED and the stored canonical
directory is used, because honouring it is exactly the case that splits the daemon (which
receives the variable) from the producer (which does not): independent verification of
T7 found that an unrelated populated injected directory containing `gentle-status.pid`
wins for the daemon while the extension resolves the stored dir. A future rename keeps
working because the active id is a constant in this package, updated together with the
manifest, and every context derives the same candidate names; an explicit
`GENTLE_STATUS_STATE_DIR` continues to win unconditionally.

S2. User report, verbatim: "otro bug que nose si lo proboca el mismo es que
cuando terminaba subagentes ero habia job en espera seguai en status gentle pero
como que mandaba a herdr status (done [Image#4] el circulo salia como ticket, lo
cual tiraba notificacion y no deberia pasar en ese caso hasta terminar real"

S3. User rule, verbatim: "o sea cuando job termine y gentle tambien) (pues al
terminar un job o sub agetne manda mensaje a agente lo que lo reactiva asi que
tiene que estar todo detenido y sin pendientes para pasar a done)"

S4. Terminal gating. No producer path may report a terminal status to Herdr
(`done`/`finished`/native `idle` that Herdr presents as finished) or mint the
display `done` while any of the following is live: a queued or running subagent,
a pending human-wait leg, or a live background job whose snapshot is fresh and
session-owned. `odd/tasks/restore-done-idle.md` S4 removed this gate from the
native state on the grounds that the then-unversioned snapshot carried no
liveness proof; `restore-done-idle.md` S6/T5 replaced that with a
freshness-bounded snapshot, so the same freshness-bounded condition now gates
the native terminal state AND the display. A stale or foreign snapshot is zero
and may never block the terminal state. Finishing a job reactivates the agent by
message: the terminal state happens only when nothing is stopped-ward pending.

S5. Display and native must agree. A pane may never render a non-terminal
display (`gentle`, a role word) while it reports a terminal native status, nor
the reverse. The green check circle and the host notification are symptoms of
this disagreement and must not occur while S4 blocks the terminal state.

S6. Done until viewed, verbatim: "otro cambio que me gustaria es que al terminar
o sea pasar a done, permanezca en ese estado done y cuando me mueve en herdr a
ese panel ahi recien entra el contador que no recuerdo cuanto era, diria que
5seg y luego de eso pasa a idle, o sea que permance en done hasta ver/abrir el
agente."

S7. Fallback cap, verbatim: "Igual con un fallback que luego de 30min sin verlo
en estado done igual pasa a idle aunque no lo haya visto, para que no se quede
ahi eternamente."

S8. Cap value: 15 minutes, not the proposed 30. Rationale: the marker answers
"which finished panes have I not reviewed yet", so a cap longer than a normal
stretch of work makes the marker lie (a pane finished 25 minutes ago during active
work would still read `done`). 15 minutes covers stepping away, switching
workspace or reading another pane, and keeps the marker trustworthy. One
environment variable overrides it (`GENTLE_DONE_UNSEEN_CAP_MS`, clamped like the
existing `JOBS_SNAPSHOT_TTL_MS`); the 5-second dwell after the pane is viewed is a
separate constant. If the human prefers 30, S8 is amended and logged, and only T3
reopens.

S9. Viewed means observed by the human, per pane: the pane's own snapshot reports
`focused: true` after the finish was minted. This is verified available: `herdr
pane list` returns `focused` per pane on the same socket surface the daemon
already reads every cycle, so no new event and no new API is needed; the daemon's
poll/fast cadence bounds detection. The 5 s dwell starts at that observation, the
unseen cap starts at the mint, and a second look changes nothing because the row
is already `idle`. Done state is per pane and per session: a new turn that
reactivates the producer (a fresh beat, a delegated unit, a settled job message)
clears the held `done` immediately, and `resetSessionState()` clears it too. The
hold lives in the row's own token, which decides the rendered text; it must not
depend on the host's own mapping (Herdr documents that a native `done` "becomes
`idle` once you look", which our hold must neither require nor contradict). Never
emit a `done`/`finished` token Herdr would turn into a second notification.

S10. No dual publishers and no regression of the established vocabulary: the pink
generic `gentle` remains the no-delegation working display, a live job keeps the
pink marker while it holds the terminal state, and the consolidated `(n)`
subagent count is unchanged.

S11. Count in-flight delegates. User report, verbatim: "ahí ejecuto 2 subagentes
pero no sale \"explorer (2)\" sino que solo explorer, sera porque esta sincrono\"
(no lanzo en background) o quizas porque los lanzo usando codemode o quizas
porque uso codemode pero lanzo ahi 2 o mas a la vez?" Verified cause: the `(n)`
source is `runningSubs()` (TaskStore entries with `status === "running"`), while a
task-mode (synchronous) `subagent_run` creates no TaskStore record until it
returns its tool_result, so it contributes only the display-only role hint.
Live proof: an in-flight explorer in pane `wHE:p1` published `gentle_roles_v1:
explorer`, `gentle_pending_v1: …:explorer:…` and `gentle_work_v1: …:0:…` (count
zero). Rule: the count that renders the `(n)` suffix must be the union of running
TaskStore records and distinct in-flight `subagent_run`/`subagent_continue` calls
the store does not list yet, deduplicated by call id so a background run that
appears in both is counted once. Two in-flight synchronous delegates of the same
role therefore render `explorer (2)`. The hint must decrement on tool_result,
cancellation, and settle; the counting change may never weaken the terminal
gating of S4 (an in-flight call already blocks the terminal state through the
pending-call leg), and it never counts a call that is no longer in flight.

S11b. Dedupe survives a missing correlation id. A `gentle-agents.result` message that
announces a task as RUNNING for an agent must consume one UNBOUND in-flight launch of
that same agent (oldest first), because an in-flight call carries no task id until its
tool_result. Per agent the count is `max(running records, unbound in-flight launches)`
and the total is the sum across agents, so one delegate announced by both paths counts
once, while two genuinely distinct launches still count two. Ambiguity resolves
conservatively against double-counting but may never hide real work: a second launch
of the same agent with only one record still contributes two.

S12. The settle edge may not disagree. The user rule in S3 already requires a
terminal state only when everything is stopped with nothing pending. When a settle
happens while a `subagent_run`/`subagent_continue` call is still in flight and its
result never arrives, the native state is already held non-terminal for one finish
hold (`settledPendingHeld()`, `extensions/gentle-herdr-state.ts:2990`, raised at
`:4543`) while the display can still mint `done` on that same beat
(`:3520-3535`): the row reads `done` beside a non-terminal native status. Rule: the
`done` mint and the `orchestrating` marker are gated by the same held condition, and
the hold's expiry arms one beat so the terminal state lands after the latch
releases instead of waiting for an unrelated event. The hold is released only when
the LAST in-flight launch resolves (or the settle's pending set is empty), never
by any single result: with two concurrent launches, the first result must not
release the hold while the second is unresolved. The retained set is the UNION of
every still-unresolved launch id across all settles of the episode, so a re-settle
never drops an unresolved id, and a duplicate or redundant settle releases
nothing. A settle that retains NEW in-flight launches may extend the deadline —
new work means the pane is not finished — but the hold stays clamped
(`doneHoldMs`, max 300 s per episode) and a settle that adds no new launch id may
never extend anything.

## Tasks

- T1 resolver convergence: invert the preference in the five resolvers so the
  stored canonical directory wins over a stray known file in the injected one,
  keep the known-file families identical, and add tests pinning the trapped case
  (injected holds one orphan known file, stored holds the family -> stored wins;
  neither holds one -> injected; explicit `GENTLE_STATUS_STATE_DIR` always wins).
  (S1) commit: pending
- T2 terminal gating: gate the native terminal report and the `done` mint on the
  freshness-bounded live-work condition so the display and the native state
ernal agree, and prove with tests that a live/pending job never yields a terminal
  report or the finish notification while a settled session with no pending work
  still does. (S2, S3, S4, S5) commit: pending
- T3 done until viewed: hold the `done` display after the mint until the pane is
  observed as the focused pane, then a 5 s dwell and the recede to `idle`, with
  the 15-minute unseen cap as fallback; clearing on reactivation and on session
  reset. (S6, S7, S8, S9, S10) commit: pending
- T4 docs: update the sidebar/control docs and the environment-variable list for
  the cap and the viewed rule, next to the behaviour. (S8, S9) commit: pending
- T5 in-flight count: make the `(n)` source the union of running TaskStore records
  and distinct in-flight `subagent_run`/`subagent_continue` calls, deduplicated,
  with the decrement paths pinned by tests (tool_result, cancel, settle) and the
  terminal gating of S4 unchanged. (S11) commit: pending
- T6 docs: the count rule and the synchronous-launch note, next to the behaviour.
  (S11) commit: pending
- T7 fresh-install convergence: make the stored canonical directory the final
  fallback and let the extension resolve the active plugin id directory
  (`plugins/herdr-gentle-shell`) among its candidates, so a fresh install and a
  legacy injected-only install never split the producer from the daemon; add the
  cross-context regression test (injected env vs no env resolve the same dir).
  (S1b) commit: `409e8fb`
- T8 unknown injected path: honour `HERDR_PLUGIN_STATE_DIR` only when its basename
  is the active plugin id or the stored segment; any other injected path falls
  back to the stored canonical directory, with a regression test pinning the
  unrelated-populated-injected case (daemon and producer must agree). (S1c)
  commit: pending
- T9 settle-edge agreement: gate the `done` mint and the `orchestrating` marker on
  the same held condition the native state uses, and arm a beat at the latch
  expiry so the terminal state lands after it releases. (S12) commit: `2d4c68a`
- T9b hold release with concurrent launches: release the settle hold only when the
  LAST in-flight launch resolves, never on any single result; RED pin = two
  concurrent `subagent_run`, settle, one failed result -> native stays non-terminal
  with zero mints and zero finish envelopes. (S12, S3) commit: `2a57b93`
- T9c union retained set: the hold keeps the union of every still-unresolved launch
  id across all settles of the episode, so a duplicate settle and a re-settle that
  adds a second launch both keep holding; a settle adding no new launch never
  extends the deadline, which stays clamped per episode. RED pins = the
  duplicate-settle and the new-settle-replacement probes. (S12, S3) commit: `4674460`
- T5b correlation-free dedupe: implement S11b (per-agent max of running records and
  unbound in-flight launches, oldest-first consumption) so a background launch
  announced through `message_end` while its own call is in flight counts once; RED
  pin = the verifier's `S11: a background START overlapping its launch counts once`,
  plus the ambiguity pins (two launches with one record -> 2, two records -> 2, a
  record for another agent consumes nothing). (S11b) commit: pending
- T10 verification-depth gaps: turn the independent verifier's uncovered interactions
  into durable tests — a byte-identical known-file family pin across all five
  resolvers, cross-consumer path-edge pins (relative, symlinked and file-valued
  `XDG_STATE_HOME`, absent foreign injected directory) for every consumer, and a
  daemon-level two-pane view-ledger test (two panes, independent dwell, repeated
  focus, expiry, token clear). (S1, S1c, S9, S10) commit: pending

## Log

L1. User request, verbatim: "bien hay que corregir el bug. otro bug que nose si
lo proboca el mismo es que cuando terminaba subagentes ero habia job en espera
seguai en status gentle pero como que mandaba a herdr status (done el circulo
salia como ticket, lo cual tiraba notificacion y no deberia pasar en ese caso
hasta terminar real, o sea cuando job termine y gentle tambien) (pues al terminar
un job o sub agetne manda mensaje a agente lo que lo reactiva asi que tiene que
estar todo detenido y sin pendientes para pasar a done). Igual otro cambio que
me gustaria es que al terminar o sea pasar a done, permanezca en ese estado done
y cuando me mueve en herdr a ese panel ahi recien entra el contador que no
recuerdo cuanto era, diria que 5seg y luego de eso pasa a idle, o sea que
permance en done hasta ver/abrir el agente. Igual con un fallback que luego de
30min sin verlo en estado done igual pasa a idle aunque no lo haya visto, para
que no se quede ahi eternamente. Que te parce? asi sabre cuales que los que
termino aun no reviso. (30 mion te parece bien o es mucho o muy poco?)"

L2. Live evidence for S1 (this session, 2026-11-11): the daemon launched by
Herdr wrote `gentle-status.pid` in `~/.local/state/herdr/plugins/herdr-gentle-shell/`
while the producer wrote `gentle-status.refresh` in
`~/.local/state/herdr/plugins/herdr-gentle-agents/` (mtime advancing every beat);
the daemon never consumed the flag. The injected directory won because it held a
stray `gentle-interruptions.json` (221 B, October record for pane `wFJ:p1`),
member of the known family. Operational unblock applied: stray file moved aside
and the daemon restarted without the injected variable, so the refresh flag was
consumed in under 3 s. This is the reproduction T1 must keep from returning.

L3. Regression origin for S4: `odd/tasks/restore-done-idle.md` S4 ("No producer
path may hold a session non-terminal on a `gentle-ai:jobs-sidebar` snapshot ... it
may never gate `done`, the `orchestrating` marker, or the native state") combined
with S5 (job alive -> pink `gentle` held) produced the disagreement: row `gentle`,
native terminal, host check + notification.

L4. Decision (regression scope): this document's S4 narrows and supersedes
`restore-done-idle.md` S4 for the NATIVE state only. The reasoning of that
sentence still stands for the unversioned snapshot it was written against; that
document's own S6/T5 replaced it with a freshness-bounded, session-owned counter,
which is the condition S4 here gates on. Stale or foreign job data stays inert and
may never block the terminal state. The `orchestrating` marker and the display
vocabulary are unchanged (S10).

L5. Feasibility evidence for S9 (live, 2026-11-11): `herdr pane list` returns
`focused: true|false` for every pane together with `agent_status`, `revision` and
the `gentle_*` token map, i.e. the focus fact travels on the same snapshot surface
the daemon already polls. Recorded so T3 never assumes an unavailable focus event
and never invents a heuristic "a later beat means viewed" proxy.

L6. User report for S11, verbatim: "otro bug es mira, ahi ejecturo 2 subagentes
perno no sale \"explorer (2)\" sino que solo explorer, sera porque esta sincrono\"
(no lanzo en background) o quizas porque los lanzo usando codemode o quizas
porque uso codemode pero lanzo ahi 2 o mas a la vez?"

L7. Evidence for S11 (live tokens from `herdr pane list`, pane `wHE:p1` while two
synchronous `subagent_run` calls were in flight through codemode):
`gentle_roles_v1: explorer`, `gentle_pending_v1: <ref>:explorer:<ts>`,
`gentle_work_v1: <ref>:0:<ts>`. The role hint proves the nested calls reach the
producer; the zero count proves `runningSubs()` ignores them. Code comment
`extensions/gentle-herdr-state.ts:3178-3181` states the reason (task-mode launches
have no TaskStore record until tool_result). codemode is therefore not the cause.

L8. Coordination, pre-existing work: branch `fix/running-count` (commit `30b9a85`,
based on `1dc5116`, main is NOT its ancestor) carries finished, unmerged work on
the same count surface (`odd/tasks/running-count-fidelity.md`: count/roles/names
from the presence snapshot). It must land before or together with T5, because T5
edits the same functions; the sequencing is the human's call.

L9. Independent verification of T1 (verdict: S1 partially unmet) and its two
findings. (a) Fresh install: `herdr-plugin/bin/gentle-status.js:360` selects and
creates the injected directory while `extensions/gentle-herdr-state.ts:1658`
selects the absent stored directory, so the producer's refresh write at
`extensions/gentle-herdr-state.ts:1703` fails and polling remains the fallback;
the proposed failing assertion is a cross-context probe
(`SIDEBAR.stateDir({XDG_STATE_HOME})` must equal `SIDEBAR.stateDir({XDG_STATE_HOME,
HERDR_PLUGIN_STATE_DIR})` on a fresh fixture). This is S1b, tracked as T7. (b)
Mixed install: a stale stored known file beside a CURRENT injected disabled
`gentle-sidebar-mode.json` now makes the daemon read the stored missing-mode
default (enabled) and ignore the injected Moshi flag. Decision: accepted, because
the Pi extension never received the injected variable and therefore already read
the stored directory before this change, so effective behaviour is unchanged and
the two contexts are now consistent; the stored directory is authoritative for
the mode flags, and the sidebar control rewrites them there.

L10. Delivery slice boundary (recorded for the delivery strategy). Commits on
`fix/sidebar-terminal-state` since `main`: `5b8e6f6` T1 resolvers, `de6651b`
merge of main into `fix/running-count`, `1e80d77` merge of `fix/running-count`
(count fidelity), `409e8fb` T7 fresh-install convergence. About 875 authored
lines in four units, past the ~400-line review slice, so the delivery must be
chained (one reviewable slice per unit) rather than a single PR. Slice 1 = T1,
slice 2 = count fidelity, slice 3 = T7; T2/T3/T5 with their docs form the
following slices. The order keeps each high-risk unit (`Risk: item 3` on T1 and
T7) in its own commit and its own verification.

L11. The first independent verification of T7 was blocked before running any
probe: it snapshotted the worktree while the T7 commit and clean tree were being
created, so the branch tip it read was the previous merge commit. Re-verified
once against the committed candidate; the block was a sequencing race, not a
verifier failure.

L12. T7 verification verdict: S1b met (fresh and legacy active-id converge, edge
derivations probed, 30/30 tests). S1 unmet as an absolute guarantee: an UNRELATED
populated injected directory holding `gentle-status.pid` is selected by the daemon
(`herdr-plugin/bin/gentle-status.js:345`) while a producer without the variable
resolves stored (`extensions/gentle-herdr-state.ts:1665`). Decision recorded as
S1c/T8: an injected path is honoured only when its basename is the active plugin
id or the stored segment; anything else falls back to stored. Not introduced by
T7 (the probe could not run against `HEAD^` in the linked worktree), but it
contradicts S1's "always", so it is fixed rather than documented away.

L13. Slice boundary update. The delivery slice recorded in L10 grows by: `e589b70`
T2 (native terminal gating, slice 4). Six commits and about 1146 authored lines
now, so the delivery stays chained: slice 1 T1, slice 2 count fidelity, slice 3
T7, slice 4 T2, with T8/T9/T3/T5 and their docs as further slices. Each high-risk
unit (`Risk: item 3`) keeps its own commit and its own independent verification.

L14. T2 worker's residual finding, decided as S12/T9: at the settle edge a stranded
in-flight `subagent_run` can leave the native status held non-terminal
(`extensions/gentle-herdr-state.ts:2990`, raised at `:4543`) while the display
mints `done` on the same beat (`:3520-3535`). That is a display/native
disagreement and a premature finish against the user's own rule (S3), so it is
fixed rather than deferred; it also needs the latch expiry to arm a beat, or the
terminal state never lands.

L15. Independent verification of T9 (in the consented ordinary clone, since the
linked worktree preparer rejects it). Verdict: S5 met for every probed edge, S12
and S3 unmet through one blocker, and this matrix passed — native states / distinct
done mints / finish envelopes: expiry with no result `[idle]`/1/1; result before
expiry `[idle]`/1/1; result after expiry `[idle]`/1/1; `agent_start` during the
hold `[]`/0/0; session reset during the hold `[idle]`/0/0; two settles `[idle]`/1/1
with two metadata frames republishing the same mint; `ask` during the hold
`[blocked]`/0/0; the 300000 ms clamp and fresh/stale/foreign jobs unaffected.
BLOCKER (T9b): `extensions/gentle-herdr-state.ts:4374` releases the whole hold on
ANY launch result. With two in-flight `subagent_run`, a settle and only the first
failed result (300 ms of a 3000 ms hold), the candidate emits native `idle`, one
`done` mint and one finish envelope while the second launch is unresolved. The
same probe on `2d4c68a^` emits no native `idle` in that window, so the premature
native terminal report is change-caused while the premature display mint is
pre-existing. Fixed as T9b (commit `2a57b93`); the verifier supplied the regression
pin (`S3/S12: one result cannot release another pending launch`).

L16. Second finding, decided IN SCOPE as T9c although pre-existing on both
`2a57b93` and `0550629`. With launch `a` unresolved and a 1200 ms hold, a DUPLICATE
`agent_settled` at 300 ms produced, by 950 ms, native `idle` / 1 done mint / 1
finish envelope on BOTH revisions. Cause: `applySettled` clears the retained launch
set (`extensions/gentle-herdr-state.ts:3083-3088`) while `pendingCalls` was already
cleared by the first settle (`:4646`), so the redundant settle wipes the evidence
that `a` is still in flight. Decision: S12 is the user's rule (everything stopped,
nothing pending), so the baseline behaviour is not a defence; T9c fixes it.
Acceptance: with `a` unresolved and a duplicate settle during the hold, native
stays non-terminal with ZERO done mints and ZERO finish envelopes until `a`
resolves or the bounded hold expires, and then exactly one native `idle`, one done
mint and one envelope.

L18. Verification of T8 and T3 (ordinary clone, HEAD `4674460`): no reproduced
product defect and all four suites green (36/36 state-dir, 150/150 tokens, 22/22
status-events, 48/48 done). Verdicts: S6, S7, S8 met; S1c, S1, S9, S10 met only
partially, because the independent probes covered the sidebar and diagnostics
consumers but not all five, did not compare the five known-file arrays
byte-for-byte, and did not exercise two panes through the daemon itself. Decision:
close those gaps with durable tests rather than another verification run — T10.
The verifier's known limitation stands and is accepted as low severity: the view
ledger lives in daemon memory, so a restart while a finish token is still fresh
can show `done` once more for one dwell; it cannot mint a second finish.

L20. Delivery plan, final. Branch `fix/sidebar-terminal-state` holds 16 commits over
`main` (about 3900 authored lines), so delivery is a CHAIN of reviewable slices,
never one PR: (1) state directories — T1 `5b8e6f6`, T7 `409e8fb`, T8 `968c4c5`;
(2) count fidelity merge — `de6651b` and `1e80d77` (pre-existing unmerged work now
integrated); (3) terminal status truth — T2 `e589b70`, T9 `2d4c68a`, T9b `2a57b93`,
T9c `4674460`; (4) done until viewed — T3 `0550629` plus the ported verifier probes
`120ac70`; (5) in-flight count — T5/T5b; (6) verification depth — T10 `d8a73ae`;
(7) docs — T4/T6 `9560efb`. Cross-cutting commits (`d8a73ae` state-dir pins and
daemon ledger, `9560efb` both doc units) are named so the chain owner knows where
they sit. Opening, splitting and merging the PRs is the human's decision; the branch
stays unmerged and unpushed until they ask.

L21. Final independent pass (clone, HEAD `041a7c4`, 18 files / 3653 insertions /
366 deletions). Suite: 824 tests, 823 passed, 1 failed —
`tools/gentle-status-events.test.js` "an unreadable group logs at most one bounded
line, saw 6". Verdicts: A unmet, B/C/D partially verified. Findings and decisions:
(a) A unmet — an injected path whose basename is owned but whose root is not the one
this package derives still splits the daemon from the producer
(`lib/gentle-sidebar.js:92-96` qualifies on basename alone). Decision: tighten S1c
(T12) to require the derived path, not just the basename, so convergence holds by
construction. (b) The failing test is a test defect, not production: its noise filter
`/gs|process/i` matches the sandbox path (the verifier's scratch contains `gsv`), so
unrelated stderr lines mentioning the path count as noise; it passes in a clean
sandbox and fails when TMPDIR happens to contain that substring. Decision: fix the
assertion to match its own message instead of a path-collidable substring, with a
deterministic RED by pointing TMPDIR at a `gsv` path (T13), and port the verifier's
ready-to-commit live-job/two-launch probe in the same pass. (c) The commit count is 16
(`git rev-list --count main..HEAD`), not the 14 the verifier reported.

L22. Closure tally. 20 commits over `main`, about 4500 authored lines, branch
unpushed and unmerged. Final suite: 836 tests green after the ported derived-path probe
(835 before it). Units landed: T1, T7, T8, T12 (state directories); the pre-existing
count-fidelity work merged in (`de6651b`, `1e80d77`); T2, T9, T9b, T9c (terminal
status truth); T3 (done until viewed) plus the ported settle probes; T5, T5b (in-flight
count and correlation-free dedupe); T10 and the ported independent probes (durable
coverage of the verification gaps); T4, T6, T14 (docs). Accepted limitations, stated so
they are never rediscovered as bugs: the viewed ledger lives in daemon memory, so a
restart while a finish token is fresh can show done once more for one dwell; the
300 s episode ceiling is proven by deadline arithmetic, not wall clock; a silent
background job older than the snapshot TTL counts as zero (deliberate fail-open); two
processes with different XDG_STATE_HOME or explicit overrides can still diverge because
a path comparison cannot reconcile independently resolved homes; and nothing was
observed against a live Herdr UI (all proofs are wire-level frames and envelopes).
Delivery remains a chain of slices per L20, extended by T12/T13/T14 and the ported
probes; the human decides the PRs.

L19. Verification of T5 (clone, HEAD `d8a73ae`): suites green (125/125 state,
51/51 done, 150/150 tokens) and the reported scenario fixed — two synchronous explorers
render `explorer (2)` on HEAD versus count 0 / bare `explorer` on the T5 parent.
Verdict S11 UNMET for one boundary sequence the verifier reproduced itself: one
`subagent_run` still in flight when a `gentle-agents.result` message_end announces its
running task yields count 2 and `explorer (2)` for a single delegate (the T5 parent
reported 1). Cause: the pending run has no task id to match the lifecycle record
(`extensions/gentle-herdr-state.ts:3397-3402`). The verifier could not establish that the
live upstream emits an active START before the tool result, nor rule the race out.
Decision: IN SCOPE — S11's own rule requires the background record and its in-flight
call to count once — so it is fixed as T5b (S11b) instead of accepted as a known race.

L17. Third finding, same root, also IN SCOPE inside T9c. Hold 1200 ms; call `a`;
settle#1; at +600 ms call `b` and settle#2; at +750 ms (1350 ms since settle#1)
still nothing; then `b`'s failed result emits native `idle` / 1 mint / 1 envelope
while `a` is unresolved. Cause: a re-settle REPLACES the retained set
(`applySettled` `:3083-3088` with the capture at `:4643-4655`), so settle#2 kept
only `b`. Decisions: (i) the retained set is the UNION of every still-unresolved
launch id across the episode's settles; (ii) a settle retaining NEW in-flight
launches may extend the deadline, because new work means the pane is not finished,
but the hold stays clamped per episode (max 300 s) and a settle that adds no new
launch id never extends anything; (iii) a duplicate or redundant settle releases
nothing. Acceptance: resolving `b` alone must not produce native `idle`, a done
mint or an envelope while `a` is unresolved.

L23. Delivery and release. The chain merged through PR #124 (merge commit `b5c2608` on
`main`, ancestry verified: `c27ce66` is an ancestor). Release target **1.6.0**, both tag
series (`pi-v1.6.0` publishes the npm package plus the GitHub Release, `herdr-v1.6.0`
publishes the GitHub Release only). Release prep is **T15**: align `package.json`,
`package-lock.json` and `herdr-plugin/herdr-plugin.toml` to 1.6.0 and run
`scripts/release-preflight` for both series before tagging. Known CI flake to declare in
the release notes: `tools/gentle-herdr-state.test.js` "T2: activity inside the lost-settle
window keeps the session working" failed once on the tracker run (43148769425) and passed
on re-run.

L24. Released. `main` = `478a1f9` (merge of PR #125, which carried the 1.6.0 version bump;
the chain landed earlier as PR #124 = `b5c2608`). Tags `pi-v1.6.0` and `herdr-v1.6.0` both
point at `478a1f9`; their Release runs `43150210361` and `43150210027` finished
`completed/success` (preflight + publish). Artifacts verified: npm `herdr-gentle-shell@1.6.0`
with dist-tag `latest = 1.6.0`; GitHub Releases `pi-v1.6.0` (marked Latest) and
`herdr-v1.6.0`, no assets by design. Notes curated in place on both releases (the
automatic notes left the tag name as the title). Chain record: #114 #115 #117 #119 #116
#118 #120 #121 #122 #123 (children) → #124 (tracker) → #125 (version bump).

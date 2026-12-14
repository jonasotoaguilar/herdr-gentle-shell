# Restore the Customize panel
Delivered on fix/restore-customize-panel; merge commit c405e1a on main.

## Specs
S1. «teniamos un panel flotante, lo teniamos listo»
S2. «recuperalo»

## Tasks
T1 | S1,S2 | done: recovered the floating two-pane panel from 0e92869, reduced to the current switches; commit 0885241, merged as c405e1a | commit 0885241
T2 | S1,S2 | done: independent verification (218 render checks, refusal parity), B1 corrected and re-verified, full suite 650 passing before merge | commit 0885241
T3 | S1,S2 | done (merged, not green-washed): the producer flake was root-caused and fixed as its own commit rather than retried | commit 72d6638
T4 | S3,S4 | done: each switch is one toggle row; independent verification confirmed the contract | commit 62d8856

## Log
L1. «recuperalo»
L2. «teniamos un panel flotante, lo teniamos listo, porque lo modificaste»
L3. The previous implementation was removed from main in the cleanup; it remains in commit 0e92869:extensions/gentle-worktree-tools.ts. Current settings and side effects live in extensions/gentle-herdr-state.ts. Do not restore migrated worktree/ODD/issues functionality.
L4. «nose porque tengo que andar pidiendo siempre lo que ya pedi»
L5. Worker recovered the panel from 0e92869 with two current settings; focused 38/38 and suite 646/646 passed. package-lock.json regeneration was excluded from the commit.
L6. Independent verifier confirmed wide/narrow geometry (218 render checks) and found one blocker: an inconclusive sidebar state skipped the baseline repair attempt and changed the refusal text/level.
L7. B1 corrected with RED/GREEN regressions for menu and overlay; focused 42/42 and suite 650/650.
L8. PR #93 opened with issue #92 approved and size:exception applied; CI green; merged as c405e1a. Main fast-forwarded; Pi package, Herdr plugin and daemon verified on the principal checkout.
L9. Post-merge full suite on main intermittently failed one pre-existing producer test (`N1 RED: real error emits blocked once`, 2 !== 1) while other heavy work ran: 2 failures in the first 3 runs. In a quiet batch main then passed 4/4 (650 tests each) and the test passes 5/5 in isolation on both main and base 3b75802 (base full suite 3/3). Treat as a load-sensitive pre-existing flake, record it honestly, and do not claim the suite is deterministically green.
L11. PR #95 delivered the toggle row (62d8856) plus the producer fix (72d6638) and merged as 7c8dfda; main pulled, Pi package and Herdr plugin verified on the principal checkout, daemon unchanged, 652 tests pass on main. Root cause of the flake: a beat landing inside the socket round trip re-queued the in-flight report, which drained again with a fresh seq; dedupe now also covers the report on the wire (nativeSending), while genuine transitions and same-seq retries are preserved. Independent verification confirmed both commits, with deterministic RED at the base and green under load. Issue #94 stayed open because the closing reference did not auto-fire.
L10. Restoring the panel is delivered: PR #93 merged as c405e1a, main at c405e1a, Pi package and Herdr plugin links plus daemon verified on the principal checkout, sidebar override current. Running Pi sessions need /reload. Merged worktree fix-restore-customize-panel closed; cleanup and split worktrees remain pending a safe plan.

# Customize: restore Herdr agent notifications (done/ask) as their own switch

The 1.5.0 fix resolved "never mix Moshi with the Herdr agent notifications" by deleting the
second row of `Herdr Sidebar`. The user meant retargeting: the agent done/ask notifications must be
controllable, separately from the Moshi channel, which stays exactly as it is.

Changed areas: `lib/customize-panel.js` (categories and switches), `extensions/gentle-herdr-state.ts`
(apply path and the Herdr-config writer), `tools/customize-panel.test.js` /
`tools/gentle-customize-command.test.js` (pinned surface), `README.md` / `DESIGN.md` (documented shape).

## Specs

S1. Two notification domains, never mixed: Herdr's native agent attention (the done/ask toasts and
their sound) and this plugin's Moshi channel. Each has its own switch and its own storage; a switch
must never read or write the other domain's state (the Moshi flag stays `gentle-moshi.json`; agent
attention lives in Herdr's own config).

S2. «de distinghuir las notificaiones de agentes para done y ask de las de moshi» — the customize
panel shows a `Herdr notifications` category carrying the agent done/ask switches, a
`Moshi notifications` category carrying the Moshi switch, and `Herdr Sidebar` carrying only
`Sidebar agent rows`. Turning the agent notifications off leaves the Moshi flag untouched, and
turning Moshi off leaves Herdr's notification settings untouched.

S3. «el bug que ambos switch apagan/prendia el de moshi y no el que le corresponde a agents» — Off
on the agent notification rows must actually stop Herdr's done/ask attention: no pop-up toast and
no sound. On must restore a working attention setting, never leave it disabled.

S4. Herdr's config is never corrupted. The write is a surgical, TOML-preserving edit of only the
targeted keys (`[ui.toast] delivery`, `[ui.sound] enabled`): unrelated sections, comments, ordering
and values are preserved byte for byte outside the edited line. The original bytes are kept as a
backup, the result is validated before it is accepted, and any failure restores the original content
and reports an error without claiming a change.

S5. The panel shows the real stored value of every row (`On` / `Off` / `Unknown`), read from the
file that actually owns it; an unresolvable or unparsable value is `Unknown` and never a guess.

S6. No dead code and no orphan surface: the standalone Moshi command stays gone, the single Pi
command stays `herdr-gentle:customize`, and the parameter that existed only because a category could
drive another category's switch is either reused correctly or removed.

S7. `README.md` and `DESIGN.md` describe the three categories and state which domain each switch
owns, including that the Moshi channel is separate from Herdr's native done/ask attention.

## Tasks

T1 · DROPPED (L5) · S1,S2,S3,S4,S5,S6 · One end-to-end unit: the Herdr-config attention writer, its apply path in
`extensions/gentle-herdr-state.ts`, and the `Herdr notifications` category with its two rows in
`lib/customize-panel.js`, with focused tests · uncommitted (working tree)
T2 · DROPPED (L5) · S2,S7 · README.md, DESIGN.md · uncommitted (working tree)
T1b · DROPPED (L5) · S4,S5 · verifier blockers B1/B2 + advisories A1/A2 (quoted keys, dotted/inline tables, string
lookalikes, stale comment) · uncommitted (working tree)
T1c · DROPPED (L5) · S4,S5 · durable tests for the hazards the verifier only probed (array-of-tables, duplicate
header, multi-line value, CRLF, quoted both-direction, swallowed append) · uncommitted (working tree)
T3 · all · independent verification by gentle-ai-verify (high risk: writes a foreign app's config) ·
two passes, second pass: no blockers, S1-S7 met · uncommitted (working tree)

## Implementation notes (for the writer)

- Herdr config path resolution already exists and must be copied verbatim rather than reinvented:
`herdrConfigPath()` in `herdr-plugin/bin/configure.js` (`HERDR_CONFIG_PATH`, then `XDG_CONFIG_HOME`,
else `~/.config`/`%APPDATA%`). The extension may not import that file: the single-file deployment
boundary forbids relative imports.
- Atomic write with backup already exists in the same file (`writeAtomic`): temp file in the target
directory + rename, best-effort `<file>.herdr-gentle-agents.bak`. Reuse the discipline, not the managed
block: `[ui.toast]` and `[ui.sound]` are user-owned, so only the targeted key line may change.
- Rows: `Agent notifications (done/ask)` drives `[ui.toast] delivery` (Off = `"off"`, On = the value
previously stored for that purpose, default `"herdr"`); `Notification sound` drives
`[ui.sound] enabled`. A key absent from the file reads as the host default documented by
`herdr --default-config` (`delivery = "off"`, `sound enabled = true`).
- Applying is `herdr server reload-config` (binary from `HERDR_BIN_PATH`, like the Moshi CLI spawn
precedent); a reload failure is reported and never claims the change did not happen on disk.
- Tests must never touch the real `~/.config/herdr/config.toml`: inject `HERDR_CONFIG_PATH` into a
temp directory and use a fixture with unrelated sections, comments and ordering.

## Log

L1: «aparte cuando me borraste las notificaciones, que mierda hiciste en la ultima release, entendiste lo que te pedi, de distinghuir las notificaiones de agentes para done y ask de las de moshi? porque por lo que vi te lo saltaste y directamente eliminaste? apuesto que hasta dejastee ahi el codigo muerto. Cuando te habia pedido arreglar el bug que ambos switch apagan/prendia el de moshi y no el que le corresponde a agents, recuerdas? otro bug, mas encima l mandaste en release»

L2: «arreglalo» — resolves the open choice as: add the real agent-notification control (option 1), do not merely document it away.

L3: Evidence gathered before planning — release 1.5.0 = PR #105 (`a81dc74`): only `793ea8a` touched the panel (11 lines, removed the duplicate `Notifications` row from `Herdr Sidebar`); `/herdr-gentle:moshi` removed in the same range; the Moshi pipeline (flag, enable gate, Pi-hook exclusion, ask-only `notify` in `herdr-plugin/bin/gentle-status.js`) is intact and pinned by tests, so no notification capability was deleted. Herdr owns done/ask attention: `herdr notification` exposes only `show`, `herdr config` has no setter, and the settings live in `~/.config/herdr/config.toml` as `[ui.toast] delivery = off|herdr|terminal|system` and `[ui.sound] enabled`, applied with `herdr server reload-config`.

L4: Delivery evidence (working tree, no commits). Three categories: `Herdr Sidebar` (`Sidebar agent rows` only), `Herdr notifications` (`Agent notifications (done/ask)`, `Notification sound`), `Moshi notifications` (Moshi only). Route memory in `gentle-herdr-notifications.json`, registered in all five state-dir resolvers. Verifier pass 1 found B1 (quoted keys) and B2 (dotted/inline tables) as blockers plus A1 (multi-line string lookalike) and A2 (stale comment); all four repaired by a whole-document TOML scanner that refuses any definition except one bare `key = value` under its own `[table]` header, with a pre-rename whole-document validation gate. Verifier pass 2: no blockers, S1-S7 met, 757 tests green, real Herdr config sha256 identical before/after. Full suite after the durable-test unit and the separate `subagent` placeholder unit: 771 tests, 771 pass, 0 fail (parent re-ran).

L5: «de hecho estan demas, porque usa done y attention, que non als notificaiones nativas de herdr, eliminaria ese swotchj de las opciones customize, esta demas, no dejes leggacy de eso»

L6: Supersedes L2. The Herdr-notifications domain added above is REVERTED before any release: the done/ask attention is Herdr's native behavior (`[ui.toast]`, `[ui.sound]` in Herdr's own config), this package must not offer a switch for it, and nothing of that work may remain as legacy — no switch, no config writer, no TOML scanner, no route-memory state file, no state-dir registrations, no tests or docs describing it. The panel returns to two categories (`Herdr Sidebar`, `Moshi notifications`), and the docs only state who owns the native attention and where it is configured.

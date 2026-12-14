# Agents sidebar: subagent disclosure and Gentle Shell identity

Two repositories: Herdr core (`/home/jona/dev/upstream/herdr`) and this package
(`feat/herdr-cleanup` worktree). Tests: `cargo test` (Herdr), `node --test tools/*.test.js` (plugin).

## Specs

S1. «Actualmente el diseno de agents que tenemos era algo asi

{name} - {agent}
{status} {changes}

y me gustaria cambiarlo

  {name} {agent} ▾
  {status} {changes}
     gentle-explorer · {numero}
     gentle-worker · {numero}»

S2. «donde en vez de poner al lado de status un (n) en parentesis la cantidad de subagentes se ponga una lista desplegable de los subagentes corriendo. El status sigue igual, pero si es mas de un subagente, si son 2 aparte del status se aparece desplegable con los 2 subagentes corriendo, si es solo 1 subagente el desplegable no va ahi basta con el status, el desplegable solo aparece si hay 2 subagente o mas, si hay 2 y uno para y queda 1 activo subagente el desplegable se iria clar opues ya no son 2 o mas.»

S3. «En lista subagente iria solo el nombre del agente, no es como el status que basa el status en agente, aqui iria el nombre completo, es mas simple, y si hay varios de un mismo agente igual lo muestra por sepados no juntos pues son diferentes pero del mismo tipo nomas. Y al lado iria el numero, o sea, si es el tercer subagente que se lanza seria el numero 3.»

S4. «que reconozca gentle-shell y pi para el nuevo diseno (aunque gentle-shell no lo tenemos, tenemos el codigo del repo para agregar que lo reconozca y pinte)»

S5. «le agregamos a readme para instarlo para pi y para gentle-shell.» Both hosts are the same npm package; installation differs only by the host command, so documentation is the whole change for install support.

S6. The web/desktop interface design request is separate and pending; it will consume the same Herdr work but is not part of this document.

## Fixed contract (both sides implement against this)

Token `gentle_subs_v1`, written by the plugin as pane metadata:

- Value: CSV of `<ordinal>:<agent>` entries, oldest launch first, at most 8 entries, at most 512 bytes.
- `<agent>` is the full agent package name (for example `gentle-ai-explore`); entries are never merged or deduplicated, two runs of the same agent are two entries.
- `<ordinal>` is the launch ordinal of that subagent within the session, 1-based, assigned in launch order and never reused.
- The producer writes nothing (clears the token) when fewer than 2 subagents are active, so the disclosure can never appear for a single child.
- Herdr renders a disclosure only when the parsed list has 2 or more entries, and renders each entry as `{agent} · {ordinal}`.

## Tasks

- T1 [S4] Herdr: Gentle Shell agent identity so the pane paints as a known agent. Route: delegated. Status: pending.
- T2 [S1-S3] Herdr: grouped agent row with the subagent disclosure driven by `gentle_subs_v1`. Route: delegated. Status: pending.
- T3 [S1-S3] Plugin: emit `gentle_subs_v1` with launch ordinals and prune below 2. Route: delegated. Status: pending.
- T4 [S5] Plugin: README install sections for Pi and Gentle Shell. Route: delegated. Status: pending.
- T5 [S1-S5] Verify both sides together. Route: independent verifier. Status: pending.

## Log

L1. Design and requirement text recorded from the session above; contract fixed before implementation so the two repositories cannot drift.
L2. Implemented and verified. Plugin: commit f4125b6 (602 tests; release ordinals, no merging, 8/512 caps, cleared below 2; README sections for Pi and Gentle Shell). Herdr: 25 modified + 3 new files, uncommitted in /home/jona/dev/upstream/herdr (agent identity `gs` with bundled manifest plus published catalog entry, `gentle_subs_v1` disclosure with per-pane/per-endpoint collapse, glyph `▾`/`▸`, default expanded, pruning, child rows focus the parent). Verification round 1 found one real blocker: pane metadata token values were silently truncated at 80 chars, so 5+ entries lost full names. Fixed by raising the bound to 512 bytes and rejecting over-bound values explicitly; round 2 re-verified end to end against a real headless server (5-entry round trip byte-identical, 513 B rejected with nothing stored, 17/17 parser corpus). Herdr suite 3762 passed / 1 pre-existing environmental failure. Zig 0.16.0 was unavailable locally, so Rust was compiled with a shim serving the already-built libghostty-vt; a clean build with the required Zig version is still owed. Herdr renders only after building that checkout.
L3. Herdr work landed on branch feat/agent-subagent-disclosure in /home/jona/dev/upstream/herdr as three commits: 49434db8 (detect gentle-shell), 8d08f405 (subagent disclosure), 950fc2c3 (reject oversized metadata tokens). Built release binary installed at /home/jona/.local/bin/herdr with herdr.prev-0.9.5 kept as the rollback copy; the Pi package now points at herdr-gentle-shell-cleanup and the Herdr plugin was relinked from the dead sv-home path to the same checkout. First live attempt still painted explorer (3) because the running server and client processes predated the swap (their /proc exe showed the deleted inode): the restart moved the Pi session, not Herdr. Live proof therefore still needs a full Herdr restart.

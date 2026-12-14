# Split Herdr and ODD worktree plugins
Branch: feat/split-odd-worktree; delivery: work units; tests: existing Node test suites.

## Specs
S1. «eliminale todo lo de plugin tools, saca la seccion esa de customize, saca todo lo de worktrees, lo de odd y lo de issue»
S2. «lo de worktree no lo elimines del todo sino que migralo a un nuevo proyecto que es en /home/jona/dev/projects/odd-worktree.»
S3. «este plugin de herdr solo quedara con las feactures de herdr/pi plugin y su funcion extra para notificaciones de moshi.»
S4. «odd-worktree sera un nuevo plugin solo de pi con las feacture que hicimos de worktree (warp panel, y tool de agente como worktree list, create worktree, delete wortree, warp worktree) y el odd panel. (solo eso, aqui no requiere customizo). Y aqui el comando sera solo /warp y el otro /odd-list»
S5. «en el odd-worktrree inicializa igual git (con rama principal como main, crea el proyecto igual en mi github remoto»
S6. «Otra cosa que me falto mencioanr es que herdr-gentle creo que tenia una tool para abrir sesiones en herdr, esa es herdr asi que igual se deja aca. Creo que era para abrir solo sesiones herdr de pi como worktree, revisalo para ver si estoy bien, esa se deja. Si esta, dime como funciona»
S7. «igual recuerda no chocar, pues debe migrar de aca lo de worktree y demas, asi que no puedes borrarlo hasta que temrine de migrar todas esas feactures que establecimos para ese nuevo plugin.

Lo de issue panel igual no lo borres y que se migre a odd-wortree»
S8. «luego de que termines todo esto modifica worktree_session_open que sea solo herdr_session_open, y lo que haga sea abrir panel con session pi de herdr en base a un path, y si es que el path es un worktree lo abre como panel worktree, si es un repo principal o ruta generica lo abre como panel normal. Esto cambio dejalo tras terminar lo de ahora»

## Tasks
- T1 [S2,S4,S5] Initialize standalone repository and migrate worktree and ODD behavior, tests, docs. Route: delegated. Status: done. Commit: odd-worktree ab31a32.
- T2 [S1,S3,S7] Remove migrated and unwanted functionality from Herdr while retaining Herdr/Pi and Moshi. Route: delegated. Status: blocked (waiting for odd-worktree session to confirm all migrations before integration). Commit: 5a6c45c (feat/herdr-cleanup; not integrated).
- T3 [S1-S4] Verify both plugins, integration boundaries, packaging and tests. Route: independent verifier and odd-worktree peer. Status: handed off (odd-worktree peer owns remaining review). Commit: ab31a32 and 5a6c45c.
- T4 [S5] Create GitHub repository and publish new project's main branch. Route: odd-worktree peer. Status: handed off (remote created; peer owns remaining delivery). Commit: ab31a32.
- T5 [S6] Preserve the Herdr Pi worktree session opener without restoring removed features. Route: delegated. Status: done (native review declined by user; live Herdr UI check not run). Commit: a6b4319.
- T6 [S7] Migrate issue panel to odd-worktree. Route: odd-worktree peer. Status: handed off (peer confirmed). Commit: pending.
- T7 [S8] Rename and extend the Herdr session opener in the Herdr worktree. Route: delegated. Status: in_progress (user authorized starting before migration completes). Commit: pending.

## Log
L1. se me fue de las manos este proyecto, eliminale todo lo de plugin tools, saca la seccion esa de customize, saca todo lo de worktrees, lo de odd y lo de issue.

lo de worktree no lo elimines del todo sino que migralo a un nuevo proyecto que es en /home/jona/dev/projects/odd-worktree.

asi que este plugin de herdr solo quedara con las feactures de herdr/pi plugin y su funcion extra para notificaciones de moshi.

mientras que odd-worktree sera un nuevo plugin solo de pi con las feacture que hicimos de worktree (warp panel, y tool de agente como worktree list, create worktree, delete wortree, warp worktree) y el odd panel. (solo eso, aqui no requiere customizo). Y aqui el comando sera solo /warp y el otro /odd-list
L2. en el odd-worktrree inicializa igual git (con rama principal como main, crea el proyecto igual en mi github remoto
L3. Explorer confirmed mixed responsibilities in extensions/gentle-herdr-state.ts and extensions/gentle-worktree-tools.ts; shared TUI and worktree libraries require careful extraction. Herdr source is clean at 0e92869. Worktree assigned at ../herdr-gentle-shell-split.
L4. User requested parallel delegation due to delays. T1 runs in the primary worktree; T2 runs independently in ../herdr-gentle-shell-cleanup at the same base. Engram mirror unavailable: runtime contract HTTP 404.
L5. Standalone staging independently verified: 413 tests pass; Pi loads /warp, /odd-list and four worktree tools without requiring Herdr. Transfer to odd-worktree blocked by a safety denial; requested explicit approval for selective transfer. Target git initialized on main, no commit or remote.
L6. Herdr cleanup independently verified after correction: 552 tests pass; S1 and S3 met, including Moshi and state-directory upgrade differential checks. Changes committed as 5a6c45c on feat/herdr-cleanup. Native review was declined for this candidate, no lineage created.
L7. User approved selective transfer. Standalone copied to /home/jona/dev/projects/odd-worktree; 413 tests pass there and initial commit ab31a32 exists on main. Native inspect on root candidate returned empty_candidate_base_ref_required, so review proof and push are blocked. GitHub private repository https://github.com/jonasotoaguilar/odd-worktree created empty and configured as origin; no push.
L8. User requested existing odd-worktree session take ownership of that project. Handoff enqueued to session 01a1b6fa-503f-76a6-aabd-0bf1f0fbd5d0; delivery and reading are not confirmed. Herdr stays in this session.
L9. Otra cosa que me falto mencioanr es que herdr-gentle creo que tenia una tool para abrir sesiones en herdr, esa es herdr asi que igual se deja aca. Creo que era para abrir solo sesiones herdr de pi como worktree, revisalo para ver si estoy bien, esa se deja. Si esta, dime como funciona
L10. Explorer identified baseline worktree_session_open, removed in cleanup; retain it with required safety guards and without restoring unrelated tools/customize.
L11. igual recuerda no chocar, pues debe migrar de aca lo de worktree y demas, asi que no puedes borrarlo hasta que temrine de migrar todas esas feactures que establecimos para ese nuevo plugin.

Lo de issue panel igual no lo borres y que se migre a odd-wortree
L12. Herdr main remains intact; cleanup is unmerged in feat/herdr-cleanup. Issue migration handed off to odd-worktree peer; wait for confirmation before integrating removal.
L13. luego de que termines todo esto modifica worktree_session_open que sea solo herdr_session_open, y lo que haga sea abrir panel con session pi de herdr en base a un path, y si es que el path es un worktree lo abre como panel worktree, si es un repo principal o ruta generica lo abre como panel normal. Esto cambio dejalo tras terminar lo de ahora
L14. Session opener restoration committed as a6b4319. Independent verifier confirms 579 tests pass and security/behavior checks, with no live Herdr UI proof. Native assess found high risk for committed range 5a6c45c..a6b4319; inspect offered a different range from 0e92869, so no START was issued for the wrong candidate.
L15. si, sin revision
L16. User declined native review only for a6b4319; explicit candidate-scoped assess recorded declined, RDD remains on. Independent verification still applies and was completed.
L17. pues continua, puedes empezar del 2, 3 en un worktree
L18. Start T7 in existing Herdr cleanup worktree; do not integrate Herdr cleanup to main or remove original source before odd-worktree migration confirmation.

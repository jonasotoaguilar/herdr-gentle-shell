# Roll back subagent disclosure
Worktree: feat/herdr-cleanup. Preserve unrelated changes and existing session data.

## Specs
S1. «revierte los cambios, saca el desplegable y deja como antes el partensis, que se muestre si hay 2 o mas subagentes para la cantidad total (n)»
S2. «arregla eso, revisa que no quede nada legacy ni relacionado y hazz pr y merge»
S3. «y me actualizas mi config global de herdr/pi del plugin, dejalo apuntando al principal main luego del merge y pull»
S4. «y me borras  todos los worktrees al terminar»

## Tasks
T1 | S1,S2 | inline rollback, tests and documentation; 622 tests pass and independent verification confirmed | commit e0facb3
T2 | S1,S2 | independent verification passed; user declined native review; PR #91 merged with checks passing | commit e0facb3, merge 3b75802
T3 | S3 | main updated, global plugin links and daemon point to main; independently verified | commit n/a
T4 | S4 | blocked: split has untracked standalone-odd/; cleanup has ignored .atl data whose inspection was denied | commit n/a

## Log
L1. «entonces revierte los cambios, saca el desplegable y deja como antes el partensis, que se muestre si hay 2 o mas subagentes para la cantidad total (n)»
L2. «arregla eso, revisa que no quede nada legacy ni relacionado y hazz pr y merge»
L3. «y me actualizas mi config global de herdr/pi del plugin, dejalo apuntando al principal main luego del merge y pull»
L4. «y me borras  todos los worktrees al terminar»
L5. Cleanup branch includes a 151-file, approximately 97,000-line deletion versus main. The user confirmed this cleanup is in scope because the features were migrated to another project.
L6. «quen no sabesq ue hicismos? la limieza claro que va, si migramos eso a otro proyecto, porque me preguntas en ver de revisar/recordar tu trabajo»
L7. The source rollback and focused test-first count restoration are implemented; 622 tests and git diff --check passed. Independent verification confirmed S1 and S2, including a scoped recheck of four corrected documentation statements. A null clear of the retired metadata token remains to remove stale pane state.
L8. Commit e0facb3 contains the rollback. RDD is on; committed-range assessment returned high risk and reviewDue true. Native inspect stopped with managed_assets_outdated and offered the external harness maintenance command gentle-ai sync --agent pi. This maintenance requires its own authorization; no sync was run. The repository PR policy requires an approved relevant issue, exactly one type label, and size:exception for a PR over 800 lines.
L9. User authorized creation. Created and read back https://github.com/jonasotoaguilar/herdr-gentle-shell/issues/90 with enhancement and status:needs-review. No protected labels were applied.
L10. «no uses rdd, le di saltar esta vez» — native review declined for this candidate; assessed as explicit decline. The global switch was not changed by this session and no harness sync was run. User later said they disabled it.
L11. Pushed feat/herdr-cleanup to origin successfully. After the user's exact instruction, issue #90 was atomically updated to status:approved, preserving enhancement, and post-read confirmed. Opened https://github.com/jonasotoaguilar/herdr-gentle-shell/pull/91 targeting main. Initial cognitive-load CI failed; the user explicitly authorized size:exception because the PR deletes migrated features. Label was applied and post-read confirmed. All checks then passed, and PR #91 was merged with merge commit 3b758023ffe7805df91ebc47c4b0e6a244aac326.
L12. Principal main fast-forwarded to 3b75802; its tree matches e0facb3. Pi global and Herdr plugin links now point to the principal checkout; the plugin daemon was restarted from main. Independent verification confirmed links, daemon, configured sidebar and ancestry. Existing Pi sessions require reload.
L13. Preserved four ignored task documents in principal odd/tasks/ with distinct names where copies differed. Split worktree has untracked standalone-odd/. Cleanup worktree has ignored .atl data; a safety policy denied inspection, so do not bypass the denial or delete it. Worktree cleanup requires a safer user-directed plan.

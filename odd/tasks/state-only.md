# State-only Herdr Gentle Shell plugin

Reduce `herdr-gentle-shell` to the Herdr sidebar state publisher only (pane
agent state, agents/roles and changes), remove the added surfaces, and make
background-job detection stop reporting a session as done while a job runs.

## Specs

S1. User request, verbatim: "quiero borrar de este plugin la opcion de crear panel de herdr, ya no me gusta."
No `herdr_session_open` tool, no Herdr panel opener code/docs/tests remain.

S2. User request, verbatim: "tambien borra eso de que usaba brudge, borra lo de que agrega panel a gentle shell customize o tiene panel propio"
No bridge handshake, no Gentle Shell customize page, no plugin-owned customize panel or `/herdr-gentle:customize` command remain.

S3. User request, verbatim: "borra lo de integracion de moshi."
No Moshi files, flag, socket sender, tmux/transcript capture, notification hooks or tests remain.

S4. User request, verbatim: "ahora el plugin es solo para herdr estado, nada mas, no dejes nada legacy, para marcar el estado de lagente."
Only the state publisher remains: the Pi extension that publishes session facts, the Herdr daemon/tokens/reducer and the sidebar override configuration.

S5. User request, verbatim: "se va lo de comando herdr e integracion por customize pues ya no abra nada que enceder o apagar."
No enable/disable switches remain: no sidebar switch CLI/mode gate, no Moshi toggle, no theme-sync/theme picker, no theme-sync extension.

S6. User request, verbatim: "revisa como funcionan los jobs en gentle shell y como detectarlos , porque me esta fallando el detector, porque si tiene un job corriendo no se deberia tomar como temrinado aun pero lo hace a veces, nose donde guarda los jobs de la sesion gentle shell, quizas de ahi detectarlo, no por tui, ahi revisa el diseno acutal si es que gentle shell no expone algo o podemos usar algo para saber o suscribirnos como con los subagentes."
A running Gentle Shell background job (`bash_background`/`monitor`) must keep the session non-terminal (`gentle`, never `idle`/`done`) for as long as it runs, including long jobs beyond any freshness bound and late extension load; use Gentle Shell's exposed job events/replay, never TUI parsing.

S7. User request, verbatim: "no dejes nada legacy, como dije ahora sera solo para mostrar en herdr barra lateral el estado real de gentle shell, agentes/cambios, el diseno que tenemos, lo adicion que tenia se va por lo mismo se va lo de comando herdr e integracion por customize pues ya no abra nada que enceder o apagar."
Sidebar design stays: agents/roles, exact `+N`/`-N` changes, `gentle`/`ask`/`blocked`/`done`/`idle` states, single-writer coexistence, diagnostics/trace for state supervision.

## Tasks

- T1 Remove the Herdr panel opener (`herdr_session_open`, lib, docs, tests). (S1) status: DONE — commit 7ad7c7c.
- T2 Remove customize panel, bridge page, customize rows/panel libs and `/herdr-gentle:customize` command. (S2, S5) status: DONE — commit 01269e4.
- T3 Remove Moshi integration everywhere. (S3) status: DONE — commit 01269e4.
- T4 Remove sidebar toggle/mode gate, theme sync extension/libs/toggles and legacy known-file references. (S4, S5, S7) status: DONE — commit 01269e4.
- T5 Fix job detection via Gentle Shell job events + replay without TTL fail-open. (S6) status: DONE — commit 01269e4.
- T6 Update package/manifest/docs/surface tests and run full suite. (S7) status: DONE — commit 01269e4; 692/692 tests green.

## Slice boundary

Commit 7ad7c7c removes T1 (session opener, 2861 lines). Commit 01269e4 covers
T2-T6 (state-only cleanup + job detection fix, 22395 changed lines total with
T1). This is one large removal/refactor slice past ~400 lines; delivery shape
(push/PR/chained slices) is left to the human.

## Log

L1. User request verbatim: "quiero borrar de este plugin la opcion de crear panel de herdr, ya no me gusta. tambien borra eso de que usaba brudge, borra lo de que agrega panel a gentle shell customize o tiene panel propio, borra lo de integracion de moshi. ahora el plugin es solo para herdr estado, nada mas, no dejes nada legacy, para marcar el estado de lagente. /home/jona/dev/upstream/gentle-shell tambien revisa como funcionan los jobs en gentle shell y como detectarlos , porque me esta fallando el detector, porque si tiene un job corriendo no se deberia tomar como temrinado aun pero lo hace a veces, nose donde guarda los jobs de la sesion gentle shell, quizas de ahi detectarlo, no por tui, ahi revisa el diseno acutal si es que gentle shell no expone algo o podemos usar algo para saber o suscribirnos como con los subagentes. no dejes nada legacy, como dije ahora sera solo para mostrar en herdr barra lateral el estado real de gentle shell, agentes/cambios, el diseno que tenemos, lo adicion que tenia se va por lo mismo se va lo de comando herdr e integracion por customzie pues ya no abra nada que enceder o apagar."

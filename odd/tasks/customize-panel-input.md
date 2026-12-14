# Customize · Herdr Gentle Shell — panel operable, descripción de la opción, legend sin Click

Feature branch `fix/customize-panel-input`. Package: herdr-gentle-shell. Surface: `/herdr-gentle:customize`.

## Specs

S1 — El panel se opera con teclado y con mouse. El humano reportó: "ese no es funcional, no me deja seleccionar" y "se ve el switch pero no me deja cambiar ni funciona mouse". Observable: con el panel abierto, ←/→/Tab cambian de pane, ↑/↓ mueven el foco dentro del pane activo, Enter aplica el switch enfocado, un click izquierdo sobre una fila aplica esa fila, y un click izquierdo sobre una categoría la selecciona. El hit-testing se calcula contra el frame realmente renderizado: ninguna comparación estricta de `event.width`/`event.height` puede convertir un click legal en no-op.

S2 — Descripción de la opción enfocada, como en Gentle Shell. El humano reportó: "tampoco sale que hace la opcion, deberia deccir abajo la descripcion de ese opcion, como en gentle shell". Observable: el card pinta una línea de descripción encima del legend de teclas que describe el setting enfocado (o la categoría enfocada mientras el foco está en la lista de categorías), y esa línea cambia cuando el foco se mueve.

S4 — El legend de keybindings no menciona `Click`. El humano reportó: "en key bindigs el poner \"CLicl\" esta demas en customize". Observable: el legend queda exactamente `←/→ or Tab panes · ↑/↓ move · Enter apply · Esc close` (con sus variantes cortas por ancho), sin ninguna entrada `Click`.

## Tasks

| ID | Specs | Route | Commit |
|----|-------|-------|--------|
| T1 | S1, S2, S4 | writer (TDD, RED primero) | pendiente |

## Log

L1 (verbatim): "hay 2 porblemas, primero ese no es funcional, no me deja seleccionar, s/home/jona/dev/upstream/gentle-shell y te pase un ejemplo, se ve el switch pero no me deja cambiar ni funciona mouse."

L2 (verbatim): "tambien tampoco sale que hace la opcion, deberia deccir abajo la descripcion de ese opcion, como en gentle shell"

L3 (verbatim): "y en key bindigs el poner \"CLicl\" esta demas en customize"

L4 — Fuera de alcance de esta rama: las notificaciones de AGENTES (termina / pregunta / permiso) vienen apagadas por defecto y el humano las quiere encendidas, pero ese default vive en el paquete gentle-shell (`lib/notification-policy.ts:39-40`), no acá. No tocar el flag Moshi (`gentle-moshi.json`) ni confundirlo con la notificación de agentes: el humano lo marcó explícitamente ("no mezcles, confundes notificaciones de agentes con la de moshi").

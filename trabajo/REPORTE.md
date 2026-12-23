# Reporte: cola 07, agente de soporte y widget web

**Resultado:** terminada. Los criterios de aceptación se cumplen, con el modelo FALSO.

## Qué se hizo
- **Revisión de la cola 06:** veredicto CORREGIR. Ocho problemas, ya arreglados y con test. El más grave: se perdía una reserva confirmada si el cliente escribía algo justo después del «sí». Detalle en `trabajo/revisiones/cola-06.md`.
- **`agents/support`:** responde con fuentes, pregunta si hay varias opciones, separa lo que sabe de lo que no, consulta una visita (código más teléfono o correo, 5 intentos por hora contados en la base) y envía solicitudes al CRM solo después de un «sí».
- **`apps/widget`:** una línea de código, 25,0 KB comprimido de 40. El build falla si se pasa, también en CI.
- **`apps/demo-site`:** la web inventada de Bright Home, en inglés y español. Un test compara sus precios y zonas con los documentos que lee el agente.
- **Estructura de los agentes:** `npm run new:agent <nombre>` crea uno que ya conversa, con tests, evals y ataques. Está explicado en `docs/new-agent.md`.
- El servidor entrega `/widget.js`, y `npm run dev` usa ya el agente real.
- README del agente (inglés y español) y del widget, con capturas reales; al día el README principal, arquitectura, canales, evals, decisiones (34 a 38) y `.env.example`.

## Cómo se comprobó
- Las tres partes de `npm run check` en verde: tipos, lint y 1334 tests sobre PGlite. Los de datos, conocimiento, motor, servidor y agentes, también sobre Postgres 16 real (627).
- `npm run test:browser`: 23 tests en Chromium de verdad, con el servidor de verdad.
- `npm run evals -- --agent support`: 82 de 82 (50 conversaciones propias y 32 ataques), y 576 de 576 intentos frenados con un modelo que obedece al atacante. Línea base guardada. El ejemplo anterior sigue en 43 de 43.
- `npm run demo`, `demo:channels`, `knowledge:score` y `npm run demo:support`, abierta y mirada en ordenador y móvil.

| Caso obligatorio | Test (en `apps/demo-site/test`) |
|---|---|
| Dos pestañas del mismo visitante | `conversation.browser.test.ts`, "two tabs of the same visitor" y "at the same moment" |
| CSS agresivo | `hard.browser.test.ts`, "the page" |
| CSP estricta | `hard.browser.test.ts`, "with a strict CSP and Trusted Types" |
| Servidor caído al abrir | `hard.browser.test.ts`, "is down when the chat opens" |
| Servidor caído a mitad de respuesta | `hard.browser.test.ts`, "falls in the middle of an answer" |
| Respuesta muy larga y texto de derecha a izquierda | `hard.browser.test.ts`, "can be very long" |
| Enlace `javascript:` | `hard.browser.test.ts`, "never runs as HTML" |
| Conversación completa, con capturas | `conversation.browser.test.ts`, "on a computer" y "on a phone" |

## Qué falló y se arregló
- Una reseña con órdenes para la IA se repetía en una respuesta del modelo falso.
- Un gris de fondo dejaba el texto por debajo del contraste AA. Ahora el widget corrige el color que haga falta.
- La fuente se abría debajo de la caja de escribir y no se veía.
- La revisión automática de accesibilidad encontró zonas mal marcadas en el widget y en la web.

## Lo que NO está hecho
- **No se probó con un modelo real ni con clientes reales.** Los evals demuestran el código que rodea al modelo, no lo bien que escribe uno de verdad.
- El teclado del móvil es simulado. Falta un iPhone real, Safari, Firefox y un lector de pantalla real.
- Los pedidos y el CRM de la demo están en memoria. Quien responde en la demo web es un guion, y la página lo dice al arrancar.
- Crear un negocio real sigue siendo con código.
- El video no está grabado: hay guion de 1 minuto en el README del agente.

## Avisos para las colas siguientes
- **CAMBIARON LOS CONTRATOS**, en commit propio: `OrderPort` Y `OrderRecord` SON NUEVOS, en `packages/contracts/src/business.ts`.
- **CAMBIÓ LA API DEL WIDGET** (solo se añade): `GET conversation` trae `cursor`, `options` y `clientId`; los mensajes del cliente también llegan como eventos, y hay un evento `restart`.
- **El ejemplo de los evals se llama ahora `example`.** `support` es el agente de verdad.
- **Colas 08 y 09:** empezar con `npm run new:agent`, y añadir su línea de evals a `ci.yml`. Las herramientas reciben `clock` y `countAttempt` desde `apps/server/src/create.ts`.
- **Cola 10:** `apps/demo-site/demo/teammate.ts` responde por la API del panel. Sirve de ejemplo, y sobra cuando exista el panel.
- **Cola 11:** el modelo falso de Bright Home está en `agents/support/bright-home/model.ts`. Con uno real, medir otra vez los tokens del README.
- **Cola 13:** si un proceso muere sin avisar 3 veces seguidas con el mismo mensaje, se avisa al equipo pero no al cliente. Los contadores de límites que no se vuelven a usar no se borran.
- El control de cifras lee "noon" como una hora: una respuesta que la diga sin fuente se retiene.
- `npm run test:browser` va aparte de `npm run check`, porque necesita un navegador. CI lo corre en su propio trabajo.

## Dependencias nuevas
| Paquete | Licencia | Por qué |
|---|---|---|
| `preact` 11 | MIT | La pide la cola |
| `esbuild` | MIT | Une el widget en un archivo y lo reduce. Un navegador no lee TypeScript |
| `playwright` 1.63 (desarrollo) | Apache-2.0 | La pide la cola: pruebas en un navegador real |
| `axe-core` (desarrollo) | MPL-2.0 | Las reglas de accesibilidad WCAG. No se distribuye con el widget |
| `@fontsource-variable/figtree` | OFL-1.1 | La letra de la web de demo, sin pedirla a otro servidor |

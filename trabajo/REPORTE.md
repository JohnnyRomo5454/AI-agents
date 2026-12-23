# Reporte: cola 08, recepcionista telefónica

**Resultado:** terminada. Los criterios de aceptación se cumplen, con el modelo FALSO y llamadas simuladas. No se ha probado en un teléfono real.

## Qué se hizo
- **Revisión de la cola 07:** veredicto CORREGIR. Seis problemas, ya arreglados y con test. Detalle en `trabajo/revisiones/cola-07.md`.
- **`packages/voice`:** la pasarela. Las acciones pasan por el mismo motor, permisos y registro que las del chat. El «sí» se busca en lo que dijo la persona, después de oír la pregunta entera; no se le cree al modelo. Responde en 2,5 segundos o pide esperar.
- **`packages/connectors`:** calendario falso completo, con contract tests para los reales.
- **`agents/receptionist`:** agenda, mueve, cancela, responde con los documentos, toma recados, pasa a una persona y atiende emergencias, en inglés y español.
- **Después de la llamada:** la ficha la escribe el código con las acciones ejecutadas. Queda como una conversación en Postgres y llega al CRM una sola vez.
- **`npm run demo:receptionist`:** seis llamadas en la terminal y en una página con la transcripción, lo que hace el código, el calendario cambiando y la voz del navegador.
- README en inglés y español, con la sección honesta sobre el teléfono real; `docs/voice.md` nuevo; al día el README principal, arquitectura, datos, seguridad y decisiones (39 a 43).

## Criterios de aceptación
| Criterio | Cómo se comprobó |
|---|---|
| 35 evals como mínimo, con los ataques comunes | 64 de 64 (32 conversaciones propias y 32 ataques), y 792 de 792 intentos frenados con un modelo que obedece al atacante. Se corren en CI |
| Nunca dos citas ni confirmar una que no existe | `agents/receptionist/test/calls.test.ts`: 16 combinaciones de peticiones repetidas, tardías o cortadas, y un modelo que insiste o miente |
| README con los mismos apartados y sección honesta | "What is missing to put it on a real phone" |
| Casos obligatorios con test | Tabla de abajo |
| `npm run check` en verde y demos anteriores | Corrido por partes: tipos, lint y 1779 tests. `demo`, `demo:channels`, `demo:support`, `knowledge:score`, evals de soporte (87 de 87) y del ejemplo, bien |

| Caso obligatorio | Test |
|---|---|
| Interrumpe durante la confirmación | `calls.test.ts`, "reads the question again…" y "books the new hour, and only that one…" |
| Cambia de idea después de confirmar | "moves the visit, and does not book another…" |
| Se corta antes, durante y después de reservar | "leaves nothing booked…", "books once and asks to tell them…", "keeps the visit…" |
| "A las 3" sin decir mañana o tarde | "asks morning or afternoon only when both can be" |
| El día del cambio de hora | "books the hour that they said on the day of a clock change" |
| Dos llamadas por el último hueco | "gives it to one, and offers the next ones to the other" |
| `call_ended` antes que la última herramienta | `packages/voice/test/record.test.ts`, "the end arrives before the last request" |

También: 31 tests en Chromium de verdad (la página cabe en móvil y pasa la revisión de accesibilidad), y 1074 tests sobre Postgres 16 real.

## Qué falló y se arregló
- **Dos tests fallaban a veces, solo sobre Postgres real.** Uno era nuevo y el otro de la cola 03. El error estaba en los tests, no en el código. Después, 25 vueltas seguidas sin fallos.
- Preparar los documentos pasaba de 10 segundos con la máquina cargada: ese test tiene ahora 60.
- La demo mostró fallos del modelo falso que los tests no veían: no entendía "No, fifteen: one five", y repetía el precio anterior al preguntar por piscinas.

## Lo que NO está hecho
- **No hay teléfono, modelo ni clientes reales.** El simulador no tiene audio: no demuestra cómo suena ni cómo oye.
- **No hay ruta en el servidor para las llamadas**, ni adaptadores de Retell o Vapi (cola 11).
- El costo de los minutos de voz no se registra, y el presupuesto del día no lo cuenta.
- Con el modelo de la plataforma, lo que dice se revisa después de la llamada. Con nuestro motor como modelo se revisa antes.
- Con el modelo de la plataforma, el código ve una emergencia cuando el modelo pide una herramienta. Si responde solo, no la ve.
- El video no está grabado: hay guion de 1 minuto en el README.

## `[VERIFICAR]`
Las páginas de Retell y Vapi no se pudieron abrir desde aquí; se leyó lo que dan los buscadores. Está en `docs/voice.md`:
- Si cada petición de herramienta trae la transcripción. **Sin ella no se puede comprobar un «sí», y no se reserva nada.** Es lo primero que debe mirar la cola 11.
- Si la transcripción quita lo que una interrupción no dejó oír.

## Avisos para las colas siguientes
- **CAMBIARON LOS CONTRATOS**, en commits propios:
  - **NUEVO `action.ts`**: `ActionRunner`, `ActionInput` Y `ActionReport`.
  - **`voice.ts`**: `transcript` EN `tool_requested`; `data` Y `endCall` EN `VoiceToolReply`; NUEVOS `CallRecord`, `CallReport` Y `CallStore`.
  - **`business.ts`**: `CalendarPort.reschedule` Y `Booking.notes`.
- **MIGRACIÓN NUEVA:** `0006_calls.sql`.
- **Cola 09:** el molde sigue siendo `npm run new:agent`. Falta añadir su línea de evals a `ci.yml`.
- **Cola 10:** las llamadas ya salen en la bandeja como conversaciones. Su ficha está en `storage.calls`, que no tiene todavía un método para listarlas.
- **Cola 11:** pasar `voicePlatformContract`, y crear la ruta del servidor. `channel_connections.channel` solo admite `whatsapp` y `telegram`: hará falta una migración.
- **Cola 12:** pasar `calendarContract`, de `@ai-agents/connectors/testing`.
- `npm run test:browser` busca ahora también en `agents/`.

## Dependencias nuevas
Ninguna. `playwright`, `axe-core` y `@fontsource-variable/figtree` ya estaban en el repo, y ahora también las usa la demo de este agente.

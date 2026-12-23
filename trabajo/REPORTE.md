# Reporte: cola 02, motor de agentes

**Resultado:** terminada. Los 5 criterios de aceptación se cumplen.

## Qué se hizo
- **Revisión de la cola 01:** veredicto CORREGIR. Cinco problemas, ya arreglados y con test. Detalle en `trabajo/revisiones/cola-01.md`.
- **`packages/agent-engine`:** bucle, registro de herramientas, aprobaciones, límites y costo, contexto, paso a una persona y traza.
- **`npm run demo:engine`:** consulta, pide reservar, cambia la hora en vez de confirmar, confirma y pide una persona.
- **`docs/agent-engine.md`:** diagrama del bucle y una herramienta de 9 líneas, que un test ejecuta.

## Cómo se comprobó
- 382 tests en verde, 173 del motor, en Node 22.24 y 24.24 y en clones limpios. Todas las demos corren.
- Se rompieron a propósito 17 reglas de seguridad del motor, una por una. Los tests detectaron 15. Las otras dos no tenían test: se escribió uno para cada una y ahora se detectan las 17.

| Caso obligatorio | Test, en `packages/agent-engine/test/` |
|---|---|
| Dos reservas en el mismo paso | `approvals.test.ts` |
| La misma llamada sin parar | `limits.test.ts` |
| Herramienta inventada | `loop.test.ts` |
| Cancelación durante una herramienta | `loop.test.ts` y `approvals.test.ts` |
| Aprobar dos veces a la vez | `approvals.test.ts` |
| «yes», «sí dale», «ok but change the time», «no», «yes please cancel» | `approvals.test.ts` y `handoff.test.ts` |
| Costo que se agota a mitad | `limits.test.ts` |
| Historial que termina en una llamada sin resultado | `context.test.ts` |

## Decisiones que conviene conocer
- **Registro de acciones (`ActionLedger`):** toda acción externa se anota antes de hacerse. Tomar la aprobación una sola vez no alcanza si el proceso muere después de reservar. Es la decisión 14.
- **La pregunta de confirmación la escribe el código**, con `describe`. Así el cliente lee siempre los datos reales.
- Ante la duda, el motor pasa a una persona. Puede haber traspasos de más, nunca una acción repetida.

## Avisos para las colas siguientes
- **LOS CONTRATOS NO CAMBIARON.** Tampoco hizo falta un código de error para «cancelado»: el motor mira la señal.
- **Cola 03:**
  - Guardar tres cosas que hoy viven en memoria, con las interfaces de `src/ports.ts`: `ApprovalStore` (encaja con `setApproval` y `takeApproval`), `ActionLedger` (**necesita una tabla nueva**, y `eraseCustomer` debe cubrirla) y `ReserveBudget`.
  - `Message` guarda solo texto. El motor entrega `run.messages` con las llamadas y sus resultados. **Hace falta guardarlas**, o se pierde la cuenta de respuestas sin sustento. Es un cambio de contrato que decide esa cola.
  - Una acción que quedó en duda sigue abierta en el registro. Falta una forma de que el equipo la cierre.
- **Colas 03 y 06:** la misma petición tiene que llegar siempre con el mismo `runId`, por ejemplo el id del mensaje. De eso depende no repetir acciones. El `runId` debe ser único entre tenants.
- **Cola 04:** el motor reconoce una búsqueda porque su resultado tiene la forma de `SearchResult`. `citations` trae todo lo encontrado, no solo lo que la respuesta usó.
- **Cola 05:** el texto sale en vivo antes de poder revisarlo. Los controles de salida entran en `#askModel`, dentro de `run.ts`.
- **Cola 06:** pasar `sentAt` en cada mensaje, para que un «sí» atrasado no apruebe nada.
- **Cola 11:** `expectedModel` tiene que existir en `prices`. El motor ya reintenta una vez un fallo del modelo; el adaptador no debería sumar muchos reintentos.

## Qué queda
- Las reglas para reconocer «quiero una persona», un «sí» o un tema delicado cubren frases comunes en inglés y español, no todas. Lo que no reconocen le llega al modelo, que puede llamar a `request_human`.
- El costo de la entrada se estima antes de llamar, así que la última llamada puede pasarse un poco del límite.
- Todo se probó con el modelo falso: demuestra el código, no la calidad de un modelo real.
- `[UPWORK_LINK]` sigue pendiente en el README.
- `[VERIFICAR]`: ninguno.

## Dependencias nuevas
Ninguna.

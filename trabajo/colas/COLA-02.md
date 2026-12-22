# Cola 02: Motor de agentes

**Modelo:** Opus 5.6 · **Esfuerzo:** Alto · **Siguiente:** `COLA-03`

## Objetivo
Construir `packages/agent-engine`: el bucle que usan los tres agentes. Es la pieza más importante del repo.

## Antes de empezar
1. Lee `CLAUDE.md` y sigue su apartado «Al empezar».
2. Revisa la **cola 01** como dice `CLAUDE.md` y escribe `trabajo/revisiones/cola-01.md`. Si hay que corregir, corrige antes de seguir.
3. Para esta cola lee además: `agent.ts`, `model.ts` y `common.ts`.

## Qué hay que construir
### 1. Bucle
- Entrada: blueprint, historial, mensaje y dependencias inyectadas. Salida: `AsyncIterable<AgentEvent>` que termina siempre en un `finished`.
- Varias llamadas en un paso: las `read` corren en paralelo; las `write` y `external`, de a una y en orden.
- Entrada inválida para una herramienta: el modelo recibe el error y puede corregir una vez. A la segunda, se detiene.
- Una herramienta que falla no tumba la conversación. Si era `external` y no se sabe si se ejecutó, **no se repite**: se pasa a una persona.

### 2. Registro de herramientas
- Zod → JSON Schema, nombres únicos, resultados recortados por tamaño avisando al modelo de que se cortó.
- El agente solo ve las de su blueprint. Si el modelo pide otra, se rechaza y queda registrado.
- Al registrar se valida que toda herramienta con aprobación tenga `describe`.

### 3. Aprobaciones
- `customer` y `staff` detienen la ejecución con `PendingApproval` y la entrada exacta ya validada.
- Reanudar ejecuta **esa** entrada, sin volver a preguntar al modelo. Vencida, rechazada o ya usada: no se ejecuta.
- Entender el "sí" del cliente es código, en los dos idiomas. "Sí, pero a las 5" **no** es una aprobación: invalida la pendiente y vuelve al modelo.

### 4. Límites y costo
- Pasos, llamadas, costo y tiempo. El costo se comprueba **antes** de cada llamada al modelo con una estimación, y se ajusta después con el uso real.
- Presupuesto diario por tenant, recibido como función.
- Al llegar a un límite el cliente recibe un mensaje digno y se ofrece una persona.

### 5. Contexto
- Historial largo: mensajes recientes completos y un resumen del resto, sin separar nunca una llamada de su resultado.
- Construcción del `system` en un solo lugar, con partes estables primero para aprovechar la caché del proveedor.

### 6. Paso a una persona
- Herramienta interna `request_human` siempre disponible, más las reglas de `HandoffRules` aplicadas en código.
- Resumen para quien atiende: qué quiere, qué se hizo y qué falta.

### 7. Traza
- Cada paso con duración, tokens, costo y herramientas, por `TraceSink`. Datos personales ocultos por defecto.

### 8. Demo
- `npm run demo:engine`: una conversación que consulta, pide confirmación, reserva y pasa a una persona, mostrando los eventos en la terminal.

## Casos que deben tener test
Además de los normales:
- Dos reservas pedidas en el mismo paso.
- El modelo repite la misma llamada sin parar.
- El modelo inventa una herramienta.
- Cancelación durante una herramienta.
- Aprobar dos veces a la vez: se ejecuta una sola.
- "yes", "sí dale", "ok but change the time", "no", "yes please cancel": cada uno a su sitio.
- Costo que se agota a mitad.
- Historial que termina en una llamada sin resultado.

## Fuera de alcance
Guardar en base de datos (interfaces con versión en memoria), RAG y canales.

## Criterios de aceptación
- El motor no conoce proveedores, canales ni SQL.
- Ninguna acción `external` puede ejecutarse dos veces por el mismo pedido, y hay test de cada camino.
- `docs/agent-engine.md` explica el bucle con un diagrama y cómo crear una herramienta en menos de 20 líneas.
- Los casos de la lista anterior tienen test.
- `npm run check` en verde y las demos de colas anteriores siguen funcionando.

## Cierre
Sigue «Al terminar» de `CLAUDE.md`. Responde con 5 líneas en español: qué se hizo, veredicto de la revisión, qué quedó pendiente, en qué rama está y cuál sigue.

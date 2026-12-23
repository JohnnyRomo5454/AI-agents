# Revisión de la cola 03

**Veredicto: CORREGIR.** Los dos problemas ya están arreglados, cada uno con su test. Ninguno mezclaba datos de clientes ni perdía trabajos.

Se leyó el código de `packages/storage` y su reporte, se corrieron `npm run check` y las demos, y se ejecutaron 19 casos que la cola no había probado, en PGlite y en un Postgres 16 real. Diecisiete pasaron. Entre ellos: un presupuesto que cruza la medianoche, un cursor de otro tenant, borrar a una persona mientras corre su trabajo o le llegan mensajes, un trabajo muerto que se reintenta con otros en su fila, una fecha imposible en `runAt`, un trabajo que falla con `null`, y nombres con emojis, árabe o caracteres que Postgres no guarda.

| # | Gravedad | Problema | Cómo se reproduce | Arreglo |
|---|---|---|---|---|
| 1 | Media | Un documento guardado otra vez sin `conversationId` dejaba de ser de su persona, y `eraseCustomer` ya no lo borraba | `documents.save` con la conversación y luego sin ella; borrar a la persona | Lo que ya se sabía se conserva, en la columna y en el documento |
| 2 | Baja | Al pasar de página se perdían filas cuyas fechas se diferencian en menos de un milisegundo | Cuatro documentos con microsegundos distintos, de a uno por página | El cursor lleva la fecha con microsegundos |

Tests: `packages/storage/test/review.test.ts`.

Para tener en cuenta: `cleanUp()` recorre todos los clientes, así que no puede correr dentro de un trabajo de la cola, que solo ve al suyo. La cola 06 la necesita como tarea del servidor.

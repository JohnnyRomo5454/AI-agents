# Reporte: cola 04, conocimiento

**Resultado:** terminada. Los 5 criterios de aceptación se cumplen.

## Qué se hizo
- **Revisión de la cola 03:** veredicto CORREGIR. Dos problemas, ya arreglados y con test. Detalle en `trabajo/revisiones/cola-03.md`.
- **`packages/knowledge`:** lee PDF, Word, Markdown, HTML, texto, CSV y FAQ; los parte por su estructura; los indexa en la cola de trabajos; busca por vectores y palabras; y da la herramienta `search_knowledge`.
- **Citas en el motor:** el modelo cita por número. Un número que ninguna búsqueda dio se quita antes de llegar al cliente.
- **`scenarios/bright-home/`:** 15 documentos en 7 formatos, con las tres trampas pedidas, y 60 preguntas, 15 de ellas sin respuesta.
- **`npm run knowledge:score`** mide y compara con la línea base. Corre en CI. **`npm run demo:knowledge`** muestra todo con el motor.
- **`docs/knowledge.md`**, y al día el README, las decisiones (18 a 21), la arquitectura, el motor y el modelo de datos.

## Medición, con el modelo de vectores FALSO
| | Aciertos |
|---|---|
| El primer fragmento tiene la respuesta | 36 de 45 |
| Está entre los tres primeros | 38 de 45 |
| La cita del primero tiene la respuesta | 36 de 45 |
| No está en los documentos y dice «no lo sé» | 14 de 15 |

El umbral se midió con estas mismas preguntas. Con preguntas que no había visto, el promedio baja de 89 % a 81 %. No dice nada de un modelo real: con uno hay que recalibrar, y el doc explica cómo.

## Cómo se comprobó
- 653 tests en verde con PGlite, también en un clon limpio. Con Postgres 16 real, 660. Las demos de las colas anteriores siguen funcionando.
- Se probó que `knowledge:score` falla cuando empeora. También detectó un error de verdad mientras se construía: un cambio en los empates que perdía una pregunta.
- Se rompieron a propósito 4 reglas del paquete nuevo. Al principio los tests no detectaron ninguna. Se reforzaron, y ahora detectan las 4.

| Caso obligatorio | Test, en `packages/knowledge/test/` |
|---|---|
| Contradicción: gana el más reciente y se señala | `search.test.ts`, `agent.test.ts` y `scenario.test.ts` |
| Tabla larga: cada precio con su servicio | `search.test.ts` y `chunk.test.ts` |
| Búsqueda durante un reindexado | `search.test.ts`, y con cambio de modelo en `index-documents.test.ts` |
| Código exacto y sinónimo | `search.test.ts` |
| Mismo documento en dos tenants | `search.test.ts` |
| Borrado: ni en búsqueda ni en citas nuevas | `search.test.ts` y `agent.test.ts` |

## Avisos para las colas siguientes
- **CAMBIARON LOS CONTRATOS**, en commits propios y con todos sus usos corregidos:
  - `EmbeddingProvider.embed` DEVUELVE `{ vectors, inputTokens }`.
  - `ToolContext` TIENE `collections`, `customerMessages` Y `cite`.
  - `RunResult.citations` Y `Message.citations` SON `NumberedCitation[]`: SOLO LAS QUE EL TEXTO CITA, CON SU NÚMERO.
  - `TenantStore` TIENE `knowledge`. `SourceDocument` TIENE `liveVersion` Y `warnings`, `SearchRequest` TIENE `context` Y `SearchHit` TIENE `contradictedBy`.
  - EL CATÁLOGO DE `storage` YA NO RECIBE `collections`: SE LEEN DE LOS DOCUMENTOS. UN AGENTE SOLO PUEDE USAR UNA COLECCIÓN QUE TENGA ALGÚN DOCUMENTO.
- **Todas:** `@ai-agents/storage/testing` abre una base de prueba, en PGlite o en el servidor de `DATABASE_URL`.
- **Cola 05:** el motor comprueba que la fuente citada existe, no que la frase diga lo mismo. El texto invisible de un PDF solo da un aviso, porque el de un escaneo también lo es.
- **Cola 06:** al arrancar, llamar a `knowledge.handleJobs(worker)`. `cleanUp()` no puede correr dentro de un trabajo de la cola.
- **Cola 10:** el panel tiene `status`, `error` y `warnings` de cada documento. Si el proceso muere justo en el último intento, el documento queda en `processing`: llega una alerta, y se arregla reintentando el trabajo.
- **Cola 11:** un modelo de vectores nuevo necesita su precio y sus números de `search-tuning.json`, o el programa no arranca. Se cambia con `changeModel`.
- **Cola 13:** en un servidor donde el dueño de la base no es administrador, un administrador ejecuta antes `create extension vector`. Una búsqueda en 10 000 fragmentos tardó unos 120 ms.

## Qué queda
- Las contradicciones se detectan por palabras y cifras: no ve las que no tienen cifras, ni entre un documento en inglés y otro en español. Dos cosas con nombres casi iguales pueden confundirse.
- Si el mismo dato está en los dos idiomas, la cita puede salir del documento en el otro idioma.
- `[UPWORK_LINK]` sigue pendiente en el README.
- `[VERIFICAR]`: ninguno.

## Dependencias nuevas
Ninguna corre fuera del hilo que lee cada archivo, salvo la de PGlite.

| Paquete | Licencia | Por qué |
|---|---|---|
| `unpdf` 3.1 | MIT | PDF.js preparado para Node. Leer PDF a mano no tiene sentido |
| `htmlparser2` 12 | MIT | Lee HTML roto y el XML de Word. Es la base de muchas otras, y trae 4 paquetes pequeños de los mismos autores |
| `marked` 18 | MIT | Markdown con tablas, sin dependencias |
| `fflate` 0.8 | MIT | Abre los `.docx`, que son ZIP, y deja ver su tamaño antes. Sin dependencias |
| `@electric-sql/pglite-pgvector` 0.2 | Apache-2.0 | Los vectores en PGlite, de sus mismos autores. Solo para tests y demos |

El lector de CSV y el de la estructura de los PDF están escritos aquí: hacían falta las filas, las páginas y los títulos para las citas.

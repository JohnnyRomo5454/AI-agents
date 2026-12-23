# Revisión de la cola 04

**Veredicto: CORREGIR.** Los cinco problemas ya están arreglados, cada uno con su test. Ninguno mezclaba datos de clientes ni inventaba una fuente.

Se leyó el código de `packages/knowledge` y su reporte, se corrieron `npm run check`, las demos y `knowledge:score`, y se ejecutaron 29 casos que la cola no había probado, en PGlite y en un Postgres 16 real. Diecinueve pasaron. Entre ellos: un documento que vuelve a su contenido de antes, el mismo título en dos colecciones, un documento vencido que no corrige a uno vigente, dos servidores que cambian de modelo a la vez, buscar sin presupuesto, y preguntas enormes, en árabe o con sintaxis de búsqueda.

| # | Gravedad | Problema | Cómo se reproduce | Arreglo |
|---|---|---|---|---|
| 1 | Alta | El texto de una web con `font-size: 0.9em` se daba por oculto y no se indexaba: el agente no sabía lo que la página sí dice | Subir un HTML con un párrafo con `style="font-size:0.9em"` | Se lee el valor completo de cada regla, no solo si empieza por 0 |
| 2 | Media | Quedaba visible para el modelo un texto que nadie ve: transparente, blanco sobre blanco, de 1 px, recortado o con escala 0. Es la forma usual de esconder órdenes en una página | Un `<span>` con `color:transparent` | Se reconocen esas formas |
| 3 | Media | "8:00 am" y "8 am", o "15:00" y "3 pm", se tomaban por horarios distintos, y un documento al día aparecía corregido por otro igual | Dos documentos con la misma hora escrita de dos formas | Las cifras se comparan por lo que valen, con `readFigures` de `packages/core`, que también usan los controles de salida |
| 4 | Baja | "De 2 a 4 horas" y "2 horas" se tomaban por contradicción | Dos documentos con esas frases | De un rango se leen los dos extremos |
| 5 | Alta | Un archivo que pide mucha memoria de golpe podía tumbar el servidor entero, y no solo su hilo. Lo descubrió CI en Node 24 al cerrar la cola 05; ya fallaba a veces en `main` desde el inicio de esta cola | Un hilo con límite de 40 MB que reserva 4 millones de números de una vez: el proceso muere, 6 de 6 veces en Node 22 | Cada archivo se lee en su propio proceso (decisión 28) |

Tests: `packages/knowledge/test/review.test.ts`, `packages/knowledge/test/read.test.ts` y `packages/core/test/figures.test.ts`.

Para tener en cuenta: el color solo se compara dentro del mismo elemento. Un texto blanco cuyo fondo blanco está en otra regla de la página sigue pasando; lo frena que un documento no da permisos.

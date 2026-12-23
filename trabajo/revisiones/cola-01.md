# Revisión de la cola 01

**Veredicto: CORREGIR.** Los cinco problemas ya están arreglados, cada uno con su test. La base sirve para seguir.

Se leyó el diff y el reporte, se corrió `npm run check` y la demo, y se ejecutaron 13 casos que la cola no había probado. Ocho pasaron: resultados de herramientas en otro orden, plazo vencido dentro del stream, firma con salto de línea y secreto con acentos, reintento dentro de un timeout, varios contactos en un texto y ocultarlos dos veces, dos tenants en el mismo logger, variables vacías y textos enormes o de solo emoji.

| # | Gravedad | Problema | Cómo se reproduce | Arreglo |
|---|---|---|---|---|
| 1 | Alta | Un secreto conocido aparecía en el log si iba escrito dentro de una URL o de un texto JSON | Secreto con espacios o comillas, en `encodeURIComponent(secreto)` | El logger busca también esas dos formas |
| 2 | Media | «Quiero dar de baja mi cita» se tomaba como «no me escriban más» | `isOptOut("Quiero dar de baja mi cita del martes")` | Cancelar una cita, reserva o visita ya no cuenta. También pasa en AI-automation |
| 3 | Media | El lint no veía un import prohibido escrito con acentos graves o con una variable | ``import(`@ai-agents/models`)`` en `core` | Se revisan, y el nombre de un import dinámico tiene que ser fijo |
| 4 | Media | Una respuesta buena se convertía en error si el proveedor fallaba al cerrar | Iterador cuyo `return()` lanza un error | Cerrar mal ya no cambia el resultado |
| 5 | Baja | Las cabeceras HTTP salían como `{}` en el log | `redact({ headers: new Headers(...) })` | Se muestran, con sus secretos ocultos |

Tests: `core/test/logger.test.ts`, `core/test/text.test.ts`, `models/test/stream.test.ts` y `tools/eslint/dependency-rule.test.ts`.

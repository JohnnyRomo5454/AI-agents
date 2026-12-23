# Revisión de la cola 09: lector de documentos

**Veredicto: CORREGIR.** Cuatro problemas, tres de ellos errores silenciosos que la nota de la cola no veía. Ya arreglados, cada uno con un test que antes fallaba.

`npm run check` y las demos pasaban. `documents:score` daba 0 porque ninguno de estos casos estaba en el conjunto.

| # | Gravedad | Problema | Cómo se reproduce | Arreglo |
|---|---|---|---|---|
| 1 | Alta | Un importe negativo leído sin signo se aprobaba en positivo | `Total (108.00)`, `-$108.00`, `108.00-`, `108.00 CR` o con guion largo, y un modelo que copia `108.00` | El código mira las marcas de negativo alrededor del número, en la cita y en su línea. `values.ts` (`isNegated`), `check.test.ts`, "a negative amount" |
| 2 | Alta | La misma factura se podía pagar dos veces | Se rechaza el original, una persona aprueba la copia, llega una tercera: se aprobaba sola | Aprobar toma la llave del documento. `review.test.ts`, "the number that a document owns" |
| 3 | Alta | `L.L.C.`, `S.L.` o `GmbH` hacían parecer otra empresa | Misma factura con el nombre escrito así: se aprobaba como nueva | Se quitan las terminaciones de empresa, con o sin puntos, solo al final. El número ya no pierde letras (`CO-123` era igual que `123`) |
| 4 | Media | Dos correcciones a la vez dejaban llaves que no eran de nadie | Dos personas cambian el número al mismo tiempo | Si un cambio no se guarda, las llaves vuelven a las del documento guardado |

## Probado y correcto
- Corregir y rechazar a la vez: queda rechazado y sin llaves.
- Fechas en inglés y español ("April 3rd, 2026", "3 de abril del 2026"); las que no se entienden van a revisión.
- El mismo contenido en otra empresa no cruza datos ni llaves.

## Observaciones, sin cambio
- "2026/04/03", "Friday, April 3, 2026" y "abril 3 de 2026" no se leen como fecha. Van a revisión, que es el lado seguro.
- Un archivo rechazado que se vuelve a subir devuelve el mismo documento rechazado: un rechazo por error no tiene vuelta. El panel lo tiene que decir antes de rechazar.

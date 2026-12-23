# Revisión de la cola 02

**Veredicto: CORREGIR.** Los cuatro problemas ya están arreglados, con sus tests. Ninguno hacía algo sin permiso ni lo hacía dos veces.

Se releyó el código del motor y su reporte, se corrieron `npm run check` y las demos, y se ejecutaron 11 casos que la cola no había probado. Ocho pasaron: los mismos ids en dos tenants, un esquema que transforma los datos, una decisión del equipo procesada dos veces, el presupuesto que se acaba justo después de actuar, una herramienta que modifica su entrada, un agente de un solo idioma, la misma petición dos veces a la vez, y una acción cortada a la mitad cuando el cliente pide una persona.

| # | Gravedad | Problema | Cómo se reproduce | Arreglo |
|---|---|---|---|---|
| 1 | Media | Si el resumen de una charla larga fallaba, el cliente se quedaba sin respuesta | `summarize` que rechaza, con historial largo | Se usa el resumen hecho por código y queda un aviso en el log |
| 2 | Media | Si ese resumen no terminaba nunca, el run tampoco: no respetaba su límite de tiempo | `summarize` que no resuelve | Tiene su propio plazo y se corta con el run |
| 3 | Media | «¿Me pueden comunicar con una persona?» no se entendía por regla fija; dependía del modelo | `asksForPerson(...)` con «comunicar», «transferir», «me pasas con» | Se agregaron esas formas, y se probó que «me pasan el precio» no cuenta |
| 4 | Baja | El nombre de una herramienta inventada por el modelo pasaba entero al historial, la traza y el log | Nombre de 100 000 letras | Se limpia y se corta a 64 caracteres |

Tests: `packages/agent-engine/test/review.test.ts`.

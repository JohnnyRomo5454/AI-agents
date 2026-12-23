# Revisión de la cola 08

**Veredicto: CORREGIR.** Los tres problemas ya están arreglados, cada uno con su test.

La hizo otra sesión que la que construyó la cola 08. Se corrieron `npm run check` (1698 tests en verde antes de tocar nada), las demos, `knowledge:score` y las evaluaciones de soporte y recepcionista, y se probaron 30 casos que esa cola no tenía: 21 frases de emergencia o que no lo son, 11 formas de decir el día y la hora, y 5 llamadas (el mismo «sí» cinco veces a la vez, el fin de la llamada tres veces, eventos desordenados, otro negocio y un «sí» en otro idioma a media pregunta).

| # | Gravedad | Problema | Cómo se reproduce | Arreglo |
|---|---|---|---|---|
| 1 | **Grave** | **Emergencias que el código no veía.** Bastaba «can you», «if», «sin» o «ago» en cualquier parte de la frase para callar el aviso. De 12 frases de peligro, fallaban 8 | "Can you help me, there is a gas leak", "Estoy sin luz y huele a gas", "I smelled gas a few minutes ago" | Esas palabras solo cuentan si van justo antes del peligro; el pasado, solo en la misma parte de la frase. Se añadió "smelled". `packages/voice/test/emergency.test.ts` |
| 2 | Media | Si `call_started` llegaba después de `call_ended`, quien llamó no llegaba al CRM | Fin de llamada primero, inicio después | Al llegar el inicio tarde se vuelve a escribir la ficha. `gateway.test.ts`, "events out of order" |
| 3 | Baja | «next weekend» dicho un sábado era ese mismo sábado, y «not Tuesday, Wednesday» incluía el martes | Las dos frases | `when.test.ts`, "said on a weekend" y "a day that is rejected" |

El arreglo del 1 se inclina hacia el aviso: "Last week, my kitchen was on fire", con la coma, ahora se trata como emergencia. Pasar una llamada de más cuesta mucho menos que perder una real. La lista de frases sigue siendo una lista: lo que no esté en ella solo lo ve el modelo.

Pasaron sin cambios: el «sí» repetido reserva una vez, el fin repetido hace un solo aviso al CRM, otro negocio no ve la llamada, un «sí» con la pregunta cortada no reserva, y «half past three», «quarter to five», «el martes a las tres y media» y «the first of August» se leen bien.

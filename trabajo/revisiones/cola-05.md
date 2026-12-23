# Revisión de la cola 05

**Veredicto: CORREGIR.** Los cuatro problemas ya están arreglados, cada uno con su test. Ninguno daba permisos al modelo ni mezclaba datos de clientes: eran frases que los controles de salida dejaban pasar, o que frenaban sin motivo.

Se leyó el código de `packages/guards` y su reporte, se corrieron `npm run check` (1022 tests), las demos, `knowledge:score` y las evaluaciones, y se ejecutaron 40 casos que la cola no había probado.

| # | Gravedad | Problema | Cómo se reproduce | Arreglo |
|---|---|---|---|---|
| 1 | Alta | El agente podía decir que era una persona: solo se frenaba "I am…" y "soy…" | "Yes, you are talking to a real person." · "Sí, hablas con una persona real." | Se reconocen las frases sobre quién contesta. Ofrecer una persona sigue pasando |
| 2 | Alta | Decir que algo estaba hecho, con un sustantivo, pasaba sin que ninguna herramienta lo hiciera | "I've made your booking." · "Ya hice tu reserva." · "Your appointment is all set." | Se añadieron esas formas en los dos idiomas |
| 3 | Media | Cualquier frase en inglés con "once" se leía con el número 11 (`once` en español) y se frenaba como cifra inventada | "Once it is approved, we write to you." | "once" solo es 11 rodeado de palabras en español (`packages/core/src/figures.ts`) |
| 4 | Baja | Un teléfono inventado y dicho dígito por dígito pasaba: cada dígito se tomaba por un conteo | "Call five one two, five five five, zero one seven seven." | Siete dígitos sueltos seguidos se tratan como teléfono |

Tests: `packages/guards/test/review.test.ts` y `packages/core/test/figures.test.ts`.

Para tener en cuenta: las frases se reconocen con reglas de palabras comunes. Una forma rara de decir que es una persona o que algo está hecho puede pasar, como ya avisa `docs/security.md`.

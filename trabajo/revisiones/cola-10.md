# Revisión de la cola 10: panel de administración

**Veredicto: CORREGIR.** Un problema, ya arreglado con un test que antes fallaba. La cola la hice yo mismo: se revisó buscando casos que no había probado.

`npm run check`, `npm run test:browser` y las demos pasaban al cerrarla, y la CI de `main` quedó en verde.

| # | Gravedad | Problema | Cómo se reproduce | Arreglo |
|---|---|---|---|---|
| 1 | Media | Guardar los ajustes y el tope diario a la vez perdía uno de los dos sin avisar. Cada ruta leía todo el negocio y lo volvía a escribir | `POST /v1/panel/settings` y `POST /v1/panel/budget` al mismo tiempo: el nombre y la retención volvían a los de antes | `storage.changeTenant` cambia solo lo que se le da, en una sentencia. `apps/server/test/panel-review.test.ts` |

## Probado y correcto (`apps/server/test/panel-review.test.ts`)
- A quien se le baja a solo lectura no puede escribir con la sesión que ya tenía.
- La misma respuesta guardada dos veces a la vez crea un solo documento.
- Otro negocio no puede descartar una pregunta de este, aunque sepa sus palabras.
- La misma pregunta en español, con y sin acentos y signos, cuenta como una.
- Una conversación cerrada no admite respuesta ni dueño nuevo; cerrarla dos veces no falla.
- El mismo correo con otras mayúsculas es la misma persona.
- Un periodo sin nada da ceros.

## Observación, sin cambio
- Si la respuesta a una pregunta sin respuesta falla al procesarse, la pregunta ya salió de la lista. El documento queda en Conocimiento como fallido, a la vista.

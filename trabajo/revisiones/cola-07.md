# Revisión de la cola 07

**Veredicto: CORREGIR.** Los seis problemas ya están arreglados, cada uno con su test o su evaluación.

La hizo la misma sesión que construyó la cola 07, así que se buscaron sobre todo casos que esa cola no había imaginado. Se corrieron `npm run check`, las demos, las evaluaciones y las pruebas de navegador, y se probaron 21 casos nuevos: 14 conversaciones y 7 páginas.

| # | Gravedad | Problema | Cómo se reproduce | Arreglo |
|---|---|---|---|---|
| 1 | Media | **«Cancela mi visita» recibía solo la fecha.** El cliente podía creer que quedó cancelada | "I need to cancel my visit JOB-1042, my email is laura@example.test" | Regla nueva para el agente: dice que no puede moverla ni cancelarla, que sigue como está, y ofrece una persona |
| 2 | Media | El chat desaparecía en webs que cambian de página reemplazando el `body` | `document.body = document.createElement("body")` | El widget vuelve a ponerse solo, con su conversación |
| 3 | Baja | Al corregir el teléfono se perdía el nombre en la solicitud | "yes, but my phone is 512-555-0143" | El nombre es el que se dijo antes |
| 4 | Baja | Un correo suelto se tomaba como una solicitud de presupuesto | "my email is laura@example.test" como primer mensaje | Pregunta qué necesita |
| 5 | Baja | Un 👍 enviaba la solicitud, pero la respuesta era «no tengo esa información» | Confirmar con 👍🏽 | La confirma |
| 6 | Baja | El guion largo que ponen los teléfonos no se reconocía en el código | "JOB–1042" | Se lee igual que el corto |

Del 3 al 5 son del modelo falso; el 1, el 2 y el 6 también pasarían con uno real.

Pasaron sin cambios: «sí» en otro idioma, otra pregunta en lugar del «sí», código y teléfono en mensajes separados, dos visitas seguidas, la etiqueta del widget puesta dos veces, `lang="es-MX"`, página de derecha a izquierda, móvil apaisado, navegador sin almacenamiento y 24 mensajes seguidos (avisa y deja reintentar).

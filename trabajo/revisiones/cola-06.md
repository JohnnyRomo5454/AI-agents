# Revisión de la cola 06

**Veredicto: CORREGIR.** Los ocho problemas ya están arreglados, cada uno con su test en `apps/server/test/review.test.ts`.

Se leyó el código de `apps/server` y su reporte, se corrieron `npm run check` (1150 tests), las demos, `knowledge:score` y las evaluaciones, y se probaron 10 casos nuevos: fallaron 8. Al arreglarlos se añadieron 2 más, el «sí» seguido de otra pregunta y el trabajo cortado a la mitad.

| # | Gravedad | Problema | Cómo se reproduce | Arreglo |
|---|---|---|---|---|
| 1 | Alta | **Se perdía una reserva confirmada.** Si después del «sí» llegaba otro mensaje enseguida, la respuesta se empezaba de nuevo con la confirmación ya gastada | "Yes" y al instante "How much is the oven cleaning?" (o dos "Yes" desde dos pestañas): 0 reservas | Una respuesta que gasta una confirmación, o que ya es un reintento, no se empieza de nuevo |
| 2 | Alta | **Un «sí» dicho a una persona hacía la reserva vieja del agente** | El agente pide confirmar, una persona toma la conversación y la devuelve, y el cliente escribe "Yes" | Al tomar la conversación se cancela lo que esperaba el sí del cliente |
| 3 | Alta | Si fallaba algo nuestro, el cliente se quedaba sin respuesta para siempre: solo se avisaba al equipo de que «un trabajo falló» | El motor lanza un error en cada intento | 3 intentos, y después se llama a una persona y se le dice al cliente |
| 4 | Media | Los errores de la API del widget no llevaban la cabecera CORS: el navegador los esconde, y un token vencido se ve igual que un servidor caído | Pedir la conversación con un token de hace 8 días | La cabecera va también en los errores |
| 5 | Media | Al recargar la página se perdían los botones de Sí y No | Pedir una reserva y recargar | `GET conversation` trae `options` |
| 6 | Media | Al recargar volvían los mensajes de una conversación cerrada | Cerrar desde el panel y volver a abrir los eventos | `GET conversation` trae `cursor`, y los eventos siguen desde ahí |
| 7 | Baja | Un mensaje solo con espacios abría una conversación y gastaba una respuesta | Enviar `"  \n "` | Se rechaza con 400 |
| 8 | Baja | Si un trabajo se cortaba a mitad de respuesta, el reintento repetía en vivo lo ya escrito | Cortar el motor después del primer trozo | Evento nuevo `restart` |

Pasaron sin cambios: el modelo caído (el cliente recibe un aviso) y el límite de mensajes de un negocio, que no afecta a otro.

Sin arreglar, para la cola 13: si un proceso muere sin avisar en los 3 intentos seguidos, el trabajo se da por perdido y se avisa al equipo, pero no se le dice nada al cliente.

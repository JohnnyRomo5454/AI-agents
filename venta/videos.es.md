# Guiones de video

[In English](videos.md)

Graba la pantalla a 1920 × 1080, con la voz aparte. Di en los primeros segundos que la empresa es inventada y la IA simulada. Sube cada video y pon su dirección donde dice `[VIDEO_LINK]`: la de la página está en `apps/site/src/links.ts`.

## 1. Asistente de web (60 segundos)

Corre `npm run demo:support` y abre http://localhost:3001/es/.

| Segundos | En pantalla | Voz |
|---|---|---|
| 0-8 | La web de Bright Home. El puntero va al chat | «Esta es la web de una empresa de limpieza inventada, con su asistente de IA, simulado.» |
| 8-20 | Escribe «¿Cuánto cuesta una limpieza profunda?» y luego «3 dormitorios» | «Contesta con los precios de la empresa. Si la respuesta depende de algo, pregunta.» |
| 20-28 | Pulsa el número de la fuente: muestra el documento, la página y las palabras | «Cada respuesta enseña de qué documento y página sale.» |
| 28-36 | «¿Limpian piscinas?» | «Cuando los documentos no lo dicen, lo dice.» |
| 36-48 | «Quiero una cotización para el viernes», los datos, el botón Sí | «Toma la solicitud y no envía nada sin un sí.» |
| 48-54 | «Hablar con una persona» | «Y una persona toma la conversación en el mismo chat.» |
| 54-60 | La línea que va en la web | «Una línea en tu web. Cuéntame qué te preguntan tus clientes.» |

## 2. Recepcionista telefónico (60 segundos)

Corre `npm run demo:receptionist` y abre http://localhost:3002. Activa «Voice on». La llamada entera dura más de dos minutos: graba a «Speed 4×» y corta.

| Segundos | En pantalla | Voz |
|---|---|---|
| 0-6 | Pulsa «Books, and then changes her mind» | «Una llamada a una empresa inventada, contestada por una IA. La llamada es simulada.» |
| 6-20 | El saludo y el pedido; a la derecha, lo que el código permitió | «Ofrece solo horas que el calendario de verdad tiene.» |
| 20-34 | «Heard as Lora», «Heard as Fifty»: ella corrige las dos | «La línea oyó dos cosas mal. Él repite todo, así que ella las corrige.» |
| 34-42 | «Yes», y aparece la visita | «Solo un sí la pone en el calendario.» |
| 42-50 | «Make it Thursday at three»: la visita se mueve | «Cambia de idea. La mueve. Hay una sola visita.» |
| 50-60 | El registro verde | «Tu equipo lo recibe escrito: qué se hizo y qué falta.» |

## 3. Lector de documentos (60 segundos)

Corre `npm run demo:documents` en una terminal, luego `npm run demo:panel` y abre http://localhost:3000/panel/ como dueño.

| Segundos | En pantalla | Voz |
|---|---|---|
| 0-8 | Una carpeta con facturas, pedidos y formularios | «Alguien pasa esto a una hoja todas las semanas.» |
| 8-18 | Corre `npm run demo:documents` | «El lector toma la carpeta. Los documentos y el modelo son inventados.» |
| 18-28 | «charged 12, ordered 10» en la salida | «Una factura que cobra más de lo pedido se queda esperando y dice por qué.» |
| 28-40 | El panel, Documents, uno que necesita revisión: elige un campo | «Cada dato está marcado en la página de donde se leyó.» |
| 40-50 | Corrige el campo y aprueba | «Una persona lo arregla en un paso, y queda escrito quién.» |
| 50-60 | Corre `npm run documents:score`: «Errors that passed without review: 0» | «La meta no es leerlo todo. Es no equivocarse en silencio.» |

## 4. El sistema completo (90 segundos)

Corre `npm run demo:all`. Cuenta el día en la terminal y deja el panel abierto: graba los dos.

| Segundos | En pantalla | Voz |
|---|---|---|
| 0-10 | La terminal, «1. Laura asks on the website» | «Un día de un negocio inventado. Todo aquí es simulado.» |
| 10-22 | Su pregunta y la respuesta con su documento | «Una pregunta en la web, contestada con la lista de precios.» |
| 22-45 | «2. Laura calls to book», hasta «Do you confirm?» y la línea del calendario | «Llama. Le ofrece horas libres, toma sus datos, los repite y agenda con su sí.» |
| 45-58 | «3. The invoice of a supplier arrives» | «Una factura que no suma se queda para una persona.» |
| 58-66 | «4. The owner looks at it and approves it» | «El dueño decide.» |
| 66-80 | El panel: Home, Inbox, la llamada | «Todo en un lugar: el chat, la llamada, el documento y el costo.» |
| 80-90 | La página de AI-automation | «Y el seguimiento sigue solo. Cuéntame de tu negocio.» |

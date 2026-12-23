# Reporte: cola 06, servidor, canales y atención humana

**Resultado:** terminada. Los 5 criterios de aceptación se cumplen.

## Qué se hizo
- **Revisión de la cola 05:** veredicto CORREGIR. Cuatro problemas, ya arreglados y con test. Detalle en `trabajo/revisiones/cola-05.md`.
- **`packages/channels`:** web, WhatsApp Cloud API y Telegram, cada uno con su proveedor falso y los mismos contract tests.
- **`apps/server`:** Hono con rutas `/v1`, validación y OpenAPI desde los mismos esquemas de Zod, `/health`, `/ready` y apagado ordenado. Servidor y trabajador juntos o separados (`ROLE`).
- **Acceso:** widget con clave por agente, sitios permitidos y visitante firmado; panel con roles, cookie `httpOnly` y CSRF; llaves de API con hash y revocables. Límites por dirección, cliente y negocio, en Postgres.
- **Flujo y personas:** juntar mensajes, reintentar envíos sin pagar otra vez el modelo, tomar, responder, devolver, cerrar, avisar de nuevo y aprobar. La regla del mensaje que llega mientras se responde está en `docs/channels.md`.
- **Base de datos:** migración `0005_server.sql`.
- `npm run dev`, `npm run demo:channels`, `docs/channels.md`, y al día el README, seguridad, arquitectura, datos, decisiones (29 a 33) y `.env.example`.

## Cómo se comprobó
- `npm run check`: 1150 tests en verde sobre PGlite. Con Postgres 16 real, 1157. Node 22; CI prueba además Node 24.
- `npm run demo`, `knowledge:score` y `evals --agent support` (43 de 43, 576 de 576 ataques frenados, con el modelo FALSO) siguen bien.
- A mano: el `curl` del README tal como está escrito, y servidor y trabajador en dos procesos sobre Postgres real, apagados con `SIGTERM`.

| Caso obligatorio | Test (en `apps/server/test`) |
|---|---|
| El mismo webhook 5 veces a la vez | `flow.test.ts`, "delivered 5 times at once" |
| Mensajes desordenados | `flow.test.ts`, "in the order they were written" |
| Falla el envío y se reenvía sin pagar el modelo | `flow.test.ts`, "without calling the model again" |
| La persona toma la conversación justo antes de la IA | `flow.test.ts`, "just before it answers" |
| Visitante con token de otro tenant | `http.test.ts`, "away from another" |
| Reconexión SSE a mitad de respuesta | `http.test.ts`, "reconnects in the middle of an answer" |

## Qué falló y se arregló
- El primer arranque del demo guardaba el agente antes que sus documentos y fallaba. Ahora van primero.
- WhatsApp y Telegram mostraban marcas `[3]` que allí no dicen nada. Se quitan; en la web se quedan.
- El inicio de sesión aceptaba un formulario de otro sitio. Ahora exige `application/json`.
- **CI falló después del primer cierre:** en sus máquinas, más lentas, los tests del servidor pasaban de 5 s (cada uno abre su base y aplica las migraciones). Solo ellos tienen ahora 30 s.

## Lo que NO está hecho
- No hay pantalla de widget ni de panel (colas 07 y 10).
- El único modelo es el falso. **WhatsApp y Telegram no se probaron con cuentas reales.**
- En una base real no hay forma de crear un negocio, su agente y sus usuarios sin código. Los canales sí se conectan con `apps/server/src/connect.ts`.
- No hay plantillas de WhatsApp: fuera de las 24 horas el mensaje queda para una persona.
- Los avisos al equipo solo van al log.
- Las sesiones vencidas y los contadores de límites que no se vuelven a usar no se borran solos.

## Avisos para las colas siguientes
- **CAMBIARON LOS CONTRATOS**, en commit propio: `InboundMessage` TIENE `attachment`, Y `AttachmentKind` ES NUEVO.
- **Cola 07:** el widget usa `POST /v1/widget/session`, `messages`, `GET conversation` y `events`. Los eventos son `delta`, `message` (reemplaza al texto en vivo del mismo `runId`) y `status`; si llega `status` `human`, el texto en vivo se descarta. Sin `Last-Event-ID` llegan de nuevo los mensajes anteriores. El negocio de demo está en `apps/server/src/demo`: el agente real va en `agents/support`.
- **Cola 10:** la API del panel ya existe; falta manejo de usuarios, de claves del widget y de conexiones.
- **Cola 11:** el modelo real se pone en `apps/server/src/boot.ts`, con sus precios.
- **Cola 13:** cada flujo SSE abierto consulta la base cada 300 ms; con muchos visitantes hará falta `LISTEN/NOTIFY`. El ritmo de Telegram se controla dentro de cada proceso, no entre varios. Detrás de un proxy hay que poner `TRUST_PROXY=true`.
- Un mismo cliente tiene una sola conversación abierta por canal, aunque el negocio tenga dos números.

## `[VERIFICAR]`
La política de red no dejó abrir `developers.facebook.com`, `core.telegram.org` ni `hono.dev`. Lo anotado en `packages/channels/src/whatsapp.ts` y `telegram.ts`:
- **WhatsApp:** forma de los mensajes, dirección de envío, versión `v23.0`, 4096 caracteres, ventana de 24 horas y códigos de error. La firma, la verificación y los botones se leyeron solo en resultados de búsqueda.
- **Telegram:** 4096 caracteres, 64 bytes por botón y los ritmos de 1 y 30 por segundo.
- Los pasos de `docs/channels.md` para conectar cuentas reales.

## Dependencias nuevas
| Paquete | Licencia | Por qué |
|---|---|---|
| `hono` 4.13 | MIT | La pide la cola. Rutas, límite de cuerpo, cookies y SSE probados, sin dependencias. No la 5: salió hace dos semanas |
| `@hono/node-server` 2.1 | MIT | Sirve Hono en Node. Del mismo equipo y con mantenimiento |

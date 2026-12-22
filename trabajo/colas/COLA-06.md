# Cola 06: Servidor, canales y atención humana

**Modelo:** Sonnet 5.6 · **Esfuerzo:** Alto · **Siguiente:** `COLA-07`

## Objetivo
Construir `apps/server` y `packages/channels`: por donde entran y salen los mensajes, de forma segura.

## Antes de empezar
1. Lee `CLAUDE.md` y sigue su apartado «Al empezar».
2. Revisa la **cola 05** como dice `CLAUDE.md` y escribe `trabajo/revisiones/cola-05.md`. Si hay que corregir, corrige antes de seguir.
3. Para esta cola lee además: `channel.ts`, `conversation.ts`, `storage.ts` y «Life of a message» de la arquitectura.

## Qué hay que construir
### 1. Servidor
- Hono. Rutas versionadas (`/v1`), validación con Zod y OpenAPI generado de los mismos esquemas.
- `/health` (vivo) y `/ready` (base de datos y migraciones). Apagado ordenado.
- Servidor y trabajador pueden correr juntos (demo) o separados (producción).

### 2. Acceso
- **Público (widget):** clave pública por agente, dominios permitidos y visitante con token firmado. Un visitante no puede leer la conversación de otro cambiando un id.
- **Panel:** usuarios por tenant con roles `owner`, `agent` y `viewer`. Sesión en cookie `httpOnly`, protección CSRF. En demo, un usuario de prueba visible.
- **Integraciones:** llaves de API guardadas con hash, con permisos y revocables.
- El tenant sale **siempre** de la credencial, nunca de lo que manda el cliente.

### 3. Límites
- Por IP, visitante y tenant, guardados en Postgres para que valgan con varios servidores. Tamaño máximo de cuerpo.

### 4. Canales
- Contract tests comunes: firma, repetidos, textos largos, lote con varios mensajes y avisos de entrega.
- **Web:** eventos en vivo por SSE. Si se corta la conexión, al volver recibe lo que faltó y no se repite la respuesta.
- **WhatsApp Cloud API:** verificación, firma, ventana de 24 horas, botones y lista numerada de respaldo. Fuera de la ventana no se manda texto libre: queda pendiente para una persona.
- **Telegram:** token secreto, botones y límites de ritmo.
- Adaptadores reales con fixtures y versión falsa de cada uno.

### 5. Flujo del mensaje
- Exactamente el de la arquitectura. Mensajes seguidos en pocos segundos se responden juntos.
- Mensaje nuevo mientras el agente responde: se termina o se cancela según lo ya hecho. Escribe la regla y pruébala.
- Audio, imagen o ubicación: respuesta amable de que no se puede leer, no silencio.

### 6. Atención humana
- Tomar, responder, devolver a la IA y cerrar. Mientras atiende una persona, la IA calla.
- Aviso al equipo con el resumen. Si nadie toma la conversación en X minutos, se avisa otra vez y se le dice la verdad al cliente.
- Aprobaciones `staff` desde la API.

## Casos que deben tener test
Además de los normales:
- El mismo webhook 5 veces a la vez: un mensaje y una respuesta.
- Mensajes que llegan desordenados.
- El envío falla después de generar la respuesta: se reenvía sin volver a pagar el modelo.
- La persona toma la conversación justo cuando la IA iba a contestar: la IA no manda nada.
- Visitante con token de otro tenant.
- Reconexión SSE a mitad de respuesta.

## Fuera de alcance
Interfaz del panel y del widget (colas 07 y 10).

## Criterios de aceptación
- `npm run dev` levanta todo sin cuentas, y un `curl` de ejemplo en el README conversa con un agente.
- `npm run demo:channels` muestra a la misma persona por web, WhatsApp y Telegram falsos.
- `docs/channels.md`: cómo agregar un canal y cómo configurar WhatsApp y Telegram reales.
- Los casos de la lista anterior tienen test.
- `npm run check` en verde y las demos de colas anteriores siguen funcionando.

## Cierre
Sigue «Al terminar» de `CLAUDE.md`. Responde con 5 líneas en español: qué se hizo, veredicto de la revisión, qué quedó pendiente, en qué rama está y cuál sigue.

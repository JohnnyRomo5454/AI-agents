# Reporte: cola 12, conexiones

**Resultado:** terminada. **Ninguna conexión se ha probado contra el servicio real:** no hay cuentas. Se probaron contra imitaciones construidas a mano, y cada una dice de dónde salió.

## AVISO: CAMBIOS DE CONTRATOS
Los dos solo **añaden**, y cada uno va en su commit con sus usos.
1. **`CONNECTIONS.TS` (NUEVO):** `Connection`, `PendingConnection`, `ConnectionStore` Y `Coordinator` (TURNOS Y MARCAS ENTRE PROCESOS). Migración `0009_connections.sql`.
2. **`DOCUMENT.TS`:** `HoldForReview`. UN DESTINO DE DOCUMENTOS PUEDE PEDIR UNA PERSONA; EL DOCUMENTO VUELVE A REVISIÓN.

## Qué se hizo
- **Revisión de la cola 11:** veredicto CORREGIR. Un problema (faltaban precios de modelos de Claude que pueden contestar en lugar del pedido), arreglado y con test. Detalle en `trabajo/revisiones/cola-11.md`.
- **AI-automation:** `WebhookCrm` manda el lead firmado. Ese repo no tiene servidor HTTP, así que hay un puente en `examples/crm-bridge/` con una copia de `lead-capture` fija en el commit `cc8c012` (con hashes). El otro repo no se tocó.
- **Calendarios:** Google Calendar y Cal.com.
- **Destinos de documentos:** Google Sheets, QuickBooks (factura sin pagar; proveedor desconocido, a revisión) y webhook firmado, con un flujo de n8n en `examples/n8n/`.
- **OAuth:** un módulo, con `state`, PKCE, renovación por turnos en la base y tokens cifrados. En el panel: **Ajustes → Cuentas** y un aviso en todas las pantallas si una vence.
- **MCP:** en `/mcp`, solo lectura, con las llaves de API del panel.
- **Direcciones escritas por un negocio:** solo `https` público, también tras redirecciones.
- `npm run demo:connected`, `docs/connectors.md`, 8 decisiones nuevas (59 a 66) y las variables nuevas en `.env.example`.

## Criterios de aceptación
| Criterio | Cómo se comprobó |
|---|---|
| Todo con fixtures y sin cuentas; origen dicho | Imitaciones en `packages/connectors/src/testing`, cada una con su origen y `[VERIFICAR]` |
| `npm run demo:connected` | `examples/connected/test/demo.test.ts`: el chat deja un lead calificado, la llamada una visita en el calendario y la factura sus filas en la hoja |
| Casos de la lista con test | Tabla de abajo |
| `npm run check` y demos anteriores | 2343 tests (2350 sobre Postgres 16 real), 46 de navegador, `npm run demo` bien |

| Caso | Test |
|---|---|
| Dos procesos renuevan el mismo token | `packages/connectors/test/oauth.test.ts` |
| El sistema externo contesta tarde | `calendars.test.ts`, `sinks.test.ts`, `oauth.test.ts` |
| El cliente revoca el acceso | `oauth.test.ts`, `apps/server/test/connected.test.ts` y el navegador |
| Webhook a una dirección interna, también tras redirección | `packages/connectors/test/guarded.test.ts` |
| Llave MCP de un negocio pidiendo el documento de otro | `mcp.test.ts`, `connected.test.ts` |
| Calendarios con los contract tests de la cola 08 | `calendars.test.ts` |

Además hay contract tests nuevos para el CRM y los destinos de documentos.

## Qué falló y se arregló
- Dos envíos simultáneos de un documento a una carpeta (código anterior) se quitaban el archivo a medias y uno fallaba. Lo encontró el contrato nuevo.
- La prueba de navegador de las cuentas venció una vez por tiempo (30 s). No se repitió en las 6 corridas completas siguientes y no encontré la causa.

## Lo que NO está hecho
- **Qué calendario, hoja o CRM usa cada negocio se escribe en código**, como sus herramientas. En el panel solo se conectan las cuentas: no se elige la hoja ni la cuenta de gastos.
- MCP se probó con el cliente oficial, no con Claude.
- El flujo de n8n no se importó en un n8n real; se ejecutó solo el código de su nodo.
- Cal.com usa llave de API, que no se guarda desde el panel.

## Dependencias nuevas
- `@modelcontextprotocol/server` 2.6.0 (Apache-2.0, SDK oficial; trae `core`, `zod` y `@opentelemetry/api`). Escribir el protocolo a mano, con sus dos épocas, no conviene.
- `@modelcontextprotocol/client` 2.6.0, solo para los tests. El SDK anterior (`sdk` 1.x) no habla la revisión vigente.

## `[VERIFICAR]`
No se abrieron las páginas oficiales de estos servicios. En la cola 11 la red bloqueó `developers.openai.com` y `ai.google.dev` y se indicó no seguir probando sitios; aquí se usaron los paquetes oficiales de npm y búsquedas. **Para comprobarlo hay que permitir en la red de la sesión** `developers.google.com`, `cal.com`, `developer.intuit.com`, `docs.n8n.io` y `modelcontextprotocol.io`.

La lista de puntos está al final de `docs/connectors.md`.

## Avisos para la cola 13
- Variables nuevas: `PUBLIC_URL`, `GOOGLE_CLIENT_ID/SECRET`, `INTUIT_CLIENT_ID/SECRET`.
- Cambiar `SERVER_SECRET` obliga a conectar las cuentas de nuevo.
- La tabla `done_keys` no se limpia nunca; conviene sumarla a la retención.
- `/mcp` no tiene límite de peticiones por llave; conviene en las pruebas de aguante.

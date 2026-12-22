# Cola 12: Conexiones: AI-automation, calendarios, hojas, contabilidad y MCP

**Modelo:** Sonnet 5.6 · **Esfuerzo:** Alto · **Siguiente:** `COLA-13`

## Objetivo
Construir `packages/connectors`: que los agentes trabajen con lo que el cliente ya usa.

## Antes de empezar
1. Lee `CLAUDE.md` y sigue su apartado «Al empezar».
2. Revisa la **cola 11** como dice `CLAUDE.md` y escribe `trabajo/revisiones/cola-11.md`. Si hay que corregir, corrige antes de seguir.
3. Para esta cola lee además: `business.ts`, `document.ts` y, en AI-automation, `modulos/lead-capture`.

## Qué hay que construir
### 1. AI-automation
- `CrmPort` que manda el lead por webhook firmado, con el formato de formulario que ya entiende `lead-capture`: `first name`, `email`, `phone`, `service`, `message` y campos extra. Así aprovecha su deduplicación, calificación y reparto.
- Mira si ese repo ya tiene servidor HTTP. Si no, entrega aquí un puente mínimo de ejemplo en `examples/crm-bridge/`. **No modifiques el otro repo.**
- Prueba conjunta: usa una copia fija por commit y comprueba que un chat termina en un lead calificado.

### 2. Calendarios
- Google Calendar y Cal.com con los contract tests de la cola 08. Los huecos ocupados salen del calendario real; la reserva lleva clave para no duplicar.

### 3. Hojas y contabilidad
- Google Sheets: agrega filas sin duplicar aunque se repita o alguien reordene la hoja.
- QuickBooks Online: factura de proveedor como **borrador o pendiente**, nunca pagada. Proveedor desconocido: a revisión.
- Webhook genérico firmado: sirve para n8n, Make y Zapier. Incluye un flujo n8n de ejemplo.

### 4. OAuth
- Un solo módulo: `state`, PKCE donde exista, renovación sin carreras entre procesos y tokens cifrados con la llave del entorno. Conexión vencida: aviso en el panel, no un fallo silencioso.

### 5. Servidor MCP
- `packages/connectors/mcp`: ofrece `search_knowledge`, `list_conversations` y `get_document` a clientes MCP como Claude. Solo lectura por defecto, con llave de API y permisos por tenant.
- Comprueba la versión vigente del protocolo y del SDK.

### 6. Catálogo
- `docs/connectors.md`: tabla con qué hace cada uno, permisos que pide y cómo obtenerlos.

## Casos que deben tener test
Además de los normales:
- Dos procesos renuevan el mismo token.
- El sistema externo tarda y responde después de nuestro tiempo máximo.
- El cliente revoca el acceso.
- Un webhook apunta a una dirección interna (`localhost`, `169.254.169.254`): se rechaza, también tras una redirección.
- Llave MCP de un tenant pidiendo un documento de otro.

## Fuera de alcance
Otros CRM directos: ya los cubre AI-automation.

## Criterios de aceptación
- Todo con fixtures y sin cuentas; mismas reglas de origen que la cola 11.
- `npm run demo:connected`: un chat crea un lead, una llamada reserva y una factura llega a la hoja.
- Los casos de la lista anterior tienen test.
- `npm run check` en verde y las demos de colas anteriores siguen funcionando.

## Cierre
Sigue «Al terminar» de `CLAUDE.md`. Responde con 5 líneas en español: qué se hizo, veredicto de la revisión, qué quedó pendiente, en qué rama está y cuál sigue.

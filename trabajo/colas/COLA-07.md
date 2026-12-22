# Cola 07: Agente 1: soporte con los documentos del negocio + widget web

**Modelo:** Opus 5.6 · **Esfuerzo:** Alto · **Siguiente:** `COLA-08`

## Objetivo
Primer agente vendible, y molde de los otros dos: un chat que se pega en cualquier web y responde con la información de la empresa.

## Antes de empezar
1. Lee `CLAUDE.md` y sigue su apartado «Al empezar».
2. Revisa la **cola 06** como dice `CLAUDE.md` y escribe `trabajo/revisiones/cola-06.md`. Si hay que corregir, corrige antes de seguir.
3. Para esta cola lee además: `agent.ts`, `docs/agent-engine.md`, `docs/knowledge.md` y `docs/evals.md`.

## Qué hay que construir
### 1. Agente `agents/support/`
- `blueprint.ts`, `tools.ts`, `evals/`, `demo.ts`, `README.md` y `README.es.md`. Esta es la estructura de todo agente: escríbela en `docs/new-agent.md` y crea `npm run new:agent <nombre>`.
- Herramientas:
  - `search_knowledge`
  - `check_order_or_job` (consulta de ejemplo). Pide un dato que solo sepa el dueño, con intentos limitados. Un número de pedido solo no alcanza.
  - `create_lead`, con confirmación del cliente, vía `CrmPort`
  - `request_human`
- Comportamiento:
  - Responde corto y con cita.
  - Pregunta cuando es ambiguo.
  - Separa lo que sabe de lo que no.
  - No vende si la persona tiene un problema.
  - Cambia de idioma con la persona.

### 2. Widget `apps/widget/`
- Una línea de `<script>` en cualquier web. Aislado con Shadow DOM para no romper estilos ni que los rompan. Preact y menos de 40 KB comprimido, comprobado en CI.
- Respuesta en vivo, citas desplegables, botones, confirmaciones, estado "te atiende una persona", reintento sin duplicar e historial al recargar.
- Color, logo, posición, saludo e idioma configurables. Modo claro y oscuro.
- Accesible: teclado, foco, lector de pantalla, contraste AA y movimiento reducido. Móvil a pantalla completa sin que el teclado tape la caja.
- El Markdown de la IA se muestra sin permitir HTML ni enlaces peligrosos.

### 3. Página de demo
- `apps/demo-site/`: la web inventada de Bright Home con el widget puesto. Tiene que verse como la de un negocio real y cuidado, no como una prueba. Usa la skill de diseño si está disponible.

### 4. Evaluaciones
- Mínimo 40 casos: respuestas, desconocidos, seguimiento, ambigüedad, idioma, cliente molesto, contradicciones y la batería de ataques.

## Casos que deben tener test
Además de los normales:
- Dos pestañas del mismo visitante.
- Web con CSS agresivo (`* { all: unset }`) y con CSP estricta.
- Servidor caído al abrir y a mitad de respuesta.
- Respuesta muy larga, enlace `javascript:` y texto de derecha a izquierda.
- Prueba en navegador con Playwright: conversación completa en escritorio y móvil, con capturas.

## Fuera de alcance
Panel de administración y canales de voz.

## Criterios de aceptación
- `npm run demo:support` abre la web de demo funcionando y sin llaves.
- Evaluaciones en verde con línea base guardada.
- README en inglés con: Problem, Solution, What it does and does not do, How it adapts to your business, Demo, Setup, Costs y guion de video de 1 minuto.
- Las capturas del README son reales.
- Los casos de la lista anterior tienen test.
- `npm run check` en verde y las demos de colas anteriores siguen funcionando.

## Cierre
Sigue «Al terminar» de `CLAUDE.md`. Responde con 5 líneas en español: qué se hizo, veredicto de la revisión, qué quedó pendiente, en qué rama está y cuál sigue.

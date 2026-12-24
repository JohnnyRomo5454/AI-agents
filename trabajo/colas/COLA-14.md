# Cola 14: Portafolio y material de venta

**Modelo:** Sonnet 5.6 · **Esfuerzo:** Alto · **Siguiente:** `COLA-15`

## Objetivo
Convertir el trabajo en algo que un cliente de Upwork entienda en 30 segundos.

## Antes de empezar
1. Lee `CLAUDE.md` y sigue su apartado «Al empezar».
2. Revisa la **cola 13** como dice `CLAUDE.md` y escribe `trabajo/revisiones/cola-13.md`. Si hay que corregir, corrige antes de seguir.
3. Para esta cola lee además: los README de los tres agentes y, en AI-automation, su carpeta `venta/` y su página si ya existen.

## Qué hay que construir
### 1. README principal
- Primer pantallazo: qué es, captura o GIF real y los tres agentes. Después: demo, arquitectura, calidad con números comprobables y contacto.

### 2. Página: YA EXISTE, no crear otra
- La demo pública está en https://johnnyromo5454.github.io/agents/ (llamada, chat y factura, en inglés y español). Vive en el repo `JohnnyRomo5454/johnnyromo5454.github.io`, carpeta `agents/`, y la mantiene el asistente de Johnny en el chat.
- **No crear GitHub Pages ni otra página en este repo.** Solo comprobar que el README enlaza a la demo y que los textos de venta la usan.
- El contacto es https://johnnyromo5454.github.io/#hire. No usar `[UPWORK_LINK]`, `[VIDEO_LINK]` ni "coming soon" en nada público.
- No dejar marcas `[VERIFICAR]` en README ni docs públicos: lo no comprobado va en una lista normal de pasos para conectar, sin afirmar nada falso.

### 3. Textos (`venta/`, inglés con versión en español)
- `portafolio.md`: 4 piezas (tres agentes y el sistema completo) con problema, solución y qué mostrar.
- `servicios.md`: cada servicio en 3 niveles con alcance, exclusiones, tiempo y precio **sugerido**, más el costo mensual que paga el cliente a terceros.
- `propuestas.md`: 5 propuestas cortas (chat de soporte, WhatsApp, recepcionista, documentos y rescate de un bot que inventa).
- `preguntas.md`: preguntas previas por servicio y respuestas a dudas típicas: "¿y si inventa?", "¿de quién son los datos?", "¿cuánto cuesta al mes?".
- `videos.md`: guion de 60 segundos por agente y uno de 90 del sistema, con qué comando correr y qué se ve en cada segundo.
- `auditoria-bot.md`: servicio de entrada barato, revisar el bot que el cliente ya tiene con la batería de ataques de la cola 05.

### 4. Honestidad
- Son proyectos propios de demostración y se dice así. Sin clientes, testimonios ni resultados inventados.

## Casos que deben tener test
Además de los normales:
- Enlaces y comandos de todos los README, comprobados con un script en CI.

## Fuera de alcance
Publicar en Upwork y grabar los videos: eso lo hace Johnny.

## Criterios de aceptación
- Alguien sin conocimientos técnicos entiende la primera pantalla. Descríbela con tus palabras en el reporte.
- Cada afirmación tiene un test, una demo o una medición detrás.
- Los casos de la lista anterior tienen test.
- `npm run check` en verde y las demos de colas anteriores siguen funcionando.

## Cierre
Sigue «Al terminar» de `CLAUDE.md`. Responde con 5 líneas en español: qué se hizo, veredicto de la revisión, qué quedó pendiente, en qué rama está y cuál sigue.

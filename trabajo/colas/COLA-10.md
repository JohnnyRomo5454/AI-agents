# Cola 10: Panel de administración

**Modelo:** Sonnet 5.6 · **Esfuerzo:** Alto · **Siguiente:** `COLA-11`

## Objetivo
Construir `apps/panel/`: donde el cliente ve, corrige y controla sus agentes. Es lo que más se verá en los videos.

## Antes de empezar
1. Lee `CLAUDE.md` y sigue su apartado «Al empezar».
2. Revisa la **cola 09** como dice `CLAUDE.md` y escribe `trabajo/revisiones/cola-09.md`. Si hay que corregir, corrige antes de seguir.
3. Para esta cola lee además: `docs/channels.md`, `document.ts` y la API de `apps/server`.

## Qué hay que construir
### 1. Bases
- React y Vite, tipos generados del OpenAPI, inglés y español. Usa la skill de diseño si está disponible: tiene que parecer un producto pagado, no una plantilla.
- Estados de carga, vacío, error y sin permiso en cada pantalla. Teclado, contraste AA y móvil.

### 2. Pantallas
- **Inicio:** conversaciones, resueltas por la IA, pasadas a personas, preguntas sin respuesta y costo. Cada número lleva a su lista. "Resuelta" se define con claridad en la pantalla.
- **Bandeja:** lista en vivo, conversación, resumen, tomar, responder y devolver. Aprobaciones pendientes con el detalle exacto.
- **Documentos:** el original al lado de los campos. Al elegir un campo se ve su evidencia en la página. Corregir y aprobar con teclado.
- **Conocimiento:** subir, ver estado, probar una búsqueda, y **preguntas sin respuesta** agrupadas, con un botón para agregar la respuesta.
- **Agentes:** editar instrucciones, herramientas y límites; probar el borrador en un chat al lado; publicar, comparar versiones y volver atrás. Antes de publicar corre las evaluaciones y avisa si algo empeora.
- **Llamadas:** transcripción y acciones en una línea de tiempo.
- **Costos:** por agente, canal y día, con tope y aviso.
- **Ajustes:** equipo, llaves, canales, código del widget y retención de datos.

### 3. Datos de demo
- `npm run seed`: dos empresas inventadas con un mes creíble de actividad, coherente entre pantallas.

## Casos que deben tener test
Además de los normales:
- Dos personas en la misma conversación y en el mismo documento.
- `viewer` no puede escribir, ni en la interfaz ni por API.
- Cambiar de empresa no deja nada de la anterior en pantalla.
- Mil conversaciones: la lista sigue fluida.
- Recorridos con Playwright en escritorio y móvil, con capturas.

## Fuera de alcance
Pagos, registro público de empresas e inicio de sesión con Google.

## Criterios de aceptación
- `npm run demo:panel` abre todo con datos y sin llaves.
- Revisaste cada pantalla mirando su captura, no solo el código.
- Los números de Inicio coinciden con la base de datos, con test.
- Los casos de la lista anterior tienen test.
- `npm run check` en verde y las demos de colas anteriores siguen funcionando.

## Cierre
Sigue «Al terminar» de `CLAUDE.md`. Responde con 5 líneas en español: qué se hizo, veredicto de la revisión, qué quedó pendiente, en qué rama está y cuál sigue.

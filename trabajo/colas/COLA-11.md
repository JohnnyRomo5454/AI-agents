# Cola 11: Modelos y plataformas de voz reales

**Modelo:** Sonnet 5.6 · **Esfuerzo:** Alto · **Siguiente:** `COLA-12`

## Objetivo
Adaptadores de Claude, OpenAI, Gemini, Retell y Vapi, probados con respuestas grabadas.

## Antes de empezar
1. Lee `CLAUDE.md` y sigue su apartado «Al empezar».
2. Revisa la **cola 10** como dice `CLAUDE.md` y escribe `trabajo/revisiones/cola-10.md`. Si hay que corregir, corrige antes de seguir.
3. Para esta cola lee además: `model.ts`, `voice.ts` y los contract tests de `packages/models`.

## Qué hay que construir
### 1. Modelos
- Texto en vivo, herramientas, salida con esquema, imágenes y PDF, uso con caché, cortes y rechazos. Cada uno pasa los contract tests.
- `tier` se traduce a modelo por configuración. **Consulta en la documentación oficial los nombres, precios y parámetros vigentes**; no uses los que recuerdes. Precios en un archivo con fecha y enlace.
- Diferencias que esconder: formato de esquemas, orden de resultados, ids de llamada que faltan y límites de tamaño.
- Errores traducidos a `AppError`. Se respeta el tiempo de espera que pide el proveedor.

### 2. Respaldo
- `FallbackModel`: si un proveedor falla **antes** de emitir nada, prueba el siguiente. Después de emitir, no cambia. Corta un proveedor caído por un rato.

### 3. Vectores
- OpenAI y Gemini. Claude no ofrece vectores propios [VERIFICAR]: documenta la alternativa.

### 4. Voz
- **Retell:** la firma `X-Retell-Signature` tiene el formato `v={ms},d={hex}`: HMAC-SHA256 sobre el cuerpo exacto y la marca de tiempo, con la API key marcada para webhooks. Confírmalo en `docs.retellai.com/features/secure-webhook`. Rechaza marcas viejas.
- **Vapi:** eventos, herramientas y autenticación según su documentación actual. Su editor visual Workflows se retiró en agosto de 2026: no lo uses como referencia.
- `npm run voice:export -- --platform retell`: genera la configuración lista para importar a partir del blueprint.

### 5. Prueba con llaves, opcional
- `npm run smoke -- --provider claude`: una llamada mínima por función, con tope de costo. Solo corre si hay llave. Nunca en CI.

## Casos que deben tener test
Además de los normales:
- Argumentos de herramienta partidos en muchos trozos y JSON con acentos o emojis cortados.
- Dos llamadas en paralelo intercaladas.
- 429 con y sin tiempo de espera, 529, corte a mitad y respuesta vacía.
- Firma correcta con marca de tiempo vieja.

## Fuera de alcance
Entrenar modelos y servicios propios de voz.

## Criterios de aceptación
- Todos pasan los mismos contract tests que el mock.
- Cada fixture dice de dónde salió: documentación oficial con enlace, o construido a mano y marcado `[VERIFICAR]`.
- `docs/providers.md`: comparación, cómo cambiar de proveedor y cómo estimar el costo mensual de un cliente.
- Los casos de la lista anterior tienen test.
- `npm run check` en verde y las demos de colas anteriores siguen funcionando.

## Cierre
Sigue «Al terminar» de `CLAUDE.md`. Responde con 5 líneas en español: qué se hizo, veredicto de la revisión, qué quedó pendiente, en qué rama está y cuál sigue.

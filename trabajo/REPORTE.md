# Reporte: cola 11, modelos y plataformas de voz reales

**Resultado:** terminada. **Ningún adaptador se ha probado contra el servicio real:** no hay llaves. Se probaron con respuestas construidas a mano desde la documentación o los paquetes oficiales, y cada fixture dice de dónde salió.

## Qué se hizo
- **Revisión de la cola 10:** veredicto CORREGIR. Un problema (guardar los ajustes y el tope diario a la vez perdía uno de los dos), arreglado y con test. Detalle en `trabajo/revisiones/cola-10.md`.
- **Modelos:** Claude (SDK oficial), OpenAI (Responses API) y Gemini, con texto en vivo, herramientas, salida con esquema, imágenes y PDF, caché, cortes y rechazos. Nombres en `packages/models/models.json` y precios con fecha y enlace en `prices.json`.
- **Respaldo:** `FallbackModel` pasa al siguiente proveedor solo si el primero no dijo nada, y deja descansar al que falla.
- **Vectores:** OpenAI y Gemini.
- **Servidor:** `MODEL_PROVIDER=claude,openai` elige proveedor y respaldo. Sin decir nada sigue el modelo falso.
- **Motor:** espera lo que pide el proveedor antes de reintentar (hasta 15 s; si pide más, no insiste).
- **Voz:** `RetellVoice` y `VapiVoice`, con firma, fecha vieja rechazada y transferencias solo a números configurados. `npm run voice:export -- --platform retell|vapi`.
- **Prueba con llave:** `npm run smoke -- --provider claude`, con tope de gasto. Sin llave no hace nada y se niega a correr en CI.
- **`docs/providers.md`**, `docs/voice.md`, READMEs, `.env.example` y 4 decisiones nuevas (55 a 58).

## Criterios de aceptación
| Criterio | Cómo se comprobó |
|---|---|
| Todos pasan los mismos contract tests que el mock | Claude, OpenAI, Gemini y el respaldo pasan `modelProviderContract`; los vectores `embeddingProviderContract`; Retell y Vapi `voicePlatformContract` |
| Cada fixture dice de dónde salió | Enlace oficial (Claude) o `[VERIFICAR]` (el resto), en `packages/models/test/fixtures` y `packages/voice/test/fixtures` |
| `docs/providers.md` | Escrito. El ejemplo de costo mensual se comprueba contra los precios en `providers-doc.test.ts` |
| Casos de la lista con test | Tabla de abajo |
| `npm run check` en verde y demos anteriores | 2164 tests en verde (2171 sobre Postgres 16 real), 45 de navegador, `npm run demo` bien |

| Caso | Test |
|---|---|
| Argumentos partidos en trozos, acentos y emojis cortados | `claude.test.ts`, `openai.test.ts` |
| Dos llamadas en paralelo intercaladas | `openai.test.ts` |
| 429 con y sin tiempo de espera, 529, corte a mitad, respuesta vacía | `claude.test.ts`, `gemini.test.ts` y el contrato |
| Firma correcta con fecha vieja | `packages/voice/test/platforms.test.ts` |

## Qué falló y se arregló
- El motor reintentaba sin mirar el tiempo que pedía el proveedor.
- La exportación a Retell daba dos herramientas con el nombre `end_call`. La nativa ahora es `hang_up`.
- Con Vapi faltaba devolver el nombre de la herramienta en cada respuesta.

## Lo que NO está hecho
- **El servidor no tiene ruta para recibir llamadas** de Retell ni de Vapi: están los adaptadores, falta conectarlos. La cola no lo pedía.
- **Los vectores del servidor siguen siendo los falsos.** Uno real tiene otra escala: hay que medir de nuevo los umbrales e indexar otra vez.
- El razonamiento de Claude no se reenvía en el siguiente paso de un turno (la API lo permite).
- Los límites de la demo (costo por respuesta, `maxSteps`) no se han medido con un modelo real.

## `[VERIFICAR]`
`developers.openai.com` y `ai.google.dev` no abrieron desde este entorno. **Para comprobarlo hay que permitir esos dos sitios en la red de la sesión**, y conviene añadir `docs.retellai.com` y `docs.vapi.ai`, que no se intentaron abrir.

- Precios y límites de tamaño de OpenAI y Gemini.
- Las respuestas de OpenAI y Gemini de las fixtures (salen de los tipos de sus paquetes oficiales). En Gemini también la firma de relleno de las llamadas, `RetryInfo` y cómo se indica el propósito de un vector.
- Que Claude no tiene vectores propios.
- Retell: el cuerpo de las funciones y de los webhooks, y cómo identifica cada petición. La firma sí se comprobó en su SDK oficial.
- Vapi: el envoltorio `message`, cómo firma una credencial HMAC y que su herramienta de colgar no choque con `end_call`.
- Retell y Vapi: que cada petición traiga la transcripción. Sin ella no se reserva nada.

## Avisos
- **CAMBIARON LOS CONTRATOS**, en dos commits propios:
  - `model.ts`: `ToolCall.signature`, `TokenUsage.cacheWriteTokens`, `TokenRates`, `ModelPrice.cacheWrite` y `longPrompt`.
  - `voice.ts`: `VoiceToolReply.tool`.
- **Claude:** `claude-opus-5-6` pide 30 días de retención de datos en la cuenta. Tiene activado el respaldo del lado del servidor: si sus controles rechazan una petición, contesta otro modelo de Claude y se cobra a su precio.
- **Cola 12:** con un modelo real, comprobar primero con `npm run smoke`.
- **Cola 13:** falta la ruta de voz en el servidor y las llaves de voz en la configuración.
- **Cola 14:** los README no pueden decir que funciona con un proveedor real hasta que pase la prueba con llave.

## Dependencias nuevas
| Paquete | Licencia | Para qué, y por qué no a mano |
|---|---|---|
| `@anthropic-ai/sdk` | Apache-2.0 | El SDK oficial, mantenido por Anthropic: sigue los cambios de la API y sus errores. Trae `@opentelemetry/api`, `standardwebhooks` y `json-schema-to-ts` |

`zod` ya estaba en el repo; ahora también lo usa `packages/models`. OpenAI, Gemini, Retell y Vapi van sin SDK: son pocas peticiones.

# Revisión de la cola 11: modelos y plataformas de voz reales

**Veredicto: CORREGIR.** Un problema, ya arreglado con un test que antes fallaba. La cola la hice yo mismo: se revisó buscando casos que no había probado.

`npm run check`, `npm run test:browser` y las demos pasaban al cerrarla, y la CI de `main` quedó en verde.

| # | Gravedad | Problema | Cómo se reproduce | Arreglo |
|---|---|---|---|---|
| 1 | Baja | Faltaban precios de modelos de Claude que pueden contestar en lugar del pedido (el respaldo del lado del servidor elige entre Claude 5.5 y anteriores). Se cobraba al precio del modelo esperado y quedaba un error en el log, al contrario de lo que dice `docs/providers.md` | `providerPrices()["claude-sonnet-5-5"]` no existía; tampoco Sonnet 5, Sonnet 4.6 ni Opus 4.7 | Precios de la página oficial en `prices.json`. `packages/models/test/review-11.test.ts` |

## Probado y correcto
- Si quien llama cancela, el respaldo no pregunta al segundo proveedor.
- Una herramienta sin argumentos de Claude llega con la entrada vacía.
- Vapi: un «sí» que llega en el mismo mensaje que la petición no reserva nada.
- Vapi: el final de la llamada dos veces, y antes de su inicio, deja una sola reserva.
- Un «sí» en español, con acentos y emoji, llega igual por el webhook.

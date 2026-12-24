# Reporte: cola 14, portafolio y material de venta

**Resultado:** terminada. La página **todavía no está publicada**: GitHub Pages está apagado en el repo y no lo activé.

**Contratos:** no cambió ninguno.

## Lo que te toca a ti
1. **Activar la página:** en GitHub, *Settings → Pages → Source: GitHub Actions*; luego, en *Actions → Pages*, «Run workflow». Quedará en `https://johnnyromo5454.github.io/AI-agents/`.
2. **Poner tus enlaces** antes de publicar: `[UPWORK_LINK]` y `[VIDEO_LINK]` en `apps/site/src/links.ts`, y en `README.md` y `venta/videos*.md`. Mientras estén sin llenar, la página los muestra como texto y no como enlace roto.
3. **Decidir si `venta/` se queda en el repo público.** La cola la pedía aquí y aquí está, pero este repo es público: un cliente puede leer tus precios sugeridos y tus propuestas. En AI-automation se sacaron del repo público. Si quieres lo mismo, hay que moverla (lo ya publicado queda en el historial).
4. **Revisar los precios** de `venta/servicios*.md` y `auditoria-bot*.md`: son sugerencias sin datos de mercado `[VERIFICAR]`. Igual los costos de voz, WhatsApp y servidor, que van sin cifra.

## Revisión de la cola 13
Veredicto **CORREGIR**. Cinco problemas, arreglados con test antes de seguir; el más grave: repetir `create-business` con el identificador de otro negocio creaba un dueño nuevo dentro de él. Detalle en `trabajo/revisiones/cola-13.md`.

## Qué se hizo
- **README principal:** primera pantalla con qué es, captura real y los tres asistentes; después demo, arquitectura, calidad con números y contacto.
- **Página** (`apps/site`, `npm run demo:site`), en inglés y español, con los colores y letras de AI-automation. El chat es **el agente de soporte real dentro del navegador** con el modelo falso: solo la búsqueda se rehace en memoria, y un test comprueba que contesta igual que con la base de datos en las conversaciones de las evals (mismos textos y fuentes). No manda nada fuera.
- **Medición:** 100 en rendimiento, accesibilidad, buenas prácticas y SEO de Lighthouse, móvil y computadora, en los dos idiomas (`docs/lighthouse.md`, medido en esta máquina).
- **`venta/`:** portafolio, servicios, propuestas, preguntas, videos y auditoría, en inglés y español.
- **Comprobador de enlaces y comandos** (`npm run check:docs`), en `npm run check` y en la CI.
- Flujo `.github/workflows/pages.yml`, que solo publica si Pages está activo.

## Primera pantalla, en mis palabras
Sobre azul, arriba, un aviso: proyectos de demostración, empresa inventada, IA simulada. A la izquierda, en grande: «Tus clientes preguntan lo mismo todo el día. Que les conteste un asistente», una frase que dice que contesta con tus documentos, agenda por teléfono y pasa tus facturas a datos, y que cuando no sabe te llama. A la derecha, un teléfono con el chat funcionando y preguntas listas para tocar. En el móvil, el texto va primero y el chat justo debajo. No hay palabras técnicas.

## Lo que encontré y arreglé
- El agente en español no entendía «3 habitaciones» tras preguntar el precio («No tengo esa información»), y tras dos pasos daba el precio de otra limpieza. Arreglado en el modelo falso, con un caso nuevo en las evals.
- Un enlace roto en `docs/providers.md`.
- Frases viejas en los README de los agentes (decían que no había pantalla de revisión ni conexiones).
- Un fallo de diseño del chat de la página (nombre al lado del texto), ahora con test.

## Criterios de aceptación
| Criterio | Cómo se comprobó |
|---|---|
| Primera pantalla clara para alguien no técnico | Descrita arriba; capturas en computadora y móvil. No la probó una persona ajena |
| Cada afirmación con test, demo o medición | Números del README y de la página atados al repo por test; enlaces a la prueba en la página. Suavicé dos frases que prometían de más |
| Enlaces y comandos de todos los README en CI | `scripts/check-docs.ts`; enlaces externos no se abren |
| Página sin JavaScript y en móvil pequeño | `apps/site/test/page.browser.test.ts`, a 320 px |
| `npm run check` y demos anteriores | En verde; `npm run demo`, `demo:connected`, `demo:all` y `test:browser` pasan |

## Qué queda
- Grabar los videos y publicar en Upwork.
- La página dice que en la demo es el 20 de julio de 2026: es a propósito, para que documentos y visitas no caduquen.
- Lighthouse se midió a mano; no corre en CI.
- Lo pendiente de antes sigue igual: ningún modelo ni servicio real probado, y el servidor todavía no recibe llamadas reales.

## Avisos para la cola 15
- Si cambias casos de evals o ataques, `scripts/readme-numbers.test.ts` y `apps/site/test/page.test.ts` fallarán hasta actualizar los números.
- El buscador de la página (`apps/site/src/memory-search.ts`) copia la consulta SQL: si cambia la búsqueda, `parity.test.ts` lo dirá.
- La cola 14 la hice y la comprobé yo; los textos de venta no tienen test de contenido, solo de enlaces y comandos. Conviene leerlos con ojos de cliente.

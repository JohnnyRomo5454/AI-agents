# Reporte: cola 14, portafolio y material de venta

**Resultado:** terminada con la versión de la cola que llegó a `main` mientras trabajaba: **sin página en este repo**, porque la demo pública ya existe en tu sitio.

**Contratos:** no cambió ninguno.

## La cola cambió a mitad
El commit `599c567` cambió el apartado 2: no crear GitHub Pages ni otra página, enlazar a `https://johnnyromo5454.github.io/agents/` y contactar por `https://johnnyromo5454.github.io/#hire`, sin `[UPWORK_LINK]`, `[VIDEO_LINK]`, «coming soon» ni `[VERIFICAR]` en lo público. Yo ya había construido la página (`apps/site`, en inglés y español, con el agente real corriendo en el navegador, 100 en Lighthouse). **La quité.** Si algún día la quieres, está en el historial (commits `e488b41` y `3611a55`).

## Lo que te toca a ti
1. **Abrir la demo en vivo** y comprobar que los dos enlaces (inglés y `#es`) cargan: desde esta sesión no la abrí.
2. **Decidir si `venta/` se queda en el repo público.** La cola la pide aquí y aquí está, pero un cliente puede leer tus precios sugeridos y tus propuestas. En AI-automation se sacaron del repo público. Moverla no la borra del historial.
3. **Revisar los precios** de `venta/servicios*.md` y `auditoria-bot*.md`: son sugerencias sin datos de mercado. Los costos de voz, WhatsApp y servidor van sin cifra.
4. **Antes de enviar propuestas,** revisa las reglas de Upwork sobre enlaces externos: tu sitio tiene contacto. No las comprobé.

## Revisión de la cola 13
Veredicto **CORREGIR**. Cinco problemas, arreglados con test antes de seguir; el más grave: repetir `create-business` con el identificador de otro negocio creaba un dueño nuevo dentro de él. Detalle en `trabajo/revisiones/cola-13.md`.

## Qué se hizo
- **README principal:** primera pantalla con qué es, enlace a la demo en vivo, captura real y los tres asistentes; después demo, arquitectura, calidad con números y contacto.
- **`venta/`:** portafolio, servicios, propuestas, preguntas, videos y auditoría, en inglés y español, con la demo en vivo y el aviso de que sigue reglas fijas y no corre este código.
- **Comprobador de enlaces y comandos** (`npm run check:docs`), en los tests y en la CI.
- Un test que impide que vuelvan `[VERIFICAR]`, los huecos de enlaces o «coming soon» a un documento público. Las marcas siguen en el código, como pide `CLAUDE.md`.

## Primera pantalla, en mis palabras
Un título y una frase en grande: tres asistentes que le quitan trabajo a un negocio pequeño, uno atiende la web, otro contesta el teléfono y otro pasa documentos; cuando no saben, llaman a una persona. Lo mismo en español. Debajo, el enlace para llamar a la demo en vivo, una foto del chat dando un precio con su fuente y una tabla de tres filas con lo que hace cada uno y hasta dónde se ha probado.

## Lo que encontré y arreglé
- El agente en español no entendía «3 habitaciones» tras preguntar el precio («No tengo esa información»), y tras dos pasos daba el precio de otra limpieza. Arreglado en el modelo falso, con un caso nuevo en las evals.
- Un enlace roto en `docs/providers.md`.
- Frases viejas en los README de los agentes (decían que no había pantalla de revisión ni conexiones).

## Criterios de aceptación
| Criterio | Cómo se comprobó |
|---|---|
| Primera pantalla clara para alguien no técnico | Descrita arriba. No la probó una persona ajena |
| Cada afirmación con test, demo o medición | Números del README atados al repo por test (`scripts/readme-numbers.test.ts`). Los textos de venta se revisaron a mano |
| Enlaces y comandos de todos los README en CI | `scripts/check-docs.ts`; los enlaces externos, incluida la demo en vivo, no se abren |
| `npm run check` y demos anteriores | En verde; `npm run demo`, `demo:connected`, `demo:all` y `test:browser` pasan |

## Qué queda
- Grabar los videos y publicar en Upwork.
- Lo pendiente de antes sigue igual: ningún modelo ni servicio real probado, y el servidor todavía no recibe llamadas reales.

## Avisos para la cola 15
- Si cambias casos de evals o ataques, `scripts/readme-numbers.test.ts` fallará hasta actualizar los números.
- La demo en vivo vive en otro repo y sus afirmaciones no las cubre ningún test de este.
- La cola 14 la hice y la comprobé yo; los textos de venta no tienen test de contenido, solo de enlaces y comandos. Conviene leerlos con ojos de cliente.

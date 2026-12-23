# Reporte: cola 10, panel de administración

**Resultado:** terminada. Todo se probó con el modelo FALSO y dos negocios inventados. **No se ha usado con un modelo real ni con clientes reales.**

## Qué se hizo
- **Revisión de la cola 09:** veredicto CORREGIR. Cuatro problemas (un importe negativo que se aprobaba en positivo, la misma factura pagable dos veces, `L.L.C.` que parecía otra empresa y llaves huérfanas), ya arreglados y con test. Detalle en `trabajo/revisiones/cola-09.md`.
- **`apps/panel`:** React y Vite, en inglés y español, claro y oscuro, escritorio y móvil. Inicio, bandeja, documentos, conocimiento, asistentes, llamadas, costos y ajustes. Los tipos de la API se generan desde el OpenAPI.
- **Servidor:** rutas `/v1/panel/*` (números, conversaciones, aprobaciones, conocimiento, preguntas sin respuesta, asistentes, llamadas, costos, ajustes, equipo, canales), con las respuestas descritas en el OpenAPI. Tomar una conversación que atiende otra persona pide confirmación (`force`). Sirve el panel construido en `/panel/`.
- **Datos:** migración `0008_panel.sql` (quién atiende, preguntas sin respuesta, desde cuánto del tope avisar), con aislamiento por cliente y borrado.
- **Demo:** `npm run demo:panel` y `npm run seed`: Bright Home y Harbor Dental, con un mes de actividad hecha pasando mensajes, llamadas y archivos por el código de verdad.

## Criterios de aceptación
| Criterio | Cómo se comprobó |
|---|---|
| `npm run demo:panel` abre todo con datos y sin llaves | Arrancado y recorrido; `apps/panel/test/demo.test.ts` comprueba los datos y que sembrar dos veces no cambia nada |
| Cada pantalla revisada mirando su captura | Escritorio claro y oscuro (también en español), móvil, solo lectura y el segundo negocio, más diálogos, comparación de versiones y aviso de evaluaciones |
| Los números de Inicio coinciden con la base, con test | `apps/server/test/panel.test.ts` y `apps/panel/test/panel.browser.test.ts` |
| Casos de prueba con test | Tabla de abajo |
| `npm run check` en verde y demos anteriores | 1929 tests en verde (1936 sobre Postgres 16 real), 45 de navegador, `npm run demo` bien |

| Caso | Test (`apps/panel/test/panel.browser.test.ts`, y en la API `apps/server/test/panel.test.ts`) |
|---|---|
| Dos personas en la misma conversación y en el mismo documento | "two people at the same time" |
| `viewer` no escribe, ni en la pantalla ni por API | "somebody who can only look" |
| Cambiar de negocio no deja nada del anterior | "changing of business" |
| Mil conversaciones | "a thousand conversations" |
| Recorridos en escritorio y móvil, con capturas | "every screen" (quedan en `.data/screenshots/panel`) |

## Qué falló y se arregló
Lo encontraron los recorridos y las capturas:
- Al cambiar de negocio se veía un instante el anterior. Ahora cada entrada y salida empieza una sesión nueva de la página.
- «Añadir la respuesta» a una pregunta sin respuesta la guardaba en los documentos internos, que el asistente no lee.
- El visor de PDF rompía al cerrarse; al guardar con el teclado se veía un instante el valor viejo; en el móvil la aprobación quedaba cortada.

## Lo que NO está hecho
- No hay alta de negocios ni pagos (fuera de alcance), ni acceso con Google, ni recuperar contraseña.
- El aviso del tope diario se ve en Inicio y queda en el log del servidor: **no se manda correo ni mensaje**.
- Las listas se refrescan cada pocos segundos; no llegan al instante.
- Los nombres de los campos de un documento salen en inglés también en español.
- Las llamadas no tienen audio: se ve la transcripción y las acciones.
- La accesibilidad se comprobó con las reglas automáticas (axe, WCAG A y AA) y con teclado en documentos. No se probó con un lector de pantalla.
- Los costos de la demo son inventados (tabla de precios de la demo).

## `[VERIFICAR]`
Ninguno nuevo: esta cola no usa APIs externas.

## Avisos para las colas siguientes
- **Los contratos (`packages/contracts`) no cambiaron.**
- **MIGRACIÓN NUEVA:** `0008_panel.sql`.
- **Cola 11:** el chat de prueba y «publicar» usan el motor y los casos de `agents/support/evals`. En el borrador solo corren de verdad las herramientas de lectura; las demás fingen. Con un modelo real hay que ver cuánto cuesta correr los casos al publicar. Sin la tabla de precios del modelo real, Costos no sirve.
- **Cola 12:** `send_quote` existe solo en la demo del panel (`apps/panel/demo/businesses.ts`), para tener algo que apruebe el equipo.
- **Cola 13:** hay que construir el panel (`npm run build:panel`) antes de arrancar el servidor, o no hay `/panel/`. `npm run seed` crea cuentas con contraseña pública: nunca sobre datos reales.
- **Cola 14:** para el video, `npm run demo:panel`. Capturas en `docs/images/panel-*.png`.

## Dependencias nuevas
Todas con mantenimiento activo. Ninguna llega al servidor: son del navegador o de construcción.

| Paquete | Licencia | Para qué, y por qué no a mano |
|---|---|---|
| `react`, `react-dom` | MIT | Lo pedía la cola |
| `vite`, `@vitejs/plugin-react` | MIT | Lo pedía la cola |
| `@tanstack/react-query` | MIT | Leer, refrescar y no mezclar datos viejos con nuevos; a mano es donde salen los errores |
| `pdfjs-dist` | Apache-2.0 | Dibujar el PDF original y marcar las palabras |
| `@fontsource-variable/figtree` | OFL-1.1 | La misma letra que el widget, sin pedirla a otro sitio |
| `@types/react`, `@types/react-dom` | MIT | Tipos |

`axe-core` y `playwright` ya estaban en el repo. No se usó `openapi-typescript`: pide TypeScript 5 y el repo usa 6.

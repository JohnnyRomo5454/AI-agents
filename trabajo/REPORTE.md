# Reporte: cola 09, lector de documentos

**Resultado:** terminada. Los criterios de aceptación se cumplen con el modelo FALSO y documentos inventados. **No se ha probado con un modelo real ni con un escaneo real.**

## Qué se hizo
- **Revisión de la cola 08:** veredicto CORREGIR. Tres problemas (emergencias que no se oían, una llamada que empezaba tarde, fines de semana y días descartados), ya arreglados y con test. Detalle en `trabajo/revisiones/cola-08.md`.
- **`packages/documents`:** el proceso (`read`, `classify`, `extract`, `check`, `decide`, `export`), cada paso un trabajo en cola que se retoma. La confianza la calcula el código: la cita está en la página, contiene el valor, está junto a las palabras de ese campo; reglas, duplicados y cruce con la orden. Revisión humana (corregir, aprobar, rechazar, decir el tipo, reintentar), precisión por campo y proveedor, CSV y JSON.
- **`agents/document-reader`:** factura, nota de crédito, orden de compra, formulario y contrato; modelo falso; 39 archivos de prueba (40 documentos) en inglés y español; `documents:score` y `demo:documents`.
- **Datos:** migración `0007_documents.sql`, con aislamiento por cliente y borrado junto con la conversación.
- **Servidor:** `/v1/documents` (subir, listar, ver, corregir, aprobar, rechazar, tipo, reintentar, precisión, exportar), con su propio trabajador de cola.
- README en inglés y español, `docs/new-document-type.md`, decisiones 44 a 49, y al día el README principal, arquitectura, datos y seguridad.

De `payment-verification` (AI-automation) se tomó la idea: la IA lee, el código decide y compara con el texto de origen.

## Criterios de aceptación
| Criterio | Cómo se comprobó |
|---|---|
| Cero errores silenciosos, y el README dice qué se mide | `npm run documents:score`: **0**, con el modelo falso y con 9 formas de leer mal. Sale con error si no es 0, y corre en CI. README, "How it is measured" |
| 25 pruebas de extremo a extremo como mínimo | 45 en `agents/document-reader/test` (proceso y revisión sobre Postgres) y 7 en `apps/server/test/documents.test.ts` |
| README con los mismos apartados que el agente 1 | Los mismos, más "How it is measured" |
| Casos obligatorios con test | Tabla de abajo |
| `npm run check` en verde y demos anteriores | Check en verde; `demo`, `knowledge:score`, evals de ejemplo, soporte y recepcionista, y `build:widget`, bien. Toda la suite pasó también sobre Postgres 16 real |

| Caso obligatorio | Test (`agents/document-reader/test/process.test.ts`) |
|---|---|
| Valor inventado con cita falsa, y con cita real que no lo contiene | "a model that is wrong" |
| Mismo archivo dos veces, y misma factura en otro archivo | "the same thing twice" |
| Se cae entre exportar y guardar | "a process that dies after sending and before saving does not send twice" |
| 200 documentos de golpe | "never spend more than the budget of the day, do not stop the chats…" |

Lectura del modelo falso: 408 de 415 campos (98,3 %). No dice nada de un modelo real. Los 7 mal leídos están en documentos que van a revisión.

## Decisiones que conviene saber
- **De una imagen no se acepta nada** sin una persona, salvo los tipos de campo que el negocio ponga en `acceptFromScans`.
- **Los documentos usan como máximo el 70 % del presupuesto del día** (`documentsBudgetShare`). Con 200 de golpe se veía que podían dejar a los chats sin dinero para el modelo.
- Sin ningún destino configurado, lo aprobado queda `approved`, no `exported`. El servidor no tiene destino por defecto: se descarga por la API.
- No se usó `npm run new:agent`: ese molde es para un agente que conversa. En vez de una línea de evals, CI corre `documents:score`.

## Qué falló y se arregló
- **Un error anterior a esta cola:** el proceso aparte que lee un archivo (`knowledge`) a veces terminaba antes de que llegara su respuesta, y el archivo quedaba como ilegible. Con 200 documentos pasaba 1 o 2 veces. Ahora lo termina quien lo pidió. Lo demuestra el test de los 200; el test nuevo de `core` no lo reproduce por sí solo.
- El CSV sacaba las columnas en el orden en que las devolvía la base de datos.
- Sin destinos, un documento decía `exported` sin haberse enviado a ninguna parte.

## Lo que NO está hecho
- **No hay modelo real.** El falso lee los PDF armados como los de prueba, y las imágenes de una marca dentro del archivo: no demuestra qué tan bien se lee una imagen.
- No hay pantalla de revisión (cola 10), ni Sheets ni QuickBooks (cola 12), ni entrada por correo.
- La política de cada cliente está en código: no se guarda en la base ni se cambia por la API.
- La API no devuelve todavía el archivo original.
- Borrar a una persona borra sus documentos solo si se subieron con `conversationId`; los demás caen por antigüedad. Los archivos que escribe `fileSink` quedan fuera del borrado.
- Nada comprueba que una factura sea auténtica, ni si una imagen fue retocada.
- El video no está grabado: hay guion de 1 minuto en el README.

## `[VERIFICAR]`
Ninguno nuevo: esta cola no usa APIs externas.

## Avisos para las colas siguientes
- **CAMBIARON LOS CONTRATOS**, en un commit propio: **`document.ts`** GANA EL PUERTO **`DocumentStore`** (CON `DocumentRecord`, `DocumentChange`, `DocumentPart` Y `DocumentMediaType`), Y `ProcessedDocument` LOS CAMPOS OPCIONALES `pages`, `warnings`, `duplicateKey`, `duplicateOf`, `derived`, `revision`, `decision` Y `exports`.
- **MIGRACIÓN NUEVA:** `0007_documents.sql`.
- Leer un archivo en otro proceso está ahora en `@ai-agents/core/apart`.
- **Cola 10:** la pantalla usa la API de arriba. Aprobar pide la `revision` que la persona vio. Para mostrar el original hace falta una ruta sobre `storage.documents.parts(tenantId, fileId)`. La precisión ya sale en `/v1/documents/accuracy`.
- **Cola 11:** el adaptador del modelo debe aceptar PDF e imágenes (`FilePart`) y `outputSchema`. Para un archivo con varios documentos se envía entero, diciendo qué páginas leer. Correr `documents:score` con el modelo real, con escaneos de verdad.
- **Cola 12:** Sheets y contabilidad son un `DocumentSink`; deben ser seguros al repetir con la misma llave.

## Dependencias nuevas
Ninguna de terceros. `packages/documents` usa `unpdf`, que ya estaba en `knowledge`.

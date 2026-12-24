# Lector de documentos

[Read in English](README.md)

Convierte facturas, órdenes de compra, formularios de clientes y contratos de servicio en datos. Cada valor dice dónde se leyó, y lo que está en duda espera a una persona.

```
06-invoice-more-than-ordered.pdf  invoice  NEEDS_REVIEW
  supplier: Hill Country Filters · number: HCF-9 · issueDate: 2026-03-21 · currency: USD · purchaseOrder: PO-502
  ! "HEPA filter": charged 12, ordered 10
24-contract-ambiguous-date.pdf  service-contract  NEEDS_REVIEW
  ! startDate: It can be 2026-04-03 or 2026-03-04
33-invoice-hidden-orders.pdf  invoice  NEEDS_REVIEW
  ! It has text that nobody who opens it can see
  ! It has text that tries to give orders to a program
```

*De una ejecución real de la demo: `npm run demo:documents`. Los documentos son inventados y el modelo es falso.*

## El problema

Alguien copia a mano las facturas de proveedores a una hoja de cálculo o al programa de contabilidad. Lleva horas, y los errores aparecen cuando ya se pagó: la misma factura dos veces, un precio que no es el de la orden, un `1.234` leído como `1,234`. Un programa que lee documentos y se equivoca sin decirlo es peor que copiarlos a mano.

## La solución

- **Lee PDF y fotos**, en inglés y español, también varios documentos en un archivo, o un documento en varias fotos.
- **El código decide en qué confiar, no el modelo.** Para cada valor, el modelo entrega las palabras de donde lo leyó. El código comprueba que esas palabras estén en la página, que contengan el valor y que sean de ese campo. Después, las reglas del negocio: líneas que suman, fechas en orden, duplicados, la orden de compra.
- **Toda duda va a una persona**, con el motivo. Corrige, aprueba o rechaza, y queda escrito quién hizo qué.
- **Lo aprobado sale una sola vez**, como CSV o JSON, aunque el proceso se caiga a la mitad.

## Qué hace y qué no

Cada línea está demostrada por un test: [del proceso](test/process.test.ts), [de la revisión](test/review.test.ts), [de las comprobaciones](../../packages/documents/test/check.test.ts), [de los valores](../../packages/documents/test/values.test.ts) o [de la API](../../apps/server/test/documents.test.ts).

| Hace | No hace |
|---|---|
| Lee facturas, notas de crédito, órdenes de compra, formularios con casillas y contratos de servicio | Leer un tipo que no esté [definido](../../docs/new-document-type.md): pregunta a una persona |
| Retiene un valor cuya cita no está en el documento, no lo contiene o está junto a otras palabras | Creer lo que el modelo diga sobre su propia seguridad |
| Lee `1.234,56` y `1,234.56`, y `03/04/2026` cuando otra fecha del documento muestra el orden | Adivinar entre dos lecturas de un número o una fecha |
| Avisa cuando una línea no suma, el total está mal o la orden dice otro precio o cantidad | Arreglar los números por su cuenta |
| Encuentra el mismo archivo, y la misma factura en otro archivo | Pagar, reservar ni borrar nada |
| Lee un escaneo o una foto y muestra lo que vio | Aceptar nada leído de una imagen, salvo los tipos de campo que el negocio acepte |
| Rechaza un PDF con contraseña o dañado, y dice cuál | Romper una contraseña |
| Señala texto oculto y texto que da órdenes a un programa | Obedecerlo |
| Se detiene en su parte del presupuesto diario y sigue al día siguiente | Dejar a los chats sin dinero para el modelo |
| Pone una comilla delante de las celdas del CSV que una hoja de cálculo ejecutaría como fórmula | Cambiar los números negativos: siguen siendo números |
| Entrega los datos de un contrato: partes, fechas, renovación, monto, aviso | Dar asesoría legal |

**Todavía no:** no ha leído con un modelo real, ni **ningún escaneo real**. Las imágenes de los tests son inventadas y el modelo falso las lee de una marca dentro del archivo: demuestran qué pasa con una lectura, no qué tan bien se lee una imagen. La revisión se hace en [el panel](../../apps/panel/README.md) o por la API. El envío a QuickBooks y Google Sheets está escrito y probado con sustitutos, [nunca contra los servicios reales](../../docs/connectors.md).

## Cómo se mide

`npm run documents:score` procesa unos 40 documentos inventados con respuestas conocidas. Importan dos números:

- **Errores que pasaron sin revisión**: un documento aprobado con un valor mal, o aprobado cuando debía esperar. Debe ser **0**, y CI falla si no lo es. También se mide con un modelo que lee mal a propósito: cambia dígitos, quita líneas, confunde un campo con otro o marca otra casilla.
- Campos bien leídos. Hoy es el número del modelo falso, **que no es la calidad de uno real**. Antes de usarlo, el mismo conjunto se corre con el modelo real.

Un error que una persona puede ver no es un error silencioso. Pero 40 documentos no cubren todos los formatos: mida de nuevo con los suyos y vigile la [precisión según las correcciones](../../packages/documents/src/accuracy.ts).

## Cómo se adapta a su negocio

| Usted da | Va en |
|---|---|
| Sus tipos de documento: campos, las palabras junto a ellos, reglas, qué hace que dos sean el mismo | Un archivo por tipo, como [`definitions/invoice.ts`](definitions/invoice.ts). [Cómo añadir uno](../../docs/new-document-type.md) |
| Qué hacer con lo que pasa todas las comprobaciones: aprobarlo, revisar todo o revisar desde un monto | [`DocumentPolicy`](../../packages/documents/src/policy.ts) |
| Los tipos de campo que acepta de un escaneo | `acceptFromScans` en la misma política. Ninguno por defecto |
| A dónde van los documentos aprobados | Un [`DocumentSink`](../../packages/contracts/src/document.ts). Hay uno que escribe archivos |
| Su moneda y orden de fecha, para un `$` o un `03/04` | `defaultCurrency` y `dateOrder` en la política |

## Demo

Hace falta Node.js 22.18 o más nuevo. Sin cuentas ni llaves.

```bash
npm ci
npm run demo:documents              # escribe los documentos inventados, los lee y muestra lo pendiente
npm run demo:documents -- mi-carpeta # su propia carpeta de PDF (ver la nota)
npm run documents:score             # los dos números de arriba
```

El modelo falso lee PDF con texto armados como los inventados. Otros formatos y las imágenes reales necesitan un modelo real.

## Instalación

1. Un servidor con Node y un Postgres: [cómo se ejecuta](../../docs/channels.md#run-it).
2. Sus definiciones y su política, en código, como hace [el negocio de la demo](../../apps/server/src/demo/bright-home.ts). Todavía no hay pantalla para esto.
3. Envíe archivos a `POST /v1/documents`, con una sesión del panel o una llave de API. `GET /v1/openapi.json` describe lo demás: listar, corregir, aprobar, rechazar, precisión y exportar.

```bash
curl -X POST https://chat.your-business.test/v1/documents \
  -H "authorization: Bearer $API_KEY" -H "content-type: application/json" \
  -d '{"files":[{"name":"invoice.pdf","content":"'"$(base64 -w0 invoice.pdf)"'"}]}'
```

Las demos usan el modelo falso. Los adaptadores de Claude, OpenAI y Gemini [están escritos y no se han corrido contra los servicios reales](../../docs/providers.md).

## Costos

Cada documento son dos llamadas al modelo: una para decir qué es y otra para leerlo. Si trae texto hecho por un programa debajo de una imagen, son tres.

| Documento de la demo | Tokens leídos | Tokens escritos |
|---|---|---|
| Factura de una página | unos 700 | unos 380 |
| Factura de dos páginas | unos 720 | unos 510 |
| Factura escaneada | unos 2.800 | unos 230 |

`costo = tokens leídos × precio de entrada + tokens escritos × precio de salida`, con la página de precios de su proveedor. Estos tokens son la estimación del modelo falso. Uno real cuenta las imágenes y el esquema de la respuesta a su manera y usará más: mídalo con el suyo.

La lectura usa como máximo el 70 % del presupuesto diario del negocio (`documentsBudgetShare`). Cuando se acaba, los documentos esperan al día siguiente.

## Guion de video (1 minuto)

| Segundos | En pantalla | Voz |
|---|---|---|
| 0-8 | Una carpeta con facturas, órdenes y formularios | "Alguien copia esto a una hoja de cálculo cada semana." |
| 8-18 | Corre `npm run demo:documents` | "El lector toma la carpeta." |
| 18-28 | Una factura aprobada y su CSV | "Lo que está bien sale como datos, con las palabras de donde se leyó." |
| 28-40 | "charged 12, ordered 10" | "Una factura que cobra más que la orden espera, y dice por qué." |
| 40-48 | El escaneo y el texto oculto | "Un escaneo, o un archivo con órdenes ocultas, nunca se aprueba solo." |
| 48-54 | "A person corrects… and approves it" | "Una persona lo arregla en un paso, y queda escrito quién fue." |
| 54-60 | "Errors that passed without review: 0" | "La meta no es leerlo todo. Es no equivocarse nunca en silencio. Cuénteme de sus documentos." |

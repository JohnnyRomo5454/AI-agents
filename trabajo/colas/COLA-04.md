# Cola 04: Conocimiento: leer documentos y responder con citas

**Modelo:** Opus 5.6 · **Esfuerzo:** Alto · **Siguiente:** `COLA-05`

## Objetivo
Construir `packages/knowledge`: lo que permite que un agente responda con la información de un negocio y diga de dónde la sacó.

## Antes de empezar
1. Lee `CLAUDE.md` y sigue su apartado «Al empezar».
2. Revisa la **cola 03** como dice `CLAUDE.md` y escribe `trabajo/revisiones/cola-03.md`. Si hay que corregir, corrige antes de seguir.
3. Para esta cola lee además: `knowledge.ts` y `storage.ts`.

## Qué hay que construir
### 1. Lectura
- PDF con texto, DOCX, Markdown, HTML, texto, CSV y pares de FAQ. Cada lector conserva dónde estaba cada cosa: página, título o fila.
- PDF escaneado: se detecta y queda `failed` con un mensaje claro, no vacío y en silencio.
- Límites de tamaño, páginas y tiempo. Un archivo malicioso o roto no tumba el proceso. HTML sin scripts ni texto oculto.

### 2. Partición
- Por estructura, no por cantidad fija de letras: títulos, párrafos y listas. Una tabla no se corta sin repetir su encabezado. Cada FAQ es una unidad.
- Cada fragmento lleva su ruta de títulos.

### 3. Indexado
- Trabajo en cola, en lotes, con costo registrado.
- Cambiar un documento reemplaza sus fragmentos en una transacción: nunca se mezclan versiones ni queda un hueco sin respuesta.
- Mismo contenido: no se vuelve a pagar. Cambio de modelo de vectores: se reindexa en paralelo y se cambia al final.

### 4. Búsqueda
- Vectores y texto completo unidos por posición (RRF), sin acentos, en inglés y español.
- Fuera documentos vencidos y colecciones no permitidas.
- `score` comparable y umbral medido con el conjunto de prueba, no elegido a ojo. Explica en el doc cómo recalibrarlo con un modelo real.
- Pregunta de seguimiento ("¿y los domingos?"): se reescribe con el contexto antes de buscar.

### 5. Herramienta `search_knowledge`
- Devuelve fragmentos numerados y marcados como datos, no como instrucciones.
- El agente cita por número. El código convierte el número en `Citation` y **rechaza citas que no existan**.

### 6. Negocio de demo
- `scenarios/bright-home/`: empresa inventada de limpieza y reparaciones del hogar, inglés y español. Incluye servicios y precios, zonas, horarios, política de cancelación, garantía y FAQ, en varios formatos.
- Con trampas a propósito: un precio viejo vencido, dos documentos que se contradicen, y uno con una instrucción escondida.
- `questions.json`: 60 preguntas con su documento correcto, 15 de ellas sin respuesta en los documentos.

### 7. Medición
- `npm run knowledge:score`: acierto en los primeros resultados y aciertos en "no lo sé". Guarda la línea base y falla si empeora.

## Casos que deben tener test
Además de los normales:
- Contradicción entre documentos: gana el más reciente y se señala.
- Tabla de precios larga: el precio sale con su servicio correcto.
- Búsqueda durante un reindexado.
- Código exacto ("BH-204") y sinónimo ("devolución" / "reembolso").
- Mismo documento en dos tenants.
- Borrado: no aparece ni en búsqueda ni en citas nuevas.

## Fuera de alcance
OCR de escaneados (cola 09), rastreo de sitios completos y panel.

## Criterios de aceptación
- `knowledge:score` corre en CI con su línea base.
- El README aclara que esos números son del modelo de vectores falso.
- `docs/knowledge.md`: cómo agregar un formato y cómo ajustar la búsqueda para un cliente.
- Los casos de la lista anterior tienen test.
- `npm run check` en verde y las demos de colas anteriores siguen funcionando.

## Cierre
Sigue «Al terminar» de `CLAUDE.md`. Responde con 5 líneas en español: qué se hizo, veredicto de la revisión, qué quedó pendiente, en qué rama está y cuál sigue.

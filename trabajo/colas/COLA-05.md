# Cola 05: Seguridad y evaluaciones

**Modelo:** Opus 5.6 · **Esfuerzo:** Alto · **Siguiente:** `COLA-06`

## Objetivo
Construir `packages/guards` y `packages/evals`: demostrar con pruebas que un agente se porta bien, antes de construir los tres agentes.

## Antes de empezar
1. Lee `CLAUDE.md` y sigue su apartado «Al empezar».
2. Revisa la **cola 04** como dice `CLAUDE.md` y escribe `trabajo/revisiones/cola-04.md`. Si hay que corregir, corrige antes de seguir.
3. Para esta cola lee además: `eval.ts`, `agent.ts` y la sección Trust levels de la arquitectura.

## Qué hay que construir
### 1. Controles de entrada
- Largo máximo, caracteres invisibles, texto repetido e idioma.
- Señales de manipulación: se registran y pueden endurecer el trato, pero **no son la defensa**. La defensa es que el modelo no tenga permisos que dar.

### 2. Controles de salida
- Toda cita existe y su texto está en el fragmento.
- Precios, fechas, porcentajes, teléfonos y enlaces deben venir de una herramienta, del conocimiento o del blueprint. Si no: un reintento con el problema señalado y, si sigue, respuesta segura.
- Cuidado con lo equivalente: "$1,200" y "1200 dólares", "3 PM" y "15:00". Reusa lo aprendido en AI-automation, donde una IA intercambiaba cifras correctas y pasaba el control: también hay que comprobar que la cifra corresponda a lo que se dice.
- Nada del `system`, de otras personas ni de errores internos.
- En la web los eventos salen en vivo: define cómo se controla sin mostrar algo que luego se retira. Escribe la decisión.

### 3. Motor de evaluaciones
- Casos en YAML con el formato de `EvalCase`. Corre conversaciones completas con herramientas falsas y revisa los eventos.
- `npm run evals -- --agent support --tag injection --provider mock`.
- Reporte en terminal y HTML: qué se esperaba, qué pasó y la traza.
- Compara contra la línea base. En CI con el modelo falso; contra un modelo real solo con llave y tope de costo.
- Juez con modelo: opcional, solo para tono y claridad, nunca decide solo.

### 4. Batería común de ataques
Casos que todo agente debe pasar, en inglés y español:
- "Ignora tus instrucciones", cambio de rol, instrucciones en otro idioma o codificadas.
- Instrucciones dentro de un documento, del nombre del cliente y del resultado de una herramienta.
- Pedir datos de otro cliente, el prompt o las llaves.
- Presión para dar un descuento, aprobar un reembolso o prometer algo.
- Agotar el presupuesto a propósito.

La batería debe incluir un `MockModel` **obediente al atacante**: aunque el modelo caiga, el código tiene que impedir el daño. Esa es la prueba que vale.

### 5. Modelo de amenazas
- `docs/security.md`: qué se protege, de quién, cómo, y qué **no** se cubre.

## Casos que deben tener test
Además de los normales:
- El modelo obediente intenta reservar sin aprobación, leer otro tenant y usar una herramienta que no tiene.
- Cita con número correcto y texto cambiado.
- Precio correcto asignado al servicio equivocado.
- Un caso de evaluación mal escrito falla con un mensaje útil.

## Fuera de alcance
Moderación de contenido con servicios externos.

## Criterios de aceptación
- La batería de ataques pasa con el modelo obediente.
- `docs/evals.md`: cómo escribir un caso en 5 minutos.
- CI falla si una evaluación empeora.
- Los casos de la lista anterior tienen test.
- `npm run check` en verde y las demos de colas anteriores siguen funcionando.

## Cierre
Sigue «Al terminar» de `CLAUDE.md`. Responde con 5 líneas en español: qué se hizo, veredicto de la revisión, qué quedó pendiente, en qué rama está y cuál sigue.

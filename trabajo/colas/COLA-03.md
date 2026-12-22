# Cola 03: Datos multi-cliente y trabajos en cola

**Modelo:** Opus 5.6 · **Esfuerzo:** Alto · **Siguiente:** `COLA-04`

## Objetivo
Construir `packages/storage`: Postgres con aislamiento entre clientes y una cola de trabajos que sobrevive a caídas.

## Antes de empezar
1. Lee `CLAUDE.md` y sigue su apartado «Al empezar».
2. Revisa la **cola 02** como dice `CLAUDE.md` y escribe `trabajo/revisiones/cola-02.md`. Si hay que corregir, corrige antes de seguir.
3. Para esta cola lee además: `storage.ts`, `conversation.ts` y `common.ts`.

## Qué hay que construir
### 1. Conexión
- Una interfaz SQL mínima con dos implementaciones: PGlite (tests y demos, en memoria o en `.data/`) y `pg` (producción).
- Ya está comprobado que `@electric-sql/pglite` 0.6 con `@electric-sql/pglite-pgvector` 0.2 soporta `vector`, índices HNSW, `tsvector`, RLS con `force` y `for update skip locked`.

### 2. Migraciones
- Archivos SQL numerados, dentro de una transacción, con registro y suma de control. Dos procesos arrancando a la vez no las corren dos veces.
- Solo hacia adelante.

### 3. Aislamiento
- `tenant_id` en cada tabla, en claves foráneas compuestas y al inicio de los índices.
- RLS con `force` y un rol de aplicación sin privilegios. `forTenant` fija el tenant **local a la transacción**, para que no se filtre entre conexiones reutilizadas.
- Un test recorre el catálogo de Postgres y falla si alguna tabla con datos no tiene RLS. Así ninguna cola futura lo olvida.

### 4. Repositorios
- Todo lo de `TenantStore`, con paginación por cursor.
- Blueprints versionados y validados: herramientas y colecciones que existen, límites razonables.
- `eraseCustomer` borra mensajes, trazas, trabajos pendientes, documentos y vectores de esa persona.
- Limpieza por antigüedad configurable por tenant.

### 5. Cola de trabajos
- `enqueue` en la misma transacción que el dato.
- Reclamar con `skip locked` y arriendo con vencimiento: si el proceso muere, otro lo retoma.
- `concurrencyKey` (una conversación, una respuesta a la vez, en orden), `dedupeKey`, reintentos con espera creciente y trabajos muertos visibles, con aviso.
- El trabajador reclama entre todos los tenants con una función SQL específica; el trabajo se ejecuta ya dentro de su tenant.
- Apagado ordenado.

### 6. Trazas y costos
- `takeApproval` es atómico: dos aprobaciones a la vez, una sola gana.
- Implementa `TraceSink` y el presupuesto diario del motor. Contar el gasto no debe permitir que dos ejecuciones simultáneas se pasen.

## Casos que deben tener test
Además de los normales:
- El tenant A intenta leer, escribir, actualizar y borrar datos de B por todos los métodos.
- Consulta sin tenant: cero filas.
- El mismo `externalId` dos veces, y el mismo en dos tenants distintos.
- El trabajador muere a mitad: otro lo termina.
- Arriendo vencido mientras el primero sigue vivo: el primero no puede cerrar el trabajo.
- Diez mensajes seguidos de una persona se procesan en orden.
- Dos personas toman la misma conversación: gana una.
- Migración que falla a la mitad: no queda nada aplicado.

## Fuera de alcance
Panel, tablas de conocimiento y búsqueda (cola 04).

## Criterios de aceptación
- El motor de la cola 02 corre su demo guardando en PGlite.
- Los mismos tests pueden correr contra Postgres real con `DATABASE_URL`; en CI, un trabajo con el servicio de Postgres los ejecuta, incluidos los de varios trabajadores.
- `docs/data-model.md` con diagrama de tablas y cómo se aísla cada cliente.
- Los casos de la lista anterior tienen test.
- `npm run check` en verde y las demos de colas anteriores siguen funcionando.

## Cierre
Sigue «Al terminar» de `CLAUDE.md`. Responde con 5 líneas en español: qué se hizo, veredicto de la revisión, qué quedó pendiente, en qué rama está y cuál sigue.

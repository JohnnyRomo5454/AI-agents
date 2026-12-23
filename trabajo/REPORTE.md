# Reporte: cola 03, datos multi-cliente y trabajos en cola

**Resultado:** terminada. Los 5 criterios de aceptación se cumplen.

## Qué se hizo
- **Revisión de la cola 02:** veredicto CORREGIR. Cuatro problemas, ya arreglados y con test. Detalle en `trabajo/revisiones/cola-02.md`.
- **`packages/storage`:** conexión (PGlite y `pg`), migraciones, aislamiento por cliente, repositorios, borrado de una persona, limpieza por antigüedad, cola de trabajos, trazas y presupuesto diario.
- **`npm run demo:engine`** ahora guarda todo en PGlite y sigue la charla después de reiniciarse. **`npm run demo:storage`** muestra dos clientes en una base, un trabajador que muere a mitad y el borrado de una persona.
- **`docs/data-model.md`:** tablas, aislamiento, cola, dinero y borrado.
- **CI:** un trabajo nuevo corre todos los tests contra un Postgres 17 real.

## Cómo se comprobó
- 533 tests en verde con PGlite, en Node 22 y 24 y en clones limpios. Con Postgres 16 real, 540: se suman 7 que necesitan varias conexiones, como matar un proceso con SIGKILL u ocho trabajadores a la vez.
- Se rompieron a propósito 44 reglas, una por una. Los tests detectaron 42. Para una de las otras dos faltaba un test, y se escribió. La que queda es una protección doble: `pg` ya descarta solo una conexión rota.
- Un test usa un dueño de la base sin privilegios de administrador, como en los servicios alojados. Ahí apareció un error: ese dueño veía los trabajos de todos los clientes sin pedirlo. Está arreglado, y se comprobó también en un servidor recién creado. La protección completa necesita Postgres 16 o posterior.

| Caso obligatorio | Test, en `packages/storage/test/` |
|---|---|
| El tenant A intenta todo sobre datos de B | `isolation.test.ts` |
| Consulta sin tenant: cero filas | `isolation.test.ts` |
| El mismo `externalId` dos veces y en dos tenants | `conversations.test.ts` |
| El trabajador muere a mitad | `worker.test.ts` y `several-processes.postgres.test.ts` |
| Arriendo vencido con el primero vivo | `worker.test.ts` |
| Diez mensajes seguidos, en orden | `worker.test.ts` |
| Dos personas toman la misma conversación | `conversations.test.ts` |
| Migración que falla a la mitad | `database.test.ts` |

## Avisos para las colas siguientes
- **CAMBIARON LOS CONTRATOS**, en un commit propio y con todos sus usos corregidos:
  - LAS INTERFACES DE MEMORIA DEL MOTOR (`ApprovalStore`, `ActionLedger`, `ReserveBudget`) PASARON DE `agent-engine` A `contracts/run-memory.ts`.
  - `TenantStore` TIENE DOS GRUPOS NUEVOS: `history`, LO QUE LEE EL MODELO CON LAS LLAMADAS A HERRAMIENTAS, Y `actions`, LAS ACCIONES EN DUDA QUE UNA PERSONA CIERRA.
  - `jobs` TIENE `listDead` Y `retry`. `NewJob` Y `ProcessedDocument` TIENEN `conversationId`.
  - DE UNA ACCIÓN VALE EL PRIMER RESULTADO QUE SE GUARDA.
- **Todas:** una tabla nueva llama a `isolate_by_tenant`, y si tiene `conversation_id` se agrega a `OF_A_CONVERSATION`. Si se olvida, un test falla. No se puede abrir `forTenant` dentro de otro: da error, a propósito.
- **Cola 04:**
  - Las tablas de conocimiento y sus vectores no existen todavía, así que `eraseCustomer` no borra vectores. Si algún documento de conocimiento pertenece a una persona, necesita `conversation_id`.
  - PGlite se abre sin la extensión `vector`: hay que agregarla en `src/pglite.ts`. La imagen de Postgres de CI ya la trae.
  - `catalog.collections` recibe la conexión del tenant: ahí va la consulta a la tabla de colecciones. Mientras tanto, un agente con colecciones se rechaza salvo que se configure.
  - El costo de los vectores también pasa por `reserveBudget`.
- **Cola 06:**
  - Al terminar un run, guardar `run.messages` con `history.append`, la respuesta y su envío en una sola transacción. Antes de procesar, `history.get` dice si ese run ya terminó.
  - `conversations.create` da `conflict` si la persona ya tiene una charla abierta: en la misma transacción, `findOpen` la devuelve.
  - `costs` y el presupuesto son cosas distintas: hay que llamar a `costs.add` una vez por run.
  - Llenar `conversationId` en cada trabajo, o el borrado de una persona no lo alcanza.
  - `cleanUp()` necesita una tarea diaria. El trabajador revisa la cola cada 500 ms.
- **Cola 13:** con 8 conexiones a la vez y 20 000 trabajos en cola, reclamar cuesta alrededor de 1 ms por trabajo. Sube cuando un solo cliente tiene miles esperando en filas ocupadas (7 ms con 2 000). Conviene medirlo en la prueba de carga.

## Qué queda
- El borrado de una persona es por canal: si escribió por dos, se pide dos veces.
- No hay lectura de trazas en el contrato. La agrega quien haga el panel.
- Los sitios de documentación de Postgres, `pg` y PGlite están bloqueados desde aquí. Se usaron los tipos de los paquetes instalados y todo lo que se afirma se ejecutó contra las versiones reales.
- `[UPWORK_LINK]` sigue pendiente en el README.
- `[VERIFICAR]`: ninguno.

## Dependencias nuevas
| Paquete | Licencia | Por qué |
|---|---|---|
| `pg` 8.23 | MIT | El cliente de Postgres habitual en Node, con mantenimiento activo. Escribir el protocolo a mano no tiene sentido |
| `@electric-sql/pglite` 0.6 | Apache-2.0 | Postgres dentro de Node: tests y demos sin instalar nada. Ya decidido en la decisión 4 |
| `@types/pg` 8.23 | MIT | Solo para desarrollo |

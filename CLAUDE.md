# Reglas del repo AI-agents

Dueño: Johnny Romo. Es su segundo repo de portafolio para Upwork, junto a [AI-automation](https://github.com/JohnnyRomo5454/AI-automation). Aquel automatiza **procesos del CRM**; este tiene **agentes que conversan, contestan el teléfono y leen documentos**.

Lo ven clientes: cada archivo público tiene que parecer de un producto serio.

## Antes de escribir código
Lee en este orden, y nada más que lo que haga falta:
1. Este archivo.
2. Tu cola: `trabajo/colas/COLA-NN.md`.
3. `docs/architecture.md` y `docs/decisions/README.md`.
4. Los contratos que use tu cola en `packages/contracts/src/`.

## Reglas que no se rompen
1. **Todo es demo.** Datos inventados, dominios `.test`, teléfonos `555-01XX`. Nunca pedir a Johnny cuentas, llaves, pagos ni pruebas a mano. Lo real se prueba con respuestas grabadas (fixtures).
2. **El modelo propone, el código decide.** Permisos, dinero, identidad, límites y validaciones van en código, nunca en el prompt.
3. **Todo pertenece a un cliente (`tenantId`).** Sin tenant no se lee ni se escribe. La base de datos también lo impide.
4. **Todo lo que llega puede llegar dos veces, tarde o desordenado.** Cada entrada y cada acción externa es idempotente y tiene un test que lo demuestra.
5. **Un agente que no sabe, lo dice y pasa a una persona.** Nunca inventa precios, horarios ni políticas.
6. **Siempre se presenta como asistente de IA**, y pedir una persona funciona en cualquier momento.
7. **Los contratos no se cambian de paso.** Si hace falta, el cambio va en un commit propio, con todos sus usos corregidos, y se avisa EN MAYÚSCULAS en el reporte.
8. **Nada inventado sobre APIs externas.** Se comprueba en la documentación oficial y se anota el enlace. Si no se pudo abrir: `[VERIFICAR]`, en el código y en el reporte.
9. **Los README solo prometen lo que un test demuestra.** Los resultados con el modelo falso no se presentan como calidad de un modelo real.

## Forma de trabajo
- Las colas van **en orden y de a una**. Índice en `trabajo/TAREAS.md`.
- **Al empezar:**
  1. `git fetch origin` y une `origin/main`. Si te indicaron la rama de la cola anterior, únela también.
  2. Lee `trabajo/ESTADO.md`. Si dice `en_progreso` por otra cola y empezó hace menos de 3 horas, avisa y termina. Si es más viejo, o es tu misma cola, retómala desde lo que ya esté en git.
  3. Escribe `en_progreso`, la cola y la hora; commit y push.
- **Revisión de la cola anterior**, antes de lo nuevo:
  - Lee su `git diff` y su reporte, corre `npm run check` y sus demos.
  - Los tests en verde no alcanzan: escribe al menos 5 casos que esa cola **no** haya probado (bordes, repetidos, desorden, idioma, otro tenant) y ejecútalos.
  - Escribe `trabajo/revisiones/cola-NN.md`: veredicto APROBADA o CORREGIR, y cada problema con gravedad, cómo se reproduce y cómo se arregló.
  - Si es CORREGIR, se arregla primero, con un test por arreglo.
- **Al terminar:**
  1. Revisa los criterios de aceptación de la cola uno por uno. Si falta uno, no está terminada.
  2. `npm run check` en verde.
  3. Escribe `trabajo/REPORTE.md` (se reemplaza en cada cola): qué se hizo, cómo se comprobó, qué falló, qué queda, y los avisos para las colas siguientes.
  4. Marca `trabajo/TAREAS.md`, pon `trabajo/ESTADO.md` en `libre`, commit.
  5. `git push origin HEAD:main`. Si lo rechaza por permisos, sube a tu rama y di su nombre. Nunca `--force`.
- Si algo no se puede hacer: ⛔ BLOQUEADO con el motivo, y sigue con lo demás.
- Commits pequeños: cada uno deja `npm run check` en verde.

## Código
- Node 22+, TypeScript estricto, ESM, Zod para todo dato que entra. Vitest y ESLint.
- Código, comentarios, commits y documentación pública **en inglés**. Lo de `trabajo/` y este archivo, en español.
- Nombres claros antes que comentarios. Los comentarios dicen por qué, no qué.
- Sin `any`, sin `@ts-ignore`, sin tests saltados, sin `TODO` sueltos.
- Reloj, ids y azar inyectados: ningún test depende de la hora ni de la red.
- Una dependencia nueva se justifica en el reporte: licencia, mantenimiento y por qué no se escribe a mano.
- Errores: solo `AppError` cruza entre paquetes. Al cliente final nunca le llega un error técnico.
- Logs con `tenantId`, `conversationId` y `runId`. Nunca con llaves, ni con teléfonos o correos completos.

## Tests
- **Contract tests:** cada puerto tiene una batería común que pasan el mock y todos los adaptadores.
- **Unitarios** para reglas. **Integración** sobre PGlite para todo lo que toca datos. **Evals** para el comportamiento del agente.
- Un bug se reproduce primero con un test que falla.

## Ahorro de tokens
- No releas el repo entero. Usa `git diff` y busca por nombre.
- Salidas cortas: `| tail -30`, y solo los errores.
- `npm ci` solo si cambió `package-lock.json` o falta `node_modules`.
- Reusa lo que hay. Si algo se parece a lo que necesitas, extiéndelo.

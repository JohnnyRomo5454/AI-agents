# Reporte: cola 01, base del monorepo

**Resultado:** terminada. Los 5 criterios de aceptación se cumplen.

## Qué se hizo
- **Monorepo** con npm workspaces: `contracts`, `core` y `models`. TypeScript estricto que corre directo en Node, sin build. `npm run new:package <nombre>` crea un paquete.
- **Regla de dependencias** en ESLint: capas, solo entradas públicas y dependencias declaradas. El lint también rechaza reloj, azar e ids sin inyectar, tests saltados y `TODO`.
- **`packages/core`:** logger, retry, timeout, alertas, texto, baja, configuración, reloj, ids, HMAC, ocultar contactos y costo. Lo copiado de AI-automation y sus cambios están en `docs/origin.md`.
- **`packages/models`:** `MockModel` (guion y reglas), `MockEmbeddings`, `guardStream` y los contract tests en `@ai-agents/models/testing`.
- **CI** en Node 22 y 24, README, `SECURITY.md`, `NOTICE.md` y `.env.example`.

## Cómo se comprobó
- 204 tests en verde, en Node 22.24 y 24.24.
- Clon limpio sin `.env`: `npm ci`, `npm run check` y `npm run demo` funcionan.
- Con un import prohibido puesto a propósito, `npm run lint` falla. También hay un test.
- Si una demo falla, `npm run demo` falla.
- Los contract tests se corren también contra proveedores malos a propósito, y los detectan.
- `new:package` se probó de verdad: el paquete creado pasó `check` y después se quitó.

| Caso obligatorio | Test |
|---|---|
| Secreto en objeto anidado, lista y error | `core/test/logger.test.ts` |
| Stream cortado a mitad | `models/test/contract.test.ts`, `stream.test.ts` |
| `AbortSignal` detiene el modelo | los mismos |
| Costo con tokens en caché | `core/test/cost.test.ts` |
| Firma válida, inválida, vacía y de otro largo | `core/test/signature.test.ts` |

## Qué falló y se arregló
Errores que venían del código copiado; **conviene revisarlos en AI-automation**:
- El logger dejaba ver un secreto dentro de un texto JSON (`{"client_secret":"..."}`) y el resto de un secreto que empieza igual que otro.
- `detectLanguage` leía «Buenos días» como inglés y «Call me tomorrow» como español.

## Avisos para las colas siguientes
- **LOS CONTRATOS NO CAMBIARON.**
- `ErrorCode` no tiene un código para «cancelado». Una cancelación sale como `timeout` con `retryable: false`. Para distinguirla, mirar `signal.aborted`, no el error. Cola 02: decidir si hace falta un código propio.
- Tests y demos pueden usar paquetes de su mismo nivel, declarados en `devDependencies`; el código de producto no. Es una precisión a la regla de `docs/architecture.md`.
- Cola 02: el «sí» del cliente no se copió, porque allá «yes please cancel» necesita otra lógica.
- Cola 05: `draftProblem`, `hasUnknownNumber` y `safeValue` de AI-automation quedaron para `packages/guards`.
- Cola 11: cada adaptador traduce sus eventos dentro de `guardStream` y pasa `modelProviderContract`. En el contrato, `inputTokens` incluye los tokens en caché; si un proveedor los da aparte, hay que sumarlos.
- `costUsd` falla con un uso imposible, y `priceOf` falla si el modelo no tiene precio. Es a propósito: sin precio no se puede limitar el gasto.
- Cada demo va en el script `demo` de su paquete, y `npm run demo` corre todas. Una demo que abre un servidor necesita otro nombre de script, o el CI se queda esperando.

## Dependencias nuevas
Todas son de desarrollo, menos Zod, que ya la pedían los contratos.

| Paquete | Licencia | Por qué no a mano |
|---|---|---|
| `zod` | MIT | Validación, exigida por los contratos |
| `typescript`, `@types/node` | Apache-2.0, MIT | Tipos. TypeScript queda en 6.0 porque `typescript-eslint` aún no acepta la 7 |
| `eslint`, `@eslint/js`, `typescript-eslint` | MIT | Reglas de calidad; la de dependencias sí es propia |
| `vitest` | MIT | Tests, exigido por `CLAUDE.md` |

Las siete son proyectos conocidos y con versiones publicadas al día. `npm install` no reportó vulnerabilidades.

## Qué queda
- Límites conocidos al ocultar datos en logs: un teléfono de 8 dígitos suelto en una frase («5555-0199») no se oculta, porque se confunde con un rango de precios; en un campo `phone` sí. Un número largo de 9 dígitos o más se oculta aunque no sea teléfono.
- `[UPWORK_LINK]` sigue pendiente en el README.
- `[VERIFICAR]`: ninguno.

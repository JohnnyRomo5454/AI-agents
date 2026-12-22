# Cola 01: Base del monorepo

**Modelo:** Opus 5.6 · **Esfuerzo:** Alto · **Siguiente:** `COLA-02`

## Objetivo
Dejar el repo listo para que las demás colas solo agreguen paquetes: estructura, calidad automática y utilidades comunes.

## Antes de empezar
1. Lee `CLAUDE.md` y sigue su apartado «Al empezar».
2. No hay cola anterior: empieza directo.
3. Para esta cola lee además: todos los contratos: vas a ser quien los estrene.

## Qué hay que construir
### 1. Monorepo
- npm workspaces con las carpetas de `docs/architecture.md`. Crea solo `packages/contracts` (ya tiene el código, falta su `package.json`), `packages/core` y `packages/models`. Los demás paquetes los crea su cola.
- `tsconfig` base estricto: `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `erasableSyntaxOnly`. Los contratos ya compilan así.
- Se ejecuta TypeScript directo, sin paso de build para desarrollo.
- Scripts de la raíz: `check` (typecheck, lint, tests), `test`, `lint`, `typecheck`, `demo`.
- `npm run new:package <nombre>`: crea un paquete con la plantilla correcta.

### 2. Regla de dependencias
- ESLint falla si un paquete importa a otro fuera de lo permitido en `docs/architecture.md`, o si importa archivos internos en vez de la entrada pública.
- Demuéstralo con un test que intente un import prohibido.

### 3. `packages/core`
- Trae de AI-automation (repo público, en `src/core/utils` y `src/core/messaging/guard.ts`) lo que sirva: logger con secretos ocultos, retry, timeout, alertas, limpieza de texto y detección de baja. Mira su código **y sus tests**.
- Adáptalo a `AppError` y a los contratos nuevos. Lista lo copiado y el commit de origen en `docs/origin.md`.
- Nuevo: configuración validada con Zod que falla al arrancar diciendo qué variable falta; reloj e ids inyectables; verificación HMAC en tiempo constante; ocultar teléfonos y correos en logs; cálculo de costo con `ModelPrice`.

### 4. `packages/models`: modelo falso
- `MockModel` implementa `ModelProvider` de dos formas:
  - **Guion:** el test dice exactamente qué responde en cada paso (texto, llamadas, errores, cortes a mitad).
  - **Reglas:** determinista por intención, en inglés y español, para demos. Debe construir la respuesta **a partir de los resultados de las herramientas**, no de textos fijos.
- `MockEmbeddings`: determinista, y textos parecidos dan vectores parecidos (n-gramas y sinónimos simples). Documenta su límite: no entiende significado.
- Contract tests de `ModelProvider` y `EmbeddingProvider`, exportados para que los usen los adaptadores reales.

### 5. CI y presentación
- GitHub Actions en Node 22 y 24: `npm ci`, `check` y demos. Permisos mínimos.
- README en inglés: qué es, los 3 agentes (🔜), cómo se conecta con AI-automation, arquitectura, cómo probarlo y sección "Hire me" con `[UPWORK_LINK]`.
- `SECURITY.md` breve y `.env.example` comentado. Sin licencia abierta: agrega una nota de derechos reservados, porque es un portafolio.

## Casos que deben tener test
Además de los normales:
- Un secreto dentro de un objeto anidado, de una lista o de un texto de error no aparece en el log.
- El stream del modelo se corta a mitad: termina en `AppError`, no se queda colgado.
- `AbortSignal` detiene el modelo.
- Costo con tokens en caché.
- Firma válida, inválida, vacía y de distinto largo.

## Fuera de alcance
Bucle del agente, base de datos y servidor.

## Criterios de aceptación
- `npm ci && npm run check && npm run demo` funciona en un clon limpio, sin `.env`.
- El import prohibido hace fallar el lint.
- Los contratos no cambiaron, o cada cambio está justificado en el reporte.
- Los casos de la lista anterior tienen test.
- `npm run check` en verde y las demos de colas anteriores siguen funcionando.

## Cierre
Sigue «Al terminar» de `CLAUDE.md`. Responde con 5 líneas en español: qué se hizo, veredicto de la revisión, qué quedó pendiente, en qué rama está y cuál sigue.

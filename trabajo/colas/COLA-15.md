# Cola 15: Auditoría final

**Modelo:** Opus 5.6 · **Esfuerzo:** Alto · **Siguiente:** ninguna: es la última

## Objetivo
Revisar todo como un cliente que va a pagar, un ingeniero que lo va a heredar y alguien que quiere romperlo.

## Antes de empezar
1. Lee `CLAUDE.md` y sigue su apartado «Al empezar».
2. Revisa la **cola 14** como dice `CLAUDE.md` y escribe `trabajo/revisiones/cola-14.md`. Si hay que corregir, corrige antes de seguir.
3. Para esta cola lee además: todos los reportes de `trabajo/revisiones/` y la lista de `[VERIFICAR]`.

## Qué hay que construir
### 1. Desde cero
- Clon limpio: instalar, `check`, todas las demos y todas las evaluaciones. Sigue los README al pie de la letra y arregla lo que no funcione.

### 2. Tres miradas
- **Cliente:** ¿se entiende?, ¿se ve bien?, ¿promete de más? Mira capturas de cada pantalla.
- **Ingeniero:** dependencias entre paquetes, código muerto o repetido, contratos sin usar y complejidad que no se paga.
- **Atacante:** aislamiento entre empresas, sesiones, archivos, webhooks, inyecciones y gasto. Escribe ataques nuevos, no repitas los existentes.

### 3. Cierre de pendientes
- Cada `[VERIFICAR]`: resuelto con enlace, o listado con lo que hace falta para resolverlo.
- Buscar llaves y datos reales en **todo el historial** de git. Si aparece algo: avisa EN MAYÚSCULAS y no reescribas el historial.

### 4. `trabajo/FINAL.md`
- Qué hay y cómo correr cada demo.
- Qué está probado de verdad, qué con respuestas grabadas y qué falta probar con cuentas.
- **Primer cliente:** pasos exactos, desde el "sí" hasta producción, para cada agente.
- Lo que le toca a Johnny: enlaces, videos y qué estudiar para defender el proyecto en una entrevista, con las 15 preguntas técnicas más probables y su respuesta.

## Casos que deben tener test
Además de los normales:
- Los ataques nuevos que encontraste, convertidos en tests.

## Fuera de alcance
Funciones nuevas.

## Criterios de aceptación
- Todo en verde desde un clon limpio y CI en verde.
- Ningún problema de gravedad alta abierto.
- `trabajo/TAREAS.md` completo.
- Los casos de la lista anterior tienen test.
- `npm run check` en verde y las demos de colas anteriores siguen funcionando.

## Cierre
Sigue «Al terminar» de `CLAUDE.md`. Responde con 5 líneas en español: qué se hizo, veredicto de la revisión, qué quedó pendiente, en qué rama está y cuál sigue.

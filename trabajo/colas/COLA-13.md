# Cola 13: Puesta en producción y pruebas de aguante

**Modelo:** Sonnet 5.6 · **Esfuerzo:** Alto · **Siguiente:** `COLA-14`

## Objetivo
Demostrar que aguanta y que se instala en un servidor de verdad siguiendo la guía.

## Antes de empezar
1. Lee `CLAUDE.md` y sigue su apartado «Al empezar».
2. Revisa la **cola 12** como dice `CLAUDE.md` y escribe `trabajo/revisiones/cola-12.md`. Si hay que corregir, corrige antes de seguir.
3. Para esta cola lee además: `docs/architecture.md`, `docs/data-model.md` y `docs/security.md`.

## Qué hay que construir
### 1. Instalación
- Dockerfile por etapas, sin root, con chequeo de salud. `compose.yaml` con Postgres, servidor, trabajador y panel.
- `docs/deploy.md`: servidor propio y un servicio administrado. Con migraciones, copias, restauración probada, secretos, HTTPS y vuelta atrás.
- CI construye las imágenes y corre un recorrido mínimo contra ellas.

### 2. Observación
- Métricas y trazas con OpenTelemetry, apagado por defecto. Panel de ejemplo y alertas útiles: trabajos muertos, cola atrasada, gasto anormal, proveedor caído y conversaciones sin atender.
- `docs/runbook.md`: qué hacer en cada alerta.

### 3. Aguante
- Prueba de carga con el modelo falso y tiempos realistas: 50 empresas y 500 conversaciones a la vez. Publica los números **con la máquina usada**; encuentra el primer cuello de botella y arréglalo.
- Una empresa muy activa no deja sin servicio a las demás: reparto justo de trabajos.

### 4. Fallos provocados
- Matar el trabajador, cortar la base de datos, modelo lento o caído, disco lleno y despliegue en medio de conversaciones. Ningún mensaje perdido, ninguna acción doble.

### 5. Recorrido completo
- `npm run demo:all`: una historia de punta a punta de Bright Home. Una clienta pregunta en la web, llama para reservar, la factura del proveedor llega, una persona aprueba, y todo se ve en el panel.

### 6. Dependencias
- Auditoría, licencias compatibles y actualización automática agrupada.

## Casos que deben tener test
Además de los normales:
- Restaurar una copia en una base vacía y seguir trabajando.
- Migrar con tráfico.
- Arrancar con una variable faltante o mal escrita.

## Fuera de alcance
Kubernetes, varias regiones y certificaciones.

## Criterios de aceptación
- Instalación desde cero siguiendo solo la guía, en un entorno limpio. Si no hay Docker disponible en la sesión, que lo haga el CI y se diga.
- Los fallos provocados son tests repetibles.
- Los casos de la lista anterior tienen test.
- `npm run check` en verde y las demos de colas anteriores siguen funcionando.

## Cierre
Sigue «Al terminar» de `CLAUDE.md`. Responde con 5 líneas en español: qué se hizo, veredicto de la revisión, qué quedó pendiente, en qué rama está y cuál sigue.

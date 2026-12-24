# Reporte: cola 13, puesta en producción y pruebas de aguante

**Resultado:** terminada. **Nada se ha instalado en un servidor de internet:** no hay cuentas ni dominio. La instalación se probó desde cero con Docker en la sesión (`deploy/smoke.sh`) y el CI la repite. HTTPS con certificado real no se probó: necesita un dominio.

**Contratos:** no cambió ninguno.

## Revisión de la cola 12
Veredicto **CORREGIR**. Cuatro problemas, arreglados con test antes de seguir; el más grave: dos facturas con números largos parecidos se trataban como una y la segunda no se registraba. Detalle en `trabajo/revisiones/cola-12.md`.

## Qué se hizo
- **Instalación:** `Dockerfile` por etapas, sin root y con chequeo de salud; `compose.yaml` con Postgres, migraciones, servidor, trabajador y Caddy (HTTPS). Copias y restauración (`deploy/backup.sh`, `restore.sh`), `docs/deploy.md`, y en CI un job que construye la imagen, instala, usa, copia, borra todo, restaura y vuelve a usar.
- **El panel no tiene contenedor propio:** lo sirve el servidor, porque necesita la misma dirección que la API (decisión 69). Es la única diferencia con lo que pedía la cola.
- **Crear un negocio en una instalación real:** `admin.ts create-business`, con la contraseña mostrada una sola vez.
- **Observación:** métricas y trazas con OpenTelemetry, apagadas si no hay `OTEL_EXPORTER_OTLP_ENDPOINT`. `compose.monitoring.yaml` levanta recolector, Prometheus con 8 alertas (probadas con `promtool`) y Grafana con un panel. `docs/runbook.md` dice qué hacer en cada una, con `dead-jobs` y `retry-job`. No incluye Alertmanager: las alertas se ven, no llegan por correo.
- **Aguante:** prueba de carga (`npm run load`) con 50 empresas y 500 conversaciones a la vez; números y máquina en `docs/load.md`. Con 5 mensajes a la vez por trabajador la respuesta tardaba 105 s (p95); con 50, 16 s. Segundo arreglo: una respuesta ya escrita esperaba detrás de las que faltaban, y ahora la envía un trabajador aparte. **El límite siguiente es el procesador**; la mitad de las transacciones son los navegadores preguntando por novedades, y esa sería la próxima mejora.
- **Fallos provocados:** ver la tabla.
- **`npm run demo:all`:** Laura pregunta en la web, llama y reserva, llega una factura que no suma, la dueña la aprueba, y el panel lo muestra. Deja el panel abierto; con `-- --exit` termina.
- **Dependencias:** `npm audit` sin vulnerabilidades, un test de licencias sobre `package-lock.json`, y Dependabot agrupado.
- Decisiones 67 a 71.

## Arreglos en lo que ya había
- `cleanUp` **nunca se llamaba** en producción: los datos no se borraban a su plazo. Ahora el trabajador lo corre cada 6 horas (migración `0010`).
- Una variable mal escrita se ignoraba en silencio; ahora el programa no arranca y dice cuál.
- Una migración podía dejar parada toda la base esperando un bloqueo; ahora espera 3 s y reintenta.
- Con el disco lleno, el destino de archivos dejaba archivos a medias.

## Criterios de aceptación
| Criterio | Cómo se comprobó |
|---|---|
| Instalación desde cero siguiendo la guía | `deploy/smoke.sh` con Docker en la sesión; job `containers` del CI |
| Fallos provocados como tests repetibles | Tabla de abajo |
| Casos de la lista con test | `restore.postgres.test.ts`, `migrate-traffic.postgres.test.ts`, `production.test.ts` |
| `npm run check` y demos anteriores | 2384 tests (2398 sobre Postgres 16 real), 46 de navegador, `npm run demo` y `demo:connected` bien |

| Fallo | Qué se comprueba | Test |
|---|---|---|
| Matar el trabajador mientras piensa | Otro contesta, una vez | `apps/server/test/failures.postgres.test.ts` |
| Matarlo justo después de reservar | No se reserva dos veces; pasa a una persona | igual |
| Cortar la base a mitad de conversaciones | Los procesos siguen; cada mensaje, una respuesta | igual |
| Versión nueva a mitad de conversaciones | Los viejos terminan lo suyo y salen con 0 | igual |
| Disco lleno (error 53100 de Postgres) | El mensaje se rechaza entero; la reserva queda hecha una vez | `apps/server/test/failures.test.ts` |
| Modelo caído o que no termina | Una respuesta honesta, y vuelve solo | igual |

## Qué falló
- La primera imagen no construía en la sesión: los contenedores no confían en el certificado del proxy. El `Dockerfile` acepta el certificado como secreto opcional; fuera de la sesión no hace falta.
- Tres ideas para aguantar más se midieron y se quitaron (juntar trozos de texto, espaciar las consultas en silencio, recuperar trabajos menos seguido): no mejoraban o rompían un test.

- El primer CI de `main` falló: el runner tiene un `pg_restore` más nuevo que el servidor y la restauración se detenía. `restore.sh` ahora lo soporta; reproducido y probado aquí con las herramientas de Postgres 18.

## Dependencias nuevas
Todas Apache-2.0, del proyecto OpenTelemetry (CNCF), mantenidas. Escribir OTLP a mano sería rehacer un protocolo, y solo se cargan si hay recolector.

`@opentelemetry/api`, `sdk-trace`, `sdk-metrics`, `resources`, `exporter-metrics-otlp-http`, `exporter-trace-otlp-http`, `context-async-hooks`. `pg` (MIT, ya usada) se declaró también en la app del servidor para la prueba de carga.

## Qué queda
- La primera corrida de Dependabot para npm falló en una actualización (`typescript` pide un `typescript-eslint` con menos de 3 días de publicado). No es del código; reintenta la semana siguiente. El formato del archivo lo aceptó GitHub.
- Probar en un servidor real con dominio, y con el proveedor de modelo real: sus límites de pedidos por minuto cambiarían los números de carga.
- Una sola consulta de novedades por negocio, si hacen falta más conversaciones a la vez.

## Avisos para las colas siguientes
- **Cola 14:** `npm run demo:all` es el mejor recorrido para el video. Los números de `docs/load.md` son con modelo falso: no presentarlos como velocidad de un modelo real.
- **Cola 15:** la CI tiene un job nuevo, `containers`.

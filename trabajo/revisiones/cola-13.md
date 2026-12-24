# Revisión de la cola 13: puesta en producción

**Veredicto: CORREGIR.** Cinco problemas, ya arreglados, cada uno con un test que antes fallaba. La cola la hice yo mismo: se revisó buscando casos que no había probado.

Antes de la revisión, `npm run check`, las demos y la CI de `main` estaban en verde.

| # | Gravedad | Problema | Cómo se reproduce | Arreglo | Test |
|---|---|---|---|---|---|
| 1 | Alta | `create-business` con el identificador de **otro negocio** creaba un dueño nuevo dentro de él, con acceso a sus conversaciones | Crear `juniper-dental` y repetir con otro correo | Si el negocio ya tiene personas y el correo no es de ninguna, se rechaza sin cambiar nada | `apps/server/test/review-13.test.ts` |
| 2 | Alta | El programa **se negaba a arrancar** en un servidor con `DATABASE_PORT` o `DATABASE_SSL`: las tomaba por nombres mal escritos | Definir `DATABASE_PORT` | Dos letras de diferencia solo cuentan en nombres de 14 letras o más | igual |
| 3 | Media | `dead-jobs` con el negocio mal escrito contestaba «no hay trabajos fallidos» | `TENANT_ID=juniper-dentl` | Dice que ese negocio no existe, y que falta `TENANT_ID` si no está | `admin.postgres.test.ts` |
| 4 | Baja | Una copia que fallaba dejaba un archivo `.part` a medias | `backup.sh` contra una base que no existe | Se borra al fallar | `restore.postgres.test.ts` |
| 5 | Baja | El test de `demo:all` dependía de la fecha real, que `CLAUDE.md` prohíbe | — | La historia recibe el día y el test lo fija | `apps/panel/test/story.test.ts` |

## Probado y correcto
- Repetir `create-business` con el mismo dueño no cambia nada ni muestra otra contraseña.
- Restaurar sobre una base que ya tiene el negocio falla y no cambia nada.
- La historia de `demo:all` se jugó en ocho fechas (Navidad, año nuevo, feriados, fines de semana, cambio de hora) y en todas reserva.
- Nombres mal escritos de verdad (`DATABSE_URL`, `ANTHROPIC_APIKEYS`…) se siguen rechazando.

## Anotado, sin cambiar
- Un trabajo que nunca podrá salir bien sigue contado en la alerta `DeadJobs` hasta que la limpieza lo borra a los 30 días: no hay orden para descartarlo.

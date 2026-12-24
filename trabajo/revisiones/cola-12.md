# Revisión de la cola 12: conexiones

**Veredicto: CORREGIR.** Cuatro problemas, ya arreglados, cada uno con un test que antes fallaba (`packages/connectors/test/review-12.test.ts`). La cola la hice yo mismo: se revisó buscando casos que no había probado.

Al cerrarla, `npm run check`, las pruebas de navegador, `npm run demo` y la CI de `main` estaban en verde.

| # | Gravedad | Problema | Cómo se reproduce | Arreglo |
|---|---|---|---|---|
| 1 | Alta | Dos facturas del mismo proveedor con números de más de 21 caracteres que solo cambian al final se trataban como una: la segunda **no se registraba** y quedaba como enviada | `ACME-2026-WEST-000000017` y `…018` | El número se acorta con una huella del completo, y el completo va en la nota |
| 2 | Media | Un número ya registrado con **otro importe** contaba como registrado | La misma factura con 100 y luego 250 | Vuelve a revisión |
| 3 | Media | Desconectar una cuenta mientras se renovaba su token la **volvía a conectar** | Desconectar con la renovación en camino | Conectar, desconectar y renovar van por turnos |
| 4 | Media | Reconectar durante una renovación podía dejar guardados los tokens viejos, o marcar vencida la conexión nueva | Autorizar de nuevo con la renovación en camino | El mismo turno, y solo se marca vencida la que se rechazó |

La imitación del proveedor de acceso trataba un token de un permiso anterior como robo del nuevo. Se corrigió.

## Probado y correcto
- Direcciones internas escritas de otras formas (mayúsculas, `%6C…`, cifras rodeadas, puntos de ancho completo, IPv6 con IPv4 dentro) se rechazan.
- Reservar de nuevo tras cancelar en la misma llamada deja una visita confirmada: la recepcionista ya lo cubre.
- Dos reservas de Google con la misma hora de creación se desempatan: queda una.

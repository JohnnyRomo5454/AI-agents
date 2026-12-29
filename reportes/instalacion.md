# Instalación del asistente telefónico desde cero

**Resultado parcial.** Pude crear la ficha del negocio y probar su configuración local. No pude completar una instalación operativa siguiendo solo [la guía en español](../docs/phone-setup.es.md). En un servidor vacío, el primer comando de Docker necesita tres variables que la guía no enumera. Después, el paso 5 pide que el servidor responda antes de indicar cómo encenderlo.

El fallo de descarga de imágenes de Docker pertenece al entorno de prueba. Las llamadas y las entregas reales quedan sin comprobar. **Ningún resultado de este informe certifica que una línea conteste.**

## Condiciones de la prueba

- Copia limpia de `JohnnyRomo5454/AI-agents` en `6bca755`, rama de trabajo `codex/instalacion`. Usé únicamente la guía española como procedimiento, las plantillas que genera y las respuestas de los comandos. No completé pasos consultando otras guías.
- Linux x86-64, Node 22.24.0, npm 11.19.1, Docker 29.9.2 y Compose 2.40.3. Comparé también Node 22.12.0. Los números de línea corresponden a la versión indicada.
- **Taller Olivo** (`olivo`), reparación de bicicletas en Vancouver y Burnaby. Diagnóstico gratis, precio de reparación solo tras revisión. Español e inglés, zona `America/Vancouver`, sin grabación. Recados, sin agenda ni guardias en la prueba básica. Lunes a viernes de 08:00 a 17:00.
- Línea original ficticia `+16045550121`, asistente `+16045550142`, persona `+16045550122` y destino al alcanzar 300 minutos `+16045550123`. Para SMS usé `+16045550124` y para WhatsApp `+16045550125`. Todos son números de ficción. Usé el dominio reservado `olivo.example.test`, identificadores inventados y campos de credenciales vacíos o marcadores sin acceso.
- **Alcance de la alternativa local.** Tras detenerse Docker, ejecuté `npm run phone -- new olivo --es` y `npm run phone -- check olivo --es`. Compose y npm mostraron la misma entrada, `node apps/server/src/phone/cli/main.ts`. Esto prueba el programa en el equipo. No prueba la imagen, el montaje ni sus permisos. Para reproducir los casos de configuración, editar la ficha generada y repetir el segundo comando. En local pasé `PUBLIC_URL` explícitamente cuando correspondía.

## Recorrido de la guía

| Paso | Qué hice y qué ocurrió |
| --- | --- |
| Prueba gratuita | `npm ci` instaló 233 paquetes tras restablecer el acceso al registro npm del entorno. `npm run phone -- talk --es` llegó a la solicitud de llave. También probé `talk olivo --es` después de crear la ficha. En ambos casos cerré la entrada ahí. |
| 1. Entrevista | Respondí las siete preguntas con los datos de Taller Olivo. La plantilla reveló otras decisiones necesarias. |
| 2. Carpeta | El usuario local ya era UID 1000. Se creó `businesses` aunque no había `sudo`. Compose se detuvo por configuración y después por la descarga. Con npm generé una ficha mínima y otra con `new olivo-total --like limpieza-arce --es`. Repetir `new` sobre Olivo conservó su archivo intacto. |
| 3. Retell | Escribí número y voz ficticios. `voices olivo --es` sin llave indicó qué faltaba. No se creó un espacio de trabajo ni se seleccionó una voz real. |
| 4. Telegram | Probé las ubicaciones de los archivos y el formato de `chatId`. `chats olivo --es` sin token se detuvo con un aviso. Omití `notice` por indicación expresa. |
| 5. Comprobar y encender | Probé `check` con y sin URL, primero con campos vacíos y después con marcadores ficticios. `create` sin credenciales rechazó la ficha de prueba. `docker compose --dry-run up -d --wait` no pudo consultar la imagen de Caddy. No hubo servicios activos. |
| 6 y 7. Llamar y desviar | Revisé la secuencia y probé la detección de números repetidos en la configuración. No marqué números ni códigos de operador. El reinicio se ensayó solo con `--dry-run`, sin contenedores activos. |
| Opcionales y diagnóstico | Probé por separado los campos de Calendar, Sheets, SMS, correo, WhatsApp y límite mensual. `usage olivo --es` en local pidió `DATABASE_URL`. `docker compose logs server` no mostró registros porque el servicio no arrancó. |

## Hallazgos reproducibles

**Alta** bloquea un paso esencial o puede desviar llamadas al destino equivocado. **Media** obliga a adivinar datos o configurar algo innecesario. **Baja** añade fricción con una salida sencilla.

### 1. Alta · El primer comando de Compose requiere configuración previa

**Problema.** Las líneas 13, 51–60 y 98–107 remiten a otra guía de despliegue, pero dejan fuera los requisitos mínimos para crear la carpeta. Incluso la orden `new` necesita que Compose pueda resolver la configuración de la base y el secreto del servidor.

**Cómo repetirlo y evidencia.** Sin `.env` raíz, ejecutar `docker compose run --rm phone new olivo --es`. Falló antes de crear la ficha. Con solo `PUBLIC_URL` y `ANSWER_PHONES=yes` tampoco arrancó `check`. `docker compose config --variables` señaló como obligatorias `DATABASE_PASSWORD`, `POSTGRES_PASSWORD` y `SERVER_SECRET`. Añadiendo valores ficticios para las tres, `docker compose config -q` terminó correctamente. El secreto exige al menos 32 caracteres según el diagnóstico.

**Arreglo propuesto.** Antes del paso 2, separar la creación local de la instalación en servidor. Dar el comando npm para preparar la ficha sin base de datos. Para Docker, listar los prerrequisitos, cómo generar los secretos y cómo validar el archivo con `docker compose config -q`. Distinguir el `.env` raíz, `businesses/.env` compartido y `businesses/olivo/.env` privado.

### 2. Alta · La comprobación depende de un servidor que aún no se ha iniciado

**Problema.** Las líneas 96–116 ordenan resolver todos los avisos de `check` antes de `up`. Además, escribir la URL pública no basta para preparar HTTPS.

**Cómo repetirlo y evidencia.** Con el servidor apagado, ejecutar `PUBLIC_URL=https://olivo.example.test npm run phone -- check olivo --es`. Apareció `[falta] Servidor: https://olivo.example.test no contesta`. Sin la variable apareció `[ojo] Servidor: Falta PUBLIC_URL`. Son diagnósticos distintos de los errores de las llaves. Con las variables del paso 5 y las tres del hallazgo 1, `docker compose config` seguía mostrando Caddy con origen `http://:80` y puertos publicados 8080 y 8443. El dominio usado en la prueba no resuelve por diseño.

**Arreglo propuesto.** Separar una revisión local de archivos de la comprobación en línea. Indicar cómo preparar DNS, TLS y los puertos o el proxy existente. Para un servidor nuevo, arrancar la infraestructura, confirmar que responde por HTTPS, repetir `check` y solo entonces ejecutar `create`. Para uno ya activo, indicar cuándo recrear los servicios tras cambiar el entorno. No presentar la línea como operativa hasta la llamada de aceptación.

### 3. Alta · El ejemplo del límite devuelve la llamada al asistente

**Problema.** Las líneas 71 y 193 usan el mismo `+16045550142` para `line.number` y `limit.whenReached.callsGoTo`.

**Cómo repetirlo y evidencia.** Copiar los dos ejemplos en la misma ficha y ejecutar `check`. El validador responde `it is the number that the assistant answers, so the call would come back`. También rechaza ese número en `team.phone`. Con el destino terminado en 0123 desapareció el error de bucle. Los números ficticios siguieron bloqueados para producción.

**Arreglo propuesto.** Mostrar juntos los cuatro números del caso de prueba y explicar que el destino del límite debe ser atendido por alguien y no volver a desviar al asistente. Preguntarlo en el paso 1.

### 4. Media · Algunas instalaciones de Node 22 no ejecutan la guía

**Cómo repetirlo y evidencia.** En las líneas 24–31, con las mismas dependencias instaladas, `npm run phone -- talk --es` falló con Node 22.12.0 y `ERR_UNKNOWN_FILE_EXTENSION` para `main.ts`. Con 22.24.0 llegó a la petición de llave. La versión mínima declarada por el proyecto es 22.18.

**Arreglo propuesto.** Pedir Node 22.18 o posterior compatible y añadir `node -v` antes de `npm ci`. Distinguir la preparación local de la prueba con micrófono. Para crear y revisar archivos no hace falta instalar un túnel ni abrir una cuenta.

### 5. Media · Faltan decisiones en la entrevista y una ruta de prueba local

**Problema.** Las preguntas de las líneas 37–49 no recogen idiomas, zona horaria ni grabación. Las plantillas ya traen decisiones diferentes. La mínima tiene `isRecorded: false` y la completa `isRecorded: true`.

**Cómo repetirlo y evidencia.** Omitir `languages`, `timeZone` e `isRecorded` y ejecutar `check`. Los tres aparecen como obligatorios. Al quitar `team` o dejar solo su idioma también faltan el equipo o sus campos `phone` y `hours`. Al reponerlos con números 555 nuevos, el validador siguió indicando `Todavía tiene datos del ejemplo`. `create` los rechazó. Esto es una protección esperable.

**Arreglo propuesto.** Ampliar la entrevista, pedir una decisión explícita sobre grabación y explicar cómo proceder si nadie recibe transferencias. Incluir una prueba local con el resultado esperado para números reservados. Separar «estructura válida» de «listo para activar», sin eliminar la protección de producción.

### 6. Media · Telegram no es el único canal y su identificador exige texto

**Cómo repetirlo y evidencia.** Las líneas 15 y 80–89 presentan el bot como necesario. Con solo `notices.email` y sin tokens, `check` pidió Retell y Resend, sin pedir Telegram. Al eliminar `notices` por completo lo marcó como obligatorio. En la ruta Telegram, poner el número de chat sin comillas produjo `expected string, received number`. Con comillas se aceptó el tipo.

**Arreglo propuesto.** Pedir primero el canal de aviso. Mostrar `"chatId": "-1000000193012"` como ejemplo ficticio y cómo sustituir el bloque por correo si se prefiere. Aclarar cuándo conviene un bot compartido o una credencial privada por negocio.

### 7. Media · Calendar y Sheets se presentan como una sola configuración

**Cómo repetirlo y evidencia.** Las líneas 158–163 piden activar ambas API y compartir ambos recursos. Añadiendo solo `sheet.id` y `sheet.tab`, el validador pidió `google.json` para la hoja, sin exigir agenda. Añadiendo solo `visits.calendar.google` a la ficha básica, falló con `visits.services: it is missing`. Al añadir un servicio con nombre, minutos y descripción en ambos idiomas, pasó esa validación sin requerir una hoja.

**Arreglo propuesto.** Separar ambas rutas. Mostrar un ejemplo de `visits.services`, pedir duración y disponibilidad, y limitar los recursos compartidos a los contratados. La necesidad efectiva de permisos en Google queda por verificar con el proveedor.

### 8. Media · El número SMS por sí solo no habilita una función

**Cómo repetirlo y evidencia.** Seguir las líneas 165–171 añadiendo solo `texts.by.sms`. Aparece `write at least one: missedCall, reminder or review`. Con `missedCall: true` pasa esa comprobación. Con solo recordatorio y sin `visits`, el validador indica que hace falta agenda. La plantilla completa activa los tres envíos.

**Arreglo propuesto.** Mostrar las opciones por separado y nombrar `TWILIO_ACCOUNT_SID` y `TWILIO_AUTH_TOKEN` en la guía mínima. Explicar la dependencia de agenda para recordatorios y reseñas. Pedir confirmación antes de habilitar mensajes por llamada perdida.

### 9. Media · Correo y WhatsApp carecen de ejemplos de configuración mínima

**Cómo repetirlo y evidencia.** Las líneas 173–188 dan las llaves y textos de plantillas. La ficha mínima solo trae Telegram. Para WhatsApp, el validador rechazó `to` como texto y `template` como nombre suelto. Con los fragmentos siguientes, probados por separado como valor de `notices`, desaparecieron los errores de estructura y se pidieron las credenciales del canal.

```json
{"email":{"from":"Taller Olivo <equipo@olivo.test>","to":["dueno@olivo.test"]}}
```

```json
{"whatsapp":{"to":["+16045550125"],"template":{"name":"aviso_de_llamada","language":"es"}}}
```

**Arreglo propuesto.** Incluir estos ejemplos, indicar dónde van las llaves y distinguir avisos al equipo de mensajes al cliente. La aceptación del formato no demuestra aprobación de Meta ni entrega.

### 10. Media · Quitar el desvío no equivale a apagar toda la instalación

**Problema y evidencia.** Las líneas 137–152 y 209 describen cómo quitar el desvío de la línea original. La misma guía configura un número independiente en Retell, trabajos posteriores a la llamada y recarga automática. No da pasos para comprobar qué sigue activo. Es una omisión documental. No se observó tráfico ni facturación posterior.

**Cómo repetirlo.** Leer el cierre del paso 7 y la última instrucción como procedimiento de baja de un cliente. Solo queda cubierto el desvío del operador.

**Arreglo propuesto.** Separar «dejar de desviar llamadas» de «dar de baja al cliente». Incluir una verificación por negocio de número, agente, trabajos pendientes, accesos y facturación. Confirmar con el titular antes de liberar un número o modificar una suscripción.

### 11. Media · El valor `no` también configura la carpeta de negocios

**Problema.** Las líneas 98–103 solo dan el valor de activación. Es fácil interpretar `ANSWER_PHONES` como un interruptor de sí o no.

**Cómo repetirlo y evidencia.** Con las tres variables del hallazgo 1, comparar `ANSWER_PHONES=yes docker compose config`, `ANSWER_PHONES=no docker compose config` y `ANSWER_PHONES= docker compose config`. En las dos primeras configuraciones, tanto `server` como `worker` reciben `BUSINESSES_DIR=/app/businesses`. Solo en la tercera se queda vacío. Esto comprueba la configuración de Compose y no el comportamiento de una llamada. No publicar la salida completa de Compose porque puede incluir secretos.

**Arreglo propuesto.** Documentar que importa si el valor está vacío. Explicar el alcance global de la variable y cómo aplicar el cambio sin afectar a otros clientes. No sugerir que cambiarla a `no` detiene una línea.

### 12. Baja · Instrucciones abreviadas, idioma y permisos

| Problema | Cómo repetirlo y evidencia | Arreglo propuesto |
| --- | --- | --- |
| `sudo` se presupone en la línea 56 | En este equipo `sudo` no existe. La carpeta ya era de UID 1000 y la generación local funcionó. No se comprobó la escritura desde el contenedor. | Verificar propietario y permisos antes de pedir privilegios. Explicar qué usuario debe poder escribir. |
| No queda claro dónde poner `--like` | Crear Olivo y después repetir `new olivo --like limpieza-arce --es`. La herramienta protege la ficha y responde «Ya existe». | Antes de crear la carpeta, mostrar la alternativa completa `docker compose run --rm phone new olivo --like limpieza-arce --es`. |
| Salidas parciales en inglés | `new olivo --es` sugiere `npm run phone -- check olivo` sin `--es`. Esa orden responde en inglés. Incluso con `--es` algunos errores de campos siguen en inglés. | Mantener `--es` en los ejemplos y traducir los errores de validación. |
| Diagnóstico abreviado en la línea 206 | `npm run phone -- usage olivo --es` en el equipo indica que falta `DATABASE_URL`. | Dar el comando completo en el servidor, `docker compose run --rm phone usage olivo --es`, y explicar que necesita la base operativa. |

## Qué no se pudo probar

- **Entorno.** Docker no pudo descargar anónimamente `node:22-bookworm-slim` desde Docker Hub. El ensayo de arranque también recibió `connection refused` al consultar `caddy:2-alpine`. No se validaron construcción, permisos del volumen, migraciones, arranque, reinicio, registros con actividad, DNS, certificados, acceso desde Retell ni persistencia. No se probó en Windows o macOS.
- **Restricciones del encargo.** Sin llaves reales, compras, túneles públicos, llamadas ni mensajes. No se comprobaron micrófono, voces, saldo, precios, permisos de cuentas, creación o actualización del agente, alertas, calendarios, hojas, SMS, correo, WhatsApp, consentimiento efectivo ni entregas. No se investigó `notice`.
- **Aceptación telefónica pendiente.** No se verificaron las siete llamadas del paso 6, la transferencia en horario y fuera de él, la precisión de los recados, el plazo de un minuto, el bilingüismo hablado, las interrupciones, las citas, el silencio, los códigos de operador, el buzón, el desvío y su reversión, el aviso al 80 % ni el corte mensual. Conviene validar primero en una línea de prueba autorizada.

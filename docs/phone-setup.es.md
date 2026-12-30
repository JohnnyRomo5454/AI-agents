# Poner el asistente en el teléfono de un negocio

[English](phone-setup.md) · **Español**

De cero a un teléfono que contesta. La primera vez calcula una tarde; después, menos de una hora por negocio. Qué hace cada cosa está en [el teléfono de un negocio](phone.md).

**Todavía no se ha probado con una llamada real.** Haz [la prueba gratis](#primero-gratis-desde-tu-computadora) antes de venderlo, y una llamada a un número tuyo antes de tocar el teléfono de un cliente.

## Lo que necesitas

| | Para qué | Cuánto cuesta |
|---|---|---|
| Un servidor con un dominio | Contestar lo que pide el asistente durante la llamada | El que uses. [Cómo instalarlo](deploy.md) |
| Una cuenta en [Retell](https://www.retellai.com) | La voz, el oído y el número | Unos US$0.12 por minuto y US$2 al mes por número |
| Un sitio para los avisos | Que el equipo sepa quién llamó. Uno basta: Telegram, [correo](#correo) o [WhatsApp](#whatsapp) | Telegram, nada |
| Google, Twilio, Resend o WhatsApp | Solo si el negocio quiere agenda, mensajes, correo o avisos por WhatsApp | Depende de cada uno |

Los precios de Retell son los de [su página](https://www.retellai.com/pricing) el 26 de diciembre de 2026. Míralos antes de dar un precio a un cliente: el consumo se cobra aparte.

## Primero, gratis, desde tu computadora

Hablas con el asistente por el micrófono, sin servidor, sin número y sin pagar: Retell da [US$10 de saldo](https://www.retellai.com/pricing) a una cuenta nueva.

1. Instala [Node 22.18 o más nuevo](https://nodejs.org) (`node -v` dice cuál tienes; uno anterior falla con `ERR_UNKNOWN_FILE_EXTENSION`) y [cloudflared](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/), que le da a tu computadora una dirección https sin crear una cuenta. En Windows, `winget install --id Cloudflare.cloudflared`; en Mac, `brew install cloudflared`.
2. En la carpeta del proyecto:

   ```bash
   npm ci
   npm run phone -- talk --es
   ```
3. Te pide la llave de Retell, crea el asistente de una empresa de limpieza inventada y te dice dónde tocar para hablar.

Al colgar, la pantalla muestra lo que se dijo y lo que habría llegado, también días después. No se reserva ni se envía nada. Con tu propio negocio: `npm run phone -- talk mi-negocio --es`.

Para solo crear y revisar los archivos no hace falta la llave ni cloudflared: basta con `npm ci` y los pasos 1 y 2.

Así [no se puede probar](https://docs.retellai.com/test/manual-testing) que pase la llamada a una persona, ni cómo suena una línea de teléfono.

## 1. Pregúntale al negocio

Con esto se llena su archivo. Si no sabe algo, el asistente dirá que no lo sabe y tomará un recado.

- ¿Qué haces, y en qué ciudades?
- ¿Qué te preguntan todos los días, y qué respondes?
- ¿Qué precios se pueden decir por teléfono, y cuáles no?
- ¿Quién contesta cuando alguien pide una persona, a qué teléfono y en qué horario?
- ¿Hay algo que atiendas a cualquier hora?
- ¿Quieres que agende, o solo que tome recados?
- ¿Cuántos minutos al mes quieres pagar como máximo, y a qué teléfono van las llamadas cuando se acaben?
- ¿En qué idiomas atiendes, y cuál va primero? (`languages`)
- ¿En qué ciudad estás, para la hora? (`timeZone`, como `America/Vancouver`)
- ¿Quieres grabar las llamadas? Si es que sí, el asistente lo dice al contestar. Los ejemplos ya traen una respuesta: decide la tuya. (`isRecorded`)
- ¿Por dónde quieres los avisos: Telegram, correo o WhatsApp?

**Cada teléfono tiene su sitio, y no se mezclan.** Si uno devuelve la llamada al asistente, da vueltas sin fin, y `check` no deja seguir:

| Qué teléfono | Dónde va | En los ejemplos de esta guía |
|---|---|---|
| El que contesta el asistente, comprado en Retell | `line.number` | `+16045550142` |
| La persona que atiende | `team.phone` | `+16045550122` |
| A dónde van las llamadas al llegar al límite | `limit.whenReached.callsGoTo` | `+16045550123` |
| El de siempre del negocio, que se desvía | En ningún archivo | |

Los dos del medio los tiene que contestar alguien, y **ninguno puede ser el que desviarás** en el paso 7. Si no hay nadie que atienda, deja `team.hours` vacío (`{}`): el asistente toma recados a cualquier hora.

## 2. Crea su carpeta

**Antes, el servidor tiene que estar encendido.** Sigue [cómo instalarlo](deploy.md#on-a-server-of-your-own) y vuelve cuando estas dos cosas salgan bien:

```bash
docker compose config -q && echo OK
curl https://tu-dominio/health
```

La primera falla si al `.env` del servidor le falta algo. Lo mínimo, antes de cualquier comando de Docker:

| En el `.env` del servidor | Qué es |
|---|---|
| `POSTGRES_PASSWORD`, `DATABASE_PASSWORD`, `SERVER_SECRET` | Tres claves distintas. Cada una sale de `openssl rand -hex 32`. `SERVER_SECRET` no se cambia nunca |
| `SITE_ADDRESS` | Tu dominio, sin `https://`. Tiene que apuntar ya a este servidor: con él se pide el certificado |
| `HTTP_PORT=80`, `HTTPS_PORT=443` | Sin ellos el servidor abre el 8080 y el 8443, y no hay https |
| `PUBLIC_URL` | `https://` y tu dominio |

Todavía **no** pongas `ANSWER_PHONES`: con un negocio a medias el servidor no arranca.

Hay tres archivos `.env`, y no son el mismo:

| Archivo | Para qué |
|---|---|
| `.env` | El servidor |
| `businesses/.env` | Lo que comparten todos los negocios, como el bot de Telegram |
| `businesses/mi-negocio/.env` | Las llaves de ese negocio. Cuentan antes que las compartidas |

Ahora la carpeta, dentro de la del proyecto. Escoge **una** de las dos últimas líneas:

```bash
mkdir -p businesses && ls -ldn businesses
docker compose run --rm phone new mi-negocio --es
docker compose run --rm phone new mi-negocio --like limpieza-arce --es
```

La primera es lo mínimo; la segunda empieza con todo encendido. Si la carpeta ya existe no la cambia. El programa escribe como el usuario 1000: si `ls` muestra otro número, `chown 1000 businesses` (con `sudo` si no eres `root`).

Luego abre `businesses/mi-negocio/business.json` y cámbialo todo: es de una empresa inventada. `check` avisa mientras quede algo del ejemplo, también los teléfonos 555-01XX: es a propósito, no son de nadie.

Desde tu computadora, sin servidor, es igual con `npm run phone -- new mi-negocio --es`.

## 3. Retell

1. Crea tu cuenta y, dentro, un espacio para este negocio: el selector de arriba a la izquierda, **Add another workspace**. Cada uno tiene [su tarjeta, su saldo y sus facturas](https://docs.retellai.com/accounts/workspace): cada cliente paga lo que usa, y si uno se para, los demás siguen.
2. En **Settings, Workspace, Users**, invita al dueño como **Admin**: solo un Admin puede pagar. En [**Billing**](https://docs.retellai.com/accounts/billing) pone su tarjeta y enciende **Auto recharge**, porque sin saldo el asistente deja de contestar.
3. En **Settings, API Keys**, copia la llave que está marcada para los webhooks. Va en `businesses/mi-negocio/.env`:

   ```
   RETELL_API_KEY=
   ```
4. En **Phone Numbers**, compra un número de la zona del negocio. Escríbelo en `line.number`, como `+16045550142`.
5. Elige la voz:

   ```bash
   docker compose run --rm phone voices mi-negocio --es
   ```

   Escúchala antes en español: no todas lo hablan bien. Su código va en `line.voiceId`. Si cambia de ánimo entre una frase y otra, baja `line.voiceTemperature` (de 0 a 2, normal 0.4); si suena plana, súbelo un poco.

El modelo es [Tell-1](https://www.retellai.com/tell-1), el que Retell recomienda para llamadas. Para usar otro de [su lista](https://docs.retellai.com/api-references/create-retell-llm), escríbelo en `line.model`: cambia lo que cuesta cada minuto.

## 4. Los avisos por Telegram

Si el negocio prefiere correo o WhatsApp, borra `telegram` de `notices`, ponlo como dice [más abajo](#correo) y salta al punto 5.

1. En Telegram, escríbele a **@BotFather**: `/newbot`. Te da una clave.
2. Ponla en `businesses/.env`: `TELEGRAM_BOT_TOKEN=`. Un solo bot sirve para todos los negocios. Si uno quiere el suyo, va en el `.env` de ese negocio.
3. El dueño del negocio abre el bot y toca **Iniciar**. Un bot no puede escribirle primero a nadie. Para un grupo, agrégalo y escribe algo.
4. Busca su número y ponlo **entre comillas** en `notices.telegram.chatId`, como `"chatId": "-1000000193012"` (los de grupo empiezan con un guion):

   ```bash
   docker compose run --rm phone chats mi-negocio --es
   ```
5. Prueba que llegue:

   ```bash
   docker compose run --rm phone notice mi-negocio --es
   ```

## 5. Comprueba, crea y enciende

En este orden:

1. Con el servidor encendido, mira qué falta. También dice si `PUBLIC_URL` contesta:

   ```bash
   docker compose run --rm phone check mi-negocio --es
   ```
2. Cuando no falte nada, agrega esto al `.env` del servidor:

   ```
   ANSWER_PHONES=yes
   ```
3. Aplica el cambio, y después crea el asistente:

   ```bash
   docker compose up -d --wait
   docker compose run --rm phone create mi-negocio --es
   ```

El número ya contesta, pero **no está listo hasta que pase las llamadas del paso 6**.

`ANSWER_PHONES` vale para todos los negocios de este servidor. Con `no`, el servidor deja de tomar recados y citas de **todos**, aunque el asistente de Retell siga contestando: para quitar solo uno, mira [cómo darlo de baja](#dar-de-baja-a-un-negocio).

## 6. Llama tú antes que nadie

Desde otro teléfono, una llamada por cada cosa:

- [ ] Deja un recado. El aviso llega en menos de un minuto, con tu nombre y tu teléfono bien.
- [ ] Pregunta algo que no está en el archivo. Tiene que decir que no lo sabe.
- [ ] Pide una persona, en horario y fuera de horario.
- [ ] Háblale en el otro idioma.
- [ ] Interrúmpelo a media frase y corrige un dato.
- [ ] Si agenda: reserva, cambia la hora y cancela. Mira el calendario cada vez.
- [ ] Cuelga sin decir nada.

Lo que suene mal casi siempre se arregla en `knows` o en `rules`. Después de cada cambio:

```bash
docker compose run --rm phone create mi-negocio --es
docker compose restart server worker
```

## 7. Desvía el teléfono del negocio

El número del negocio no cambia. Se le dice a su compañía que, cuando nadie conteste, pase la llamada al asistente. Se hace desde ese teléfono, marcando el código y el botón de llamar:

| Compañía | Para encenderlo | Para apagarlo |
|---|---|---|
| [Verizon](https://www.verizon.com/support/knowledge-base-181139/) | `*71` y los 10 números | `*73` |
| [T-Mobile](https://www.t-mobile.com/support/plans-features/self-service-short-codes/) | `**61*1`, los 10 números y `#` | `##61#` |
| [AT&T, celular](https://www.att.com/device-support/article/140337/) | En la app Teléfono: Ajustes, Desvío de llamadas, cuando no contesto | En el mismo sitio |
| [AT&T, teléfono fijo digital](https://www.att.com/support/smallbusiness/article/smb-home-phone/KM1181691) | `*92`, los 10 números y `#` | `*93#` |
| [Rogers](https://www.rogers.com/support/mobility/use-call-forwarding) y [Fido](https://www.fido.ca/support/mobility/call-forwarding) | `*61*`, los 10 números y `#`. Solo funciona sin el buzón de voz | `##61#` |
| [Bell, teléfono fijo](https://business.bell.ca/Support/small-business/phone/calling-features/how-to-use-call-forwarding) | `*92` y los 10 números | `*93` |

Con otra compañía, pide «desvío de llamadas cuando no contesto» (*conditional call forwarding, no answer*). Si el negocio quiere que el asistente conteste siempre, pide el desvío de todas las llamadas.

Llama al número del negocio y no contestes: tiene que contestar el asistente. Si contesta el buzón de voz, hay que apagar el buzón.

## Lo demás, si lo piden

Cada cosa se enciende en el archivo del negocio. Después: `check`, `create` y reiniciar.

### Google Calendar y Google Sheets

Son dos cosas aparte: haz solo la que pidan. Los dos primeros pasos son iguales.

1. En [console.cloud.google.com](https://console.cloud.google.com) crea un proyecto y activa **Google Calendar API** para la agenda, o **Google Sheets API** para la hoja.
2. En **IAM, Service Accounts**, crea una cuenta. En **Keys**, baja su archivo JSON y guárdalo como `businesses/mi-negocio/google.json`. Es una llave: no la mandes por correo.
3. **La agenda.** El dueño comparte su calendario con el correo de esa cuenta, con permiso para hacer cambios en los eventos. El ID está en los ajustes del calendario. Pregunta también cuánto dura cada servicio, y entre qué horas puede empezar:

   ```json
   "visits": {
     "calendar": { "google": "ID_DEL_CALENDARIO" },
     "services": [{ "name": "Limpieza regular", "minutes": 120, "es": "una limpieza regular", "en": "a regular cleaning" }],
     "firstStart": "8:00",
     "lastStart": "15:00"
   }
   ```

   `services` es obligatorio. Sin `visits.hours`, se agenda en el horario del equipo.
4. **La hoja.** Compártela con el mismo correo, como editor: `"sheet": { "id": "...", "tab": "Llamadas" }`. `sheet.id` es la parte de su dirección entre `/d/` y `/edit`; `sheet.tab`, el nombre de la pestaña.

### Mensajes de texto

1. En [Twilio](https://www.twilio.com), compra un número que pueda enviar SMS y ponlo en `texts.by.sms`. Las dos llaves de la primera página, `TWILIO_ACCOUNT_SID` y `TWILIO_AUTH_TOKEN`, van en el `.env` del negocio. El número solo no envía nada: enciende al menos uno de estos tres.

   ```json
   "texts": {
     "by": { "sms": "+16045550124" },
     "missedCall": true,
     "reminder": { "hoursBefore": 24 },
     "review": { "hoursAfter": 3, "link": "https://g.page/tu-negocio/review" }
   }
   ```

   `reminder` y `review` necesitan la agenda. Quita los que no quieras: el ejemplo completo trae los tres.
2. **Para escribir a teléfonos de Estados Unidos, registra el número antes** ([A2P 10DLC](https://www.twilio.com/docs/messaging/compliance/a2p-10dlc)). Sin eso Twilio [los bloquea](https://www.twilio.com/docs/api/errors/30034), y el registro tarda.
3. En el número, en **A message comes in**, pon `https://tu-dominio/v1/texts/mi-negocio`. Así las respuestas le llegan al equipo, y quien escribe ALTO o STOP no recibe más.

El recordatorio y la reseña solo le llegan a quien dijo que sí en la llamada. El mensaje por llamada perdida, no: pregúntale al negocio antes de encenderlo, y que decida si puede usarlo donde trabaja.

### Correo

En [Resend](https://resend.com), verifica el dominio del remitente en **Domains** y crea una llave que solo pueda enviar. Va en `RESEND_API_KEY`, en el `.env` del negocio. Los avisos al equipo se escriben así:

```json
"notices": { "email": { "from": "Taller Olivo <avisos@taller-olivo.test>", "to": ["dueno@taller-olivo.test"] } }
```

### WhatsApp

Un negocio solo puede empezar una conversación con una plantilla que Meta aprobó antes. Crea la que uses en el [administrador de WhatsApp](https://business.facebook.com/wa/manage/message-templates/), con las mismas variables y en el mismo orden:

| Para | Nombre | Texto |
|---|---|---|
| Avisos al equipo | `aviso_de_llamada` | Aviso de tu asistente telefónico: {{1}}. De: {{2}} Qué pasó: {{3}} Qué falta: {{4}} Este número no lee respuestas. |
| Llamada perdida | `llamada_perdida` | Hola, somos {{1}}. Vimos tu llamada y no alcanzamos a ayudarte. ¿Qué necesitas? Puedes responder a este mensaje. |
| Recordatorio | `recordatorio_de_visita` | Hola, {{1}}. Te recordamos tu visita con {{2}}: {{3}}. Si necesitas cambiarla, responde a este mensaje. |
| Reseña | `como_te_fue` | Hola, {{1}}. Gracias por elegir a {{2}}. Si tienes un minuto, cuéntanos cómo te fue: {{3}} ¡Gracias! |

La primera es para el equipo, y va en `notices`. Las otras tres son para los clientes, y van en `texts.by`:

```json
"notices": { "whatsapp": { "to": ["+16045550125"], "template": { "name": "aviso_de_llamada", "language": "es" } } },
"texts": { "by": { "whatsapp": { "missedCall": { "name": "llamada_perdida", "language": "es" } } }, "missedCall": true }
```

Que `check` acepte el nombre no dice que Meta aprobó la plantilla: eso se sabe enviando un aviso de prueba.

Las llaves son `WHATSAPP_ACCESS_TOKEN` y `WHATSAPP_PHONE_NUMBER_ID`, en el `.env` del negocio. Lo que un cliente responda llega a ese número: conéctalo al [panel](channels.md), o nadie lo leerá.

### El límite del mes

```json
"limit": { "minutesPerMonth": 300, "whenReached": { "callsGoTo": "+16045550123" } }
```

Avisa al 80 %. Al llegar, las llamadas van directo a ese teléfono hasta el mes siguiente: **tiene que contestarlo alguien, y no puede ser el del asistente ni el que se desvía**. También cuenta las llamadas que están en curso; la que ya empezó termina, así que el total puede pasarse unos minutos. Si lo subes, el asistente vuelve al reiniciar. **Spending limit**, en Billing, es otra cosa: al llegar se paran las llamadas y nadie contesta. Ponlo más alto que este, como última barrera.

## Cuando algo no va

| Pasa esto | Mira |
|---|---|
| Contesta, pero no puede tomar recados | El servidor no recibió la llamada: `docker compose logs server`. ¿`ANSWER_PHONES=yes`, y lo reiniciaste? |
| No llega el aviso | `docker compose run --rm phone notice mi-negocio --es`. En Telegram, el dueño tiene que haber tocado Iniciar |
| No reserva aunque digan que sí | Que Retell mande lo que se dijo en cada petición. [Por qué](voice.md#a-request-in-a-call) |
| Suena ocupado | El número está bloqueado, o llamó demasiadas veces en una hora |
| Contesta una persona y no el asistente | Se llegó al límite del mes: `docker compose run --rm phone usage mi-negocio --es`, en el servidor. En tu computadora no funciona: las llamadas están en su base de datos |
| Un aviso dice «Posible repetido» | El primer intento falló y no se sabe si llegó. Es la misma llamada: no llames dos veces |
| No arranca | Dice qué archivo está mal y por qué: `docker compose logs server` |

## Pararlo un rato

Quita el desvío en el teléfono del negocio, con el código del paso 7. Tarda un segundo y las llamadas vuelven a ser como antes. **No apaga lo demás**: el número de Retell sigue contestando a quien lo marque, y sigue costando.

## Dar de baja a un negocio

Con el dueño, y en este orden:

1. Quita el desvío, y llama al número del negocio para ver que ya no contesta el asistente.
2. Mira que no quede nadie sin respuesta: los últimos avisos, y las citas que ya están en su calendario.
3. En Retell, quita el asistente del número. **Pregunta antes de soltar el número**: no se recupera, y puede estar en anuncios. Apaga también **Auto recharge** y quita la tarjeta.
4. Si usa Twilio o WhatsApp, lo mismo con ese número y esa plantilla.
5. Saca su carpeta de `businesses` a un sitio privado y aplica el cambio: `docker compose restart server worker`. Lo que estaba esperando, como un recordatorio, ya no sale. Los avisos que el equipo no recibió se guardan 30 días: salen si la carpeta vuelve. Los demás negocios siguen igual.
6. Quita lo que compartió: el calendario, la hoja y las llaves.
7. Un mes después, mira que Retell y Twilio no cobraron nada.

Sus llamadas se borran solas a los 90 días.

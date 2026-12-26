# Poner el asistente en el teléfono de un negocio

[English](phone-setup.md) · **Español**

De cero a un teléfono que contesta. La primera vez calcula una tarde; después, menos de una hora por negocio. Qué hace cada cosa está en [el teléfono de un negocio](phone.md).

**Todavía no se ha probado con una llamada real.** Haz [la prueba gratis](#primero-gratis-desde-tu-computadora) antes de venderlo, y una llamada a un número tuyo antes de tocar el teléfono de un cliente.

## Lo que necesitas

| | Para qué | Cuánto cuesta |
|---|---|---|
| Un servidor con un dominio | Contestar lo que pide el asistente durante la llamada | El que uses. [Cómo instalarlo](deploy.md) |
| Una cuenta en [Retell](https://www.retellai.com) | La voz, el oído y el número | Unos US$0.12 por minuto y US$2 al mes por número |
| Un bot de Telegram | Los avisos | Nada |
| Google, Twilio, Resend o WhatsApp | Solo si el negocio quiere agenda, mensajes, correo o avisos por WhatsApp | Depende de cada uno |

Los precios de Retell son los de [su página](https://www.retellai.com/pricing) el 26 de diciembre de 2026. Míralos antes de dar un precio a un cliente: el consumo se cobra aparte.

## Primero, gratis, desde tu computadora

Hablas con el asistente por el micrófono, sin servidor, sin número y sin pagar: Retell da [US$10 de saldo](https://www.retellai.com/pricing) a una cuenta nueva. Necesitas Node 22 y [cloudflared](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/), que le da a tu computadora una dirección https, sin crear una cuenta.

1. En la carpeta del proyecto:

   ```bash
   npm ci
   npm run phone -- new prueba --es
   ```
2. En `businesses/prueba/business.json`, quita `number` y pon tu teléfono en `team.phone`. La llave y la voz de [Retell](#3-retell), y las de [Telegram](#4-los-avisos-por-telegram), como se explica más abajo, con `npm run phone --` en lugar de `docker compose run --rm phone`.
3. Abre la dirección y déjala abierta. Termina en `trycloudflare.com`:

   ```bash
   cloudflared tunnel --url http://localhost:3000
   ```
4. En otra terminal, enciende el servidor con ella:

   ```bash
   BUSINESSES_DIR=./businesses PUBLIC_URL=https://la-tuya.trycloudflare.com npm run dev
   ```

   En Windows, en PowerShell:

   ```powershell
   $env:BUSINESSES_DIR = "./businesses"; $env:PUBLIC_URL = "https://la-tuya.trycloudflare.com"; npm run dev
   ```
5. En otra más, crea el asistente:

   ```bash
   npm run phone -- create prueba --url https://la-tuya.trycloudflare.com --es
   ```
6. En Retell, abre el asistente, y en **Test** elige **Audio** y **Run test**. Habla, y cuelga con **End the call**: el recado te llega a Telegram.

Así [no se puede probar](https://docs.retellai.com/test/manual-testing) que pase la llamada a una persona, ni cómo suena una línea de teléfono. La dirección cambia cada vez: repite los pasos 4 y 5.

## 1. Pregúntale al negocio

Con esto se llena su archivo. Si no sabe algo, el asistente dirá que no lo sabe y tomará un recado.

- ¿Qué haces, y en qué ciudades?
- ¿Qué te preguntan todos los días, y qué respondes?
- ¿Qué precios se pueden decir por teléfono, y cuáles no?
- ¿Quién contesta cuando alguien pide una persona, a qué teléfono y en qué horario?
- ¿Hay algo que atiendas a cualquier hora?
- ¿Quieres que agende, o solo que tome recados?
- ¿Cuántos minutos al mes quieres pagar como máximo?

**El teléfono de la persona tiene que ser otro**, no el que desviarás al asistente. Si es el mismo, la llamada vuelve al asistente una y otra vez.

## 2. Crea su carpeta

En el servidor, dentro de la carpeta del proyecto:

```bash
mkdir -p businesses && sudo chown 1000 businesses
docker compose run --rm phone new mi-negocio --es
```

Para empezar con todo encendido: `--like limpieza-arce`. Luego abre `businesses/mi-negocio/business.json` y cámbialo todo: es de una empresa inventada.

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

   Escúchala antes en español: no todas lo hablan bien. Su código va en `line.voiceId`.

## 4. Los avisos por Telegram

1. En Telegram, escríbele a **@BotFather**: `/newbot`. Te da una clave.
2. Ponla en `businesses/.env`: `TELEGRAM_BOT_TOKEN=`
3. El dueño del negocio abre el bot y toca **Iniciar**. Un bot no puede escribirle primero a nadie. Para un grupo, agrégalo y escribe algo.
4. Busca su número y ponlo en `notices.telegram.chatId`:

   ```bash
   docker compose run --rm phone chats mi-negocio --es
   ```
5. Prueba que llegue:

   ```bash
   docker compose run --rm phone notice mi-negocio --es
   ```

## 5. Comprueba, crea y enciende

En el `.env` del servidor, junto a los demás:

```
PUBLIC_URL=https://tu-dominio
ANSWER_PHONES=yes
```

```bash
docker compose run --rm phone check mi-negocio --es
```

Dice qué falta y dónde se consigue. Cuando no falte nada:

```bash
docker compose up -d --wait
docker compose run --rm phone create mi-negocio --es
```

El número ya contesta.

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

1. En [console.cloud.google.com](https://console.cloud.google.com) crea un proyecto y activa **Google Calendar API** y **Google Sheets API**.
2. En **IAM, Service Accounts**, crea una cuenta. En **Keys**, baja su archivo JSON y guárdalo como `businesses/mi-negocio/google.json`. Es una llave: no la mandes por correo.
3. El dueño comparte **su calendario** con el correo de esa cuenta, con permiso para hacer cambios en los eventos. El ID está en los ajustes del calendario y va en `visits.calendar.google`.
4. Comparte **la hoja** con el mismo correo, como editor. `sheet.id` es la parte de su dirección entre `/d/` y `/edit`; `sheet.tab`, el nombre de la pestaña.

### Mensajes de texto

1. En [Twilio](https://www.twilio.com), compra un número que pueda enviar SMS y ponlo en `texts.by.sms`. Las dos llaves de la primera página van en el `.env` del negocio.
2. **Para escribir a teléfonos de Estados Unidos, registra el número antes** ([A2P 10DLC](https://www.twilio.com/docs/messaging/compliance/a2p-10dlc)). Sin eso Twilio [los bloquea](https://www.twilio.com/docs/api/errors/30034), y el registro tarda.
3. En el número, en **A message comes in**, pon `https://tu-dominio/v1/texts/mi-negocio`. Así las respuestas le llegan al equipo, y quien escribe ALTO o STOP no recibe más.

El recordatorio y la reseña solo le llegan a quien dijo que sí en la llamada. El mensaje por llamada perdida, no: que el negocio decida si puede usarlo donde trabaja.

### Correo

En [Resend](https://resend.com), verifica el dominio del remitente en **Domains** y crea una llave que solo pueda enviar. Va en `RESEND_API_KEY`.

### WhatsApp

Un negocio solo puede empezar una conversación con una plantilla que Meta aprobó antes. Crea la que uses en el [administrador de WhatsApp](https://business.facebook.com/wa/manage/message-templates/), con las mismas variables y en el mismo orden:

| Para | Nombre | Texto |
|---|---|---|
| Avisos al equipo | `aviso_de_llamada` | Aviso de tu asistente telefónico: {{1}}. De: {{2}} Qué pasó: {{3}} Qué falta: {{4}} Este número no lee respuestas. |
| Llamada perdida | `llamada_perdida` | Hola, somos {{1}}. Vimos tu llamada y no alcanzamos a ayudarte. ¿Qué necesitas? Puedes responder a este mensaje. |
| Recordatorio | `recordatorio_de_visita` | Hola, {{1}}. Te recordamos tu visita con {{2}}: {{3}}. Si necesitas cambiarla, responde a este mensaje. |
| Reseña | `como_te_fue` | Hola, {{1}}. Gracias por elegir a {{2}}. Si tienes un minuto, cuéntanos cómo te fue: {{3}} ¡Gracias! |

Las llaves son `WHATSAPP_ACCESS_TOKEN` y `WHATSAPP_PHONE_NUMBER_ID`. Lo que un cliente responda llega a ese número: conéctalo al [panel](channels.md), o nadie lo leerá.

### El límite del mes

```json
"limit": { "minutesPerMonth": 300, "whenReached": { "callsGoTo": "+16045550142" } }
```

Avisa al 80 %. Al llegar, las llamadas van directo a ese teléfono hasta el mes siguiente. Si lo subes, el asistente vuelve al reiniciar. **Spending limit**, en Billing, es otra cosa: al llegar se paran las llamadas y nadie contesta. Ponlo más alto que este, como última barrera.

## Cuando algo no va

| Pasa esto | Mira |
|---|---|
| Contesta, pero no puede tomar recados | El servidor no recibió la llamada: `docker compose logs server`. ¿`ANSWER_PHONES=yes`, y lo reiniciaste? |
| No llega el aviso | `phone notice mi-negocio`. En Telegram, el dueño tiene que haber tocado Iniciar |
| No reserva aunque digan que sí | Que Retell mande lo que se dijo en cada petición. [Por qué](voice.md#a-request-in-a-call) |
| Suena ocupado | El número está bloqueado, o llamó demasiadas veces en una hora |
| Contesta una persona y no el asistente | Se llegó al límite del mes: `phone usage mi-negocio` |
| No arranca | Dice qué archivo está mal y por qué: `docker compose logs server` |

Para apagarlo del todo, quita el desvío en el teléfono del negocio. Es lo único que hace falta, y tarda un segundo.

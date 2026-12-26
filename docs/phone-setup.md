# Putting the assistant on the phone of a business

**English** · [Español](phone-setup.es.md)

From nothing to a phone that answers. The first time takes an afternoon; after that, less than an hour for each business. What each thing does is in [the phone of a business](phone.md).

**It has not been tried with a real call yet.** Do [the free trial](#first-free-from-your-computer) before you sell it, and a call to a number of your own before you touch the phone of a customer.

## What you need

| | What for | What it costs |
|---|---|---|
| A server with a domain | To answer what the assistant asks for during the call | The one that you use. [Installing it](deploy.md) |
| An account in [Retell](https://www.retellai.com) | The voice, the hearing and the number | About US$0.12 a minute, and US$2 a month for each number |
| A Telegram bot | The notices | Nothing |
| Google, Twilio, Resend or WhatsApp | Only when the business wants a calendar, texts, email or notices by WhatsApp | It depends on each one |

The prices of Retell are the ones of [its page](https://www.retellai.com/pricing) on December 26, 2026. Look at them before giving a price to a customer: what is used is paid apart.

## First, free, from your computer

You talk with the assistant through the microphone, without a server, a number or paying: Retell gives [US$10 of credit](https://www.retellai.com/pricing) to a new account. You need Node 22 and [cloudflared](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/), which gives your computer an https address, without an account.

1. In the folder of the project:

   ```bash
   npm ci
   npm run phone -- new trial
   ```
2. In `businesses/trial/business.json`, take `number` away and write your own phone in `team.phone`. The key and the voice of [Retell](#3-retell), and the ones of [Telegram](#4-the-notices-by-telegram), as further down, with `npm run phone --` in the place of `docker compose run --rm phone`.
3. Open the address, and leave it open. It ends in `trycloudflare.com`:

   ```bash
   cloudflared tunnel --url http://localhost:3000
   ```
4. In another terminal, start the server with it:

   ```bash
   BUSINESSES_DIR=./businesses PUBLIC_URL=https://yours.trycloudflare.com npm run dev
   ```

   On Windows, in PowerShell:

   ```powershell
   $env:BUSINESSES_DIR = "./businesses"; $env:PUBLIC_URL = "https://yours.trycloudflare.com"; npm run dev
   ```
5. In one more, create the assistant:

   ```bash
   npm run phone -- create trial --url https://yours.trycloudflare.com
   ```
6. In Retell, open the assistant, and in **Test** choose **Audio** and **Run test**. Talk, and hang up with **End the call**: the message arrives in your Telegram.

Passing the call to a person [cannot be tried like this](https://docs.retellai.com/test/manual-testing), and neither can the sound of a phone line. The address is another one each time: do steps 4 and 5 again.

## 1. Ask the business

This fills its file. What nobody knows, the assistant says that it does not know, and takes a message.

- What do you do, and in which cities?
- What are you asked every day, and what do you answer?
- Which prices can be said on the phone, and which cannot?
- Who answers when somebody asks for a person, at which phone and in which hours?
- Is there anything that you attend at any hour?
- Should it book, or only take messages?
- How many minutes a month do you want to pay at most?

**The phone of that person has to be another one**, not the one that you will forward to the assistant. If it is the same, the call comes back to the assistant again and again.

## 2. Create its folder

On the server, inside the folder of the project:

```bash
mkdir -p businesses && sudo chown 1000 businesses
docker compose run --rm phone new my-business
```

To start with everything on: `--like limpieza-arce`. Then open `businesses/my-business/business.json` and change all of it: it is of an invented company.

## 3. Retell

1. Create your account, and in it a workspace for this business: the selector at the top left, **Add another workspace**. Each one has [its own card, balance and invoices](https://docs.retellai.com/accounts/workspace), so each customer pays what they use, and one that stops does not stop the others.
2. In **Settings, Workspace, Users**, invite the owner as **Admin**: only an Admin can pay. In [**Billing**](https://docs.retellai.com/accounts/billing) they add their card and turn on **Auto recharge**, because without a balance the assistant stops answering.
3. In **Settings, API Keys**, copy the key that is marked for the webhooks. It goes in `businesses/my-business/.env`:

   ```
   RETELL_API_KEY=
   ```
4. In **Phone Numbers**, buy a number of the area of the business. Write it in `line.number`, as `+16045550142`.
5. Choose the voice:

   ```bash
   docker compose run --rm phone voices my-business
   ```

   Listen to it first in the language of the customers. Its code goes in `line.voiceId`.

## 4. The notices by Telegram

1. In Telegram, write to **@BotFather**: `/newbot`. It gives you a key.
2. Put it in `businesses/.env`: `TELEGRAM_BOT_TOKEN=`
3. The owner of the business opens the bot and presses **Start**. A bot cannot write first to anybody. For a group, add it and write something.
4. Find the number of the chat and put it in `notices.telegram.chatId`:

   ```bash
   docker compose run --rm phone chats my-business
   ```
5. See that it arrives:

   ```bash
   docker compose run --rm phone notice my-business
   ```

## 5. Check, create and turn on

In the `.env` of the server, next to the others:

```
PUBLIC_URL=https://your-domain
ANSWER_PHONES=yes
```

```bash
docker compose run --rm phone check my-business
```

It says what is missing and where to get it. When nothing is:

```bash
docker compose up -d --wait
docker compose run --rm phone create my-business
```

The number answers now.

## 6. Call before anybody else

From another phone, one call for each thing:

- [ ] Leave a message. The notice arrives in less than a minute, with your name and your phone right.
- [ ] Ask something that is not in the file. It has to say that it does not know.
- [ ] Ask for a person, inside and outside of the hours.
- [ ] Speak in the other language.
- [ ] Interrupt it in the middle of a sentence and correct something.
- [ ] If it books: book, change the hour and cancel. Look at the calendar each time.
- [ ] Hang up without saying anything.

What sounds wrong is almost always fixed in `knows` or in `rules`. After each change:

```bash
docker compose run --rm phone create my-business
docker compose restart server worker
```

## 7. Forward the phone of the business

The number of the business does not change. Its phone company is told to pass a call to the assistant when nobody answers. It is done from that phone, by dialing the code and pressing call:

| Company | To turn it on | To turn it off |
|---|---|---|
| [Verizon](https://www.verizon.com/support/knowledge-base-181139/) | `*71` and the 10 digits | `*73` |
| [T-Mobile](https://www.t-mobile.com/support/plans-features/self-service-short-codes/) | `**61*1`, the 10 digits and `#` | `##61#` |
| [AT&T, mobile](https://www.att.com/device-support/article/140337/) | In the Phone app: Settings, Call forwarding, when unanswered | In the same place |
| [AT&T, digital home phone](https://www.att.com/support/smallbusiness/article/smb-home-phone/KM1181691) | `*92`, the 10 digits and `#` | `*93#` |
| [Rogers](https://www.rogers.com/support/mobility/use-call-forwarding) and [Fido](https://www.fido.ca/support/mobility/call-forwarding) | `*61*`, the 10 digits and `#`. It only works without the voicemail | `##61#` |
| [Bell, home phone](https://business.bell.ca/Support/small-business/phone/calling-features/how-to-use-call-forwarding) | `*92` and the 10 digits | `*93` |

With another company, ask for *conditional call forwarding, no answer*. If the business wants the assistant to answer always, ask for the forwarding of every call.

Call the number of the business and do not answer: the assistant has to. If the voicemail answers, it has to be turned off.

## The rest, when they ask for it

Each thing is turned on in the file of the business. Then: `check`, `create`, and start again.

### Google Calendar and Google Sheets

1. In [console.cloud.google.com](https://console.cloud.google.com), create a project and turn on **Google Calendar API** and **Google Sheets API**.
2. In **IAM, Service Accounts**, create an account. In **Keys**, download its JSON file and save it as `businesses/my-business/google.json`. It is a key: do not send it by email.
3. The owner shares **the calendar** with the email of that account, with permission to make changes to events. Its ID is in the settings of the calendar, and goes in `visits.calendar.google`.
4. Share **the sheet** with the same email, as an editor. `sheet.id` is the part of its address between `/d/` and `/edit`; `sheet.tab`, the name of the tab.

### Texts

1. In [Twilio](https://www.twilio.com), buy a number that can send SMS and put it in `texts.by.sms`. The two keys of the first page go in the `.env` of the business.
2. **To write to phones of the United States, register the number first** ([A2P 10DLC](https://www.twilio.com/docs/messaging/compliance/a2p-10dlc)). Until then Twilio [blocks them](https://www.twilio.com/docs/api/errors/30034), and it takes a while.
3. In the number, in **A message comes in**, put `https://your-domain/v1/texts/my-business`. That way the answers reach the team, and whoever writes STOP or ALTO gets no more.

The reminder and the review only reach who said yes in the call. The text for a missed call does not wait for that: let the business decide whether it can use it where it works.

### Email

In [Resend](https://resend.com), verify the domain of the sender in **Domains** and create a key that can only send. It goes in `RESEND_API_KEY`.

### WhatsApp

A business can only start a talk with a template that Meta approved before. Create the ones that you use in the [manager of WhatsApp](https://business.facebook.com/wa/manage/message-templates/), with the same variables in the same order:

| For | Name | Text |
|---|---|---|
| Notices for the team | `call_notice` | Notice of your phone assistant: {{1}}. From: {{2}} What happened: {{3}} To do: {{4}} This number does not read answers. |
| A missed call | `missed_call` | Hi, this is {{1}}. We saw your call and we could not help you. What do you need? You can reply to this message. |
| A reminder | `visit_reminder` | Hi {{1}}. A reminder of your visit with {{2}}: {{3}}. If you need to change it, reply to this message. |
| A review | `how_was_it` | Hi {{1}}. Thank you for choosing {{2}}. If you have a minute, tell us how it went: {{3}} Thank you! |

The keys are `WHATSAPP_ACCESS_TOKEN` and `WHATSAPP_PHONE_NUMBER_ID`. What a customer answers arrives at that number: connect it to the [panel](channels.md), or nobody reads it.

### The limit of the month

```json
"limit": { "minutesPerMonth": 300, "whenReached": { "callsGoTo": "+16045550142" } }
```

It warns at 80 %. When it is reached, the calls go straight to that phone until the next month. If you raise it, the assistant comes back when the server starts again. **Spending limit**, in Billing, is another thing: when it is reached the calls stop, and nobody answers. Put it higher than this one, as the last barrier.

## When something does not work

| What happens | Look at |
|---|---|
| It answers, but it cannot take messages | The server did not get the call: `docker compose logs server`. Is it `ANSWER_PHONES=yes`, and did it start again? |
| The notice does not arrive | `phone notice my-business`. In Telegram, the owner has to have pressed Start |
| It does not book although they say yes | That Retell sends what was said with each request. [Why](voice.md#a-request-in-a-call) |
| It sounds busy | The number is blocked, or it called too many times in an hour |
| A person answers, and not the assistant | The limit of the month was reached: `phone usage my-business` |
| It does not start | It says which file is wrong and why: `docker compose logs server` |

To turn it off completely, take the forwarding away in the phone of the business. Nothing else is needed, and it takes a second.

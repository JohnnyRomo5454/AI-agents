# Putting the assistant on the phone of a business

**English** · [Español](phone-setup.es.md)

From nothing to a phone that answers. The first time takes an afternoon; after that, less than an hour for each business. What each thing does is in [the phone of a business](phone.md).

**It has not been tried with a real call yet.** Do [the free trial](#first-free-from-your-computer) before you sell it, and a call to a number of your own before you touch the phone of a customer.

## What you need

| | What for | What it costs |
|---|---|---|
| A server with a domain | To answer what the assistant asks for during the call | The one that you use. [Installing it](deploy.md) |
| An account in [Retell](https://www.retellai.com) | The voice, the hearing and the number | About US$0.12 a minute, and US$2 a month for each number |
| A place for the notices | For the team to know who called. One is enough: Telegram, [email](#email) or [WhatsApp](#whatsapp) | Telegram, nothing |
| Google, Twilio, Resend or WhatsApp | Only when the business wants a calendar, texts, email or notices by WhatsApp | It depends on each one |

The prices of Retell are the ones of [its page](https://www.retellai.com/pricing) on December 26, 2026. Look at them before giving a price to a customer: what is used is paid apart.

## First, free, from your computer

You talk with the assistant through the microphone, without a server, a number or paying: Retell gives [US$10 of credit](https://www.retellai.com/pricing) to a new account.

1. Install [Node 22.18 or newer](https://nodejs.org) (`node -v` says which one you have; an older one fails with `ERR_UNKNOWN_FILE_EXTENSION`) and [cloudflared](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/), which gives your computer an https address without an account. On Windows, `winget install --id Cloudflare.cloudflared`; on a Mac, `brew install cloudflared`.
2. In the folder of the project:

   ```bash
   npm ci
   npm run phone -- talk
   ```
3. It asks for the key of Retell, creates an assistant of an invented cleaning company, and says where to press to talk.

When you hang up, the screen shows what was said and what would have arrived, also days later. Nothing is booked or sent. With your own business: `npm run phone -- talk my-business`.

Only to create and check the files, neither the key nor cloudflared is needed: `npm ci` and steps 1 and 2 are enough.

Passing the call to a person [cannot be tried like this](https://docs.retellai.com/test/manual-testing), and neither can the sound of a phone line.

## 1. Ask the business

This fills its file. What nobody knows, the assistant says that it does not know, and takes a message.

- What do you do, and in which cities?
- What are you asked every day, and what do you answer?
- Which prices can be said on the phone, and which cannot?
- Who answers when somebody asks for a person, at which phone and in which hours?
- Is there anything that you attend at any hour?
- Should it book, or only take messages?
- How many minutes a month do you want to pay at most, and to which phone do the calls go when they are used up?
- In which languages do you attend, and which one goes first? (`languages`)
- In which city are you, for the hour? (`timeZone`, as `America/Vancouver`)
- Do you want to record the calls? Then the assistant says it when it answers. The examples already bring an answer: decide yours. (`isRecorded`)
- Where do you want the notices: Telegram, email or WhatsApp?

**Each phone has its place, and they do not mix.** If one of them gives the call back to the assistant, it goes round without end, and `check` does not let you go on:

| Which phone | Where it goes | In the examples of this guide |
|---|---|---|
| The one that the assistant answers, bought in Retell | `line.number` | `+16045550142` |
| The person who attends | `team.phone` | `+16045550122` |
| Where the calls go when the limit is reached | `limit.whenReached.callsGoTo` | `+16045550123` |
| The usual one of the business, which is forwarded | In no file | |

Somebody has to answer the two in the middle, and **neither can be the one that you will forward** in step 7. If nobody attends, leave `team.hours` empty (`{}`): the assistant takes messages at any hour.

## 2. Create its folder

**First, the server has to be on.** Follow [installing it](deploy.md#on-a-server-of-your-own) and come back when these two go well:

```bash
docker compose config -q && echo OK
curl https://your-domain/health
```

The first one fails when the `.env` of the server lacks something. The least, before any command of Docker:

| In the `.env` of the server | What it is |
|---|---|
| `POSTGRES_PASSWORD`, `DATABASE_PASSWORD`, `SERVER_SECRET` | Three different keys, each one from `openssl rand -hex 32`. `SERVER_SECRET` never changes |
| `SITE_ADDRESS` | Your domain, without `https://`. It must already point to this server: the certificate is asked with it |
| `HTTP_PORT=80`, `HTTPS_PORT=443` | Without them the server opens 8080 and 8443, and there is no https |
| `PUBLIC_URL` | `https://` and your domain |

Do **not** write `ANSWER_PHONES` yet: with a business half done the server does not start.

There are three `.env` files, and they are not the same one:

| File | What for |
|---|---|
| `.env` | The server |
| `businesses/.env` | What all the businesses share, such as the Telegram bot |
| `businesses/my-business/.env` | The keys of that business. They count before the shared ones |

Now the folder, inside the one of the project. Choose **one** of the last two lines:

```bash
mkdir -p businesses && ls -ldn businesses
docker compose run --rm phone new my-business
docker compose run --rm phone new my-business --like limpieza-arce
```

The first is the least; the second starts with everything on. A folder that is already there is not changed. The program writes as the user 1000: if `ls` shows another number, `chown 1000 businesses` (with `sudo` when you are not `root`).

Then open `businesses/my-business/business.json` and change all of it: it is of an invented company. `check` says so while something of the example is left, also the phones 555-01XX: it is on purpose, they belong to nobody.

From your computer, without a server, it is the same with `npm run phone -- new my-business`.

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

   Listen to it first in the language of the customers. Its code goes in `line.voiceId`. If its mood changes between one sentence and the next, lower `line.voiceTemperature` (from 0 to 2, normally 0.4); if it sounds flat, raise it a little.

The model is [Tell-1](https://www.retellai.com/tell-1), the one that Retell recommends for calls. To use another of [its list](https://docs.retellai.com/api-references/create-retell-llm), write it in `line.model`: it changes what each minute costs.

## 4. The notices by Telegram

If the business prefers email or WhatsApp, delete `telegram` from `notices`, write it as it says [below](#email) and go to point 5.

1. In Telegram, write to **@BotFather**: `/newbot`. It gives you a key.
2. Put it in `businesses/.env`: `TELEGRAM_BOT_TOKEN=`. One bot is enough for every business. If one wants its own, it goes in the `.env` of that business.
3. The owner of the business opens the bot and presses **Start**. A bot cannot write first to anybody. For a group, add it and write something.
4. Find the number of the chat and put it **between quotes** in `notices.telegram.chatId`, as `"chatId": "-1000000193012"` (the ones of a group start with a dash):

   ```bash
   docker compose run --rm phone chats my-business
   ```
5. See that it arrives:

   ```bash
   docker compose run --rm phone notice my-business
   ```

## 5. Check, create and turn on

In this order:

1. With the server on, see what is missing. It also says whether `PUBLIC_URL` answers:

   ```bash
   docker compose run --rm phone check my-business
   ```
2. When nothing is, add this to the `.env` of the server:

   ```
   ANSWER_PHONES=yes
   ```
3. Apply the change, and then create the assistant:

   ```bash
   docker compose up -d --wait
   docker compose run --rm phone create my-business
   ```

The number answers now, but **it is not ready until it passes the calls of step 6**.

`ANSWER_PHONES` is for every business of this server. With `no`, the server stops taking messages and visits of **all of them**, although the assistant of Retell goes on answering: to take away only one, see [how it leaves](#taking-a-business-away).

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

They are two things apart: do only the one that they ask for. The first two steps are the same.

1. In [console.cloud.google.com](https://console.cloud.google.com), create a project and turn on **Google Calendar API** for the calendar, or **Google Sheets API** for the sheet.
2. In **IAM, Service Accounts**, create an account. In **Keys**, download its JSON file and save it as `businesses/my-business/google.json`. It is a key: do not send it by email.
3. **The calendar.** The owner shares it with the email of that account, with permission to make changes to events. Its ID is in the settings of the calendar. Ask also how long each service takes, and between which hours it can start:

   ```json
   "visits": {
     "calendar": { "google": "ID_OF_THE_CALENDAR" },
     "services": [{ "name": "Regular cleaning", "minutes": 120, "es": "una limpieza regular", "en": "a regular cleaning" }],
     "firstStart": "8:00",
     "lastStart": "15:00"
   }
   ```

   `services` is needed. Without `visits.hours`, it books in the hours of the team.
4. **The sheet.** Share it with the same email, as an editor: `"sheet": { "id": "...", "tab": "Calls" }`. `sheet.id` is the part of its address between `/d/` and `/edit`; `sheet.tab`, the name of the tab.

### Texts

1. In [Twilio](https://www.twilio.com), buy a number that can send SMS and put it in `texts.by.sms`. The two keys of the first page, `TWILIO_ACCOUNT_SID` and `TWILIO_AUTH_TOKEN`, go in the `.env` of the business. The number alone sends nothing: turn on at least one of these three.

   ```json
   "texts": {
     "by": { "sms": "+16045550124" },
     "missedCall": true,
     "reminder": { "hoursBefore": 24 },
     "review": { "hoursAfter": 3, "link": "https://g.page/your-business/review" }
   }
   ```

   `reminder` and `review` need the calendar. Take away the ones that you do not want: the whole example brings the three.
2. **To write to phones of the United States, register the number first** ([A2P 10DLC](https://www.twilio.com/docs/messaging/compliance/a2p-10dlc)). Until then Twilio [blocks them](https://www.twilio.com/docs/api/errors/30034), and it takes a while.
3. In the number, in **A message comes in**, put `https://your-domain/v1/texts/my-business`. That way the answers reach the team, and whoever writes STOP or ALTO gets no more.

The reminder and the review only reach who said yes in the call. The text for a missed call does not wait for that: ask the business before turning it on, and let it decide whether it can use it where it works.

### Email

In [Resend](https://resend.com), verify the domain of the sender in **Domains** and create a key that can only send. It goes in `RESEND_API_KEY`, in the `.env` of the business. The notices for the team are written like this:

```json
"notices": { "email": { "from": "Olivo Workshop <notices@olivo-workshop.test>", "to": ["owner@olivo-workshop.test"] } }
```

### WhatsApp

A business can only start a talk with a template that Meta approved before. Create the ones that you use in the [manager of WhatsApp](https://business.facebook.com/wa/manage/message-templates/), with the same variables in the same order:

| For | Name | Text |
|---|---|---|
| Notices for the team | `call_notice` | Notice of your phone assistant: {{1}}. From: {{2}} What happened: {{3}} To do: {{4}} This number does not read answers. |
| A missed call | `missed_call` | Hi, this is {{1}}. We saw your call and we could not help you. What do you need? You can reply to this message. |
| A reminder | `visit_reminder` | Hi {{1}}. A reminder of your visit with {{2}}: {{3}}. If you need to change it, reply to this message. |
| A review | `how_was_it` | Hi {{1}}. Thank you for choosing {{2}}. If you have a minute, tell us how it went: {{3}} Thank you! |

The first one is for the team, and goes in `notices`. The other three are for the customers, and go in `texts.by`:

```json
"notices": { "whatsapp": { "to": ["+16045550125"], "template": { "name": "call_notice", "language": "en_US" } } },
"texts": { "by": { "whatsapp": { "missedCall": { "name": "missed_call", "language": "en_US" } } }, "missedCall": true }
```

That `check` takes the name does not say that Meta approved the template: a test notice does.

The keys are `WHATSAPP_ACCESS_TOKEN` and `WHATSAPP_PHONE_NUMBER_ID`, in the `.env` of the business. What a customer answers arrives at that number: connect it to the [panel](channels.md), or nobody reads it.

### The limit of the month

```json
"limit": { "minutesPerMonth": 300, "whenReached": { "callsGoTo": "+16045550123" } }
```

It warns at 80 %. When it is reached, the calls go straight to that phone until the next month: **somebody has to answer it, and it cannot be the one of the assistant nor the one that is forwarded**. The calls that are going on count too; one that has begun ends, so the total can go a few minutes over. If you raise it, the assistant comes back when the server starts again. **Spending limit**, in Billing, is another thing: when it is reached the calls stop, and nobody answers. Put it higher than this one, as the last barrier.

## When something does not work

| What happens | Look at |
|---|---|
| It answers, but it cannot take messages | The server did not get the call: `docker compose logs server`. Is it `ANSWER_PHONES=yes`, and did it start again? |
| The notice does not arrive | `docker compose run --rm phone notice my-business`. In Telegram, the owner has to have pressed Start |
| It does not book although they say yes | That Retell sends what was said with each request. [Why](voice.md#a-request-in-a-call) |
| It sounds busy | The number is blocked, or it called too many times in an hour |
| A person answers, and not the assistant | The limit of the month was reached: `docker compose run --rm phone usage my-business`, on the server. On your computer it does not work: the calls are in its database |
| A notice says «Maybe repeated» | The first try failed and nobody knows whether it arrived. It is the same call: do not call twice |
| It does not start | It says which file is wrong and why: `docker compose logs server` |

## Stopping it for a while

Take the forwarding away in the phone of the business, with the code of step 7. It takes a second, and the calls are as before. **It does not turn off the rest**: the number of Retell goes on answering whoever dials it, and it goes on costing.

## Taking a business away

With the owner, and in this order:

1. Take the forwarding away, and call the number of the business to see that the assistant no longer answers.
2. See that nobody is left without an answer: the last notices, and the visits that are already in its calendar.
3. In Retell, take the assistant away from the number. **Ask before letting the number go**: it does not come back, and it may be in advertisements. Turn off **Auto recharge** too, and take the card away.
4. If it uses Twilio or WhatsApp, the same with that number and that template.
5. Move its folder from `businesses` to a private place and apply the change: `docker compose restart server worker`. What was waiting, such as a reminder, does not leave. The notices that the team did not get are kept for 30 days: they are sent if the folder comes back. The other businesses go on as before.
6. Take away what they shared: the calendar, the sheet and the keys.
7. A month later, see that Retell and Twilio charged nothing.

Its calls are deleted by themselves after 90 days.

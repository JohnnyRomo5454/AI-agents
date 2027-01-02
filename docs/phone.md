# The phone of a business

[Step by step](phone-setup.md) · [Paso a paso, en español](phone-setup.es.md)

The server answers the phone of each business that has a folder. One file says how, and its keys are apart. What is not written in the file is off.

**It has not talked on a real phone yet.** Everything here is tested with stand-ins for each service, written from their documentation. [What a real account has to prove](#to-check-with-a-real-account).

```bash
npm run demo:phone            # four calls to three invented businesses, and what each one leaves. No accounts, no keys
npm run demo:phone -- --es    # the same, told in Spanish
```

## What a call leaves

| | What happens | By default |
|---|---|---|
| **A notice for the team** | Who called, what was done and what is left to do, by Telegram, email or WhatsApp, in the language of the team whatever the caller spoke, with one sentence of theirs as they said it. If something changes after they hang up, another one says that it is a correction | At least one place |
| **A visit** | In Google Calendar or Cal.com, only after the caller heard everything and said yes | Off: it takes messages |
| **Urgent things** | What the business attends at any hour, such as a leak for a roofer, goes to who is on duty | Off |
| **A text for a missed call** | They hung up before saying what they needed. One a day at most | Off |
| **A reminder of the visit** | Only to who said yes to it in the call. It follows the visit when the team moves it by hand | Off |
| **A question about how it went** | To everybody who said yes to texts, whatever they thought of the visit: asking only the happy ones is [against the rules of Google](https://support.google.com/contributionpolicy/answer/7400114). Once every 90 days | Off |
| **A row in a sheet** | One for each call, in Google Sheets | Off |
| **A lead in the CRM** | By a [signed webhook](connectors.md#catalog) | Off |
| **A summary of the week** | Calls, visits, messages, and how many came outside of the hours of the business | Off |
| **A limit for the month** | It warns at 80 %. When it is reached, the calls go straight to a person until the next month | Off |

Each thing is a job of its own: one that fails is tried again and never stops the others. [Tests of whole calls](../apps/server/test/phone.test.ts) and [of what happens days later](../apps/server/test/phone-later.test.ts).

## The folder

```
businesses/
  .env                     keys that all of them share, such as one bot of Telegram
  my-business/
    business.json          what makes its phone
    .env                   its own keys, which count before the shared ones
    google.json            the service account of Google, for a calendar or a sheet
    platform.json          what was created for it in Retell. Not written by hand
```

It is never in git. The server reads it when it starts, from `BUSINESSES_DIR`, and does not start with one that is wrong: with it left out, its phone would ring and nobody would know why.

Three examples to start from: [only messages](../examples/phones/businesses/pinturas-olmo/business.json), [everything on](../examples/phones/businesses/limpieza-arce/business.json) and [urgent calls at night](../examples/phones/businesses/techos-cumbre/business.json).

## The file

| Part | What it says |
|---|---|
| `name`, `about` | How it answers, and one sentence about what it does |
| `languages` | `["es", "en"]`: the first one is how it answers. It changes with the caller |
| `greets` | Optional: the first words of a call, as `{ "es": "Hola, soy el asistente virtual." }`, instead of thanking for the call with the name. It has to say that it is an AI, or a virtual assistant |
| `timeZone` | As `America/Vancouver` |
| `isRecorded` | Optional, changes nothing. The voice platform records the calls, so the assistant always says so, and the platform deletes its copy after 30 days |
| `knows` | What it can answer, one thing each. What is not here, it says that it does not know |
| `rules`, `tone` | What it must do in this business, and how it speaks |
| `line` | The number that it answers, the voice, the model, minutes for each call, calls in an hour from the same phone, and blocked numbers |
| `team` | The phone of whoever takes a call, in which hours, closed days, and `onDuty` for what cannot wait |
| `notices` | `telegram`, `email` and `whatsapp`, one or several. `of`: `every_call`, or only `important_calls` |
| `limit` | Minutes for the month, and `whenReached`: `"keep_answering"`, or `{ "callsGoTo": "+1..." }` |
| `visits` | The calendar, the services with their minutes, the hours, and the fee of a late change |
| `texts` | `by` an SMS number or WhatsApp templates; `missedCall`, `reminder`, `review` |
| `sheet`, `crm`, `weeklySummary` | Where each call is kept, and when the summary arrives |

Hours are written as people write them, in either language: `{ "mon-fri": "8:00-18:00", "sab": "9:00-14:00" }`. Every field, with its limits and what it is by default, is in [the schema](../apps/server/src/phone/business-file.ts). `check` says everything that is wrong at once, with the name that it has in the file.

## The commands

```bash
npm run phone -- talk                                   # talk with it through the microphone: free, without a server or a number
npm run phone -- new my-business --like limpieza-arce   # its folder, with an example to change
npm run phone -- check my-business                      # what is missing, and whether each account answers. It only looks
npm run phone -- create my-business --dry-run           # what would be created in Retell
npm run phone -- create my-business                     # creates it, or changes the one that it made, and puts it on the number
npm run phone -- notice my-business                     # a test notice to each place
npm run phone -- usage my-business                      # calls, minutes and money of the month
```

`talk` gives this computer [an address for a while](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/) and makes an assistant of its own in Retell: it never touches the one that answers a phone. `voices` and `chats` find the voice and the number of a Telegram chat, and `try` is a call by writing, with a real model and the same instructions as the phone: it shows what would arrive days later, and sends nothing. With `--es` they speak Spanish.

With Docker Compose they are `docker compose run --rm phone check my-business`.

After changing the file: `check`, `create`, and start the server again. `create` works on a draft and then publishes it, so a call that is going on does not notice.

## What it resists

[The attacks](../apps/server/test/phone-attacks.test.ts) take the model of the platform as already convinced: it asks for whatever the attacker wants.

- **The data of other people:** two details of the visit are needed, the number that calls is not one of them, and trying codes is stopped.
- **Doing something without a yes:** the code looks for it in what the caller said after hearing the whole question. One call books three visits at most.
- **Passing a call:** only to the phones of the file. The model cannot write a number.
- **Orders for the team:** what a stranger says arrives between quotes, in one paragraph, and an address of the web cannot be opened. In the sheet, a formula is text.
- **Texts to strangers:** only the first name goes in them, never what somebody says, and only to phones of the country of the business. 200 a day at most, and never from nine at night to eight in the morning.
- **Spending the minutes of a business:** a call has a longest time, a number has calls for each hour, and the month has a limit that also counts the calls that are going on.
- **The doors:** each request is signed for that moment. The same one twice is one.

## Who is told when something fails

The team is told of its calls, also of who asked for something and hung up before leaving a message. When a place stops getting the notices, the other places are told. Whoever runs the server is told of what failed for good, by Telegram, with `OPERATOR_TELEGRAM_BOT_TOKEN` and `OPERATOR_TELEGRAM_CHAT_ID`. Without them, it is only in the log ([runbook](runbook.md)).

## To check with a real account

Talk to it first [from your computer](phone-setup.md#first-free-from-your-computer), for free. Then make one call of each kind before the phone of a customer is passed here:

- That each request of a tool brings what was said until then. Without it nothing is booked ([voice](voice.md#retell-and-vapi)).
- That Retell already says what a call cost when it ends. If not, the money of the month is counted with `usdPerMinute`.
- That the number passes its calls to a person when the limit is reached, and stops doing it: put a limit of 1 minute and call twice.
- That the calendar and the sheet can be written, and not only read.
- That the texts arrive: to phones of the United States, Twilio [blocks them](https://www.twilio.com/docs/api/errors/30034) until the number is [registered](https://www.twilio.com/docs/messaging/compliance/a2p-10dlc).
- That the templates of WhatsApp have the same number of values as [the ones here](phone-setup.md#whatsapp).

## What is not done

- With Vapi, the assistant is created by hand from a file that `create` writes, and there is no limit for the month.
- The assistant does not answer texts: what a customer writes reaches the team.
- An answer to a WhatsApp text arrives at that number, and only the panel reads it, when it is [connected](channels.md).
- The model of the platform can say something false. The notice says it afterwards, as something to look at.
- Whether a business may record, or write to somebody, changes with the place. Ask a lawyer.

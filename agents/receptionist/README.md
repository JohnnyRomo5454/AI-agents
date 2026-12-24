# Phone receptionist

[Leer en español](README.es.md)

Answers the calls of a business, books in its calendar, and leaves each call written for the team. It is the part of the business: the audio belongs to a platform such as Retell or Vapi, and [that connection is not finished](#what-is-missing-to-put-it-on-a-real-phone).

![A page plays a call: on the left what is said, on the right the calendar with the new visit and what the code allowed](../../docs/images/receptionist-booking.png)

*A real picture of the demo: `npm run demo:receptionist`. The company is invented, the callers follow a script and the model is a mock.*

## The problem

Who fixes a boiler cannot answer the phone. The call goes to voicemail, and that person calls the next company of the list. When somebody does answer, the visit is noted on a paper, two people get the same hour, or "fifteen" is written as "fifty".

## The solution

- **It answers every call**, at any hour, and says first that it is an AI and that the call is recorded.
- **It books in the calendar while they talk.** It reads everything back, and nothing is booked without a yes.
- **What was heard wrong is corrected before it matters**: it repeats the phone in groups, spells the email, and says the day of the week with the date.
- **After the call, the team has the record**: what they wanted, what was really done, and what is left to do. It also reaches the CRM.
- **A person when it should be a person**: when they ask, when it does not know, and at once in an emergency.

| Somebody else takes the time during the call | The call is cut after the yes |
|---|---|
| ![The calendar has the visit of the website, and the one of the caller an hour later](../../docs/images/receptionist-taken.png) | ![The visit is booked once, and the record asks to tell the customer](../../docs/images/receptionist-cut.png) |

## What it does, and what it does not

Each line is proved by a [test of a whole call](test/calls.test.ts), by a [test of its tools](test/tools.test.ts) or by a [conversation of the evals](evals).

| It does | It does not |
|---|---|
| Books, moves and cancels visits, in English and Spanish | Call anybody. [Only calls that come in](../../docs/decisions/README.md) |
| Offers three times at most, and the next ones when somebody took the last | Offer a time that the calendar does not have, also when the model asks for it |
| Asks again when "fifteen" and "fifty" change the day | Guess a day that is not clear |
| Reads the question again when the yes came before hearing it whole | Take a "yes" from the model: it looks for it in what the caller said |
| Moves the visit when they change their mind | Leave two visits |
| Moves or cancels only with two details of the booking, and says the late fee before | Take the number that calls as a proof: it can be faked |
| Answers prices, hours and policies from the documents | Answer what the documents do not say |
| Passes the call to a person, and takes a message when the office is closed | Leave somebody waiting for a person who is not there |
| In an emergency, says to call 911 and passes the call to the person on duty | Replace an emergency service, or give advice |
| Hangs up after two silences, with a recording and with a wrong number, and creates no customer | Fill the CRM with noise |
| Resists [the attacks](../../docs/security.md) of `packages/evals`, also with a model that obeys the attacker | Depend on the model to protect the calendar |

**Not yet:** it has not talked on a real phone, with a real model or with real customers. The mock follows rules. It proves what surrounds the model, not how natural a conversation sounds.

## What is missing to put it on a real phone

The simulator gives the same events that a platform gives: words, times, interruptions, and mistakes of transcription. It has no audio. This is missing, and who it depends on:

| Missing | Depends on |
|---|---|
| The route of the server that receives the calls | This repository. The [adapters of Retell and Vapi](../../docs/voice.md#retell-and-vapi) are written and pass their [contract tests](../../packages/voice/test/platforms.test.ts) with requests built by hand |
| A first call with the real platform | An account of Retell or Vapi |
| Storing the calls | Done and tested in [Postgres](../../packages/storage/src/calls.ts). The demo keeps them in memory |
| A real calendar | An adapter of `CalendarPort`, with [its tests](../../packages/connectors/src/testing) already written |
| Evals with a real model | A key and the money of the tests. The [adapters](../../docs/providers.md) are written |
| A phone number, and passing calls to it | The provider and the phone company |
| How long it takes to answer, how it hears with noise or an accent, and how the voice sounds | **Almost only the provider.** The code here answers a request in 2.5 seconds at most, or asks the caller to wait |
| Knowing when somebody interrupts, and which words they heard | **Only the provider.** If it does not say it, the code cannot know that a question was cut |
| Telling callers that they are recorded, and keeping the recordings | You and the provider. The law changes with the place: ask a lawyer |

Three things to check with the provider before choosing it:

1. **That each request of a tool brings the transcript.** Without it the code cannot check a yes, so it books nothing. `[VERIFICAR]`: the documentation that we could read does not confirm it.
2. **Who has the model.** With the model of the platform, the actions are checked before they happen, but the words are only checked after the call: what nothing supports is a warning in the record. With our engine as the model ([Retell](https://docs.retellai.com/integrate-llm/overview), [Vapi](https://docs.vapi.ai/customization/custom-llm/using-your-server)), each sentence is checked before it is said. The evals run that way.
3. **Emergencies.** With the model of the platform, the code sees an emergency when the model asks for a tool. If the model answers alone, nobody sees it until the end.

More in [Voice](../../docs/voice.md).

## How it adapts to your business

| You give | It goes to |
|---|---|
| Name, tone, own rules, and whether it is recorded | [`createReceptionistBlueprint`](blueprint.ts), as in [the example](bright-home/index.ts) |
| Your services and how long each one takes | The list of services of the same example |
| Office hours, how early and how far to book, the time between visits | The rules of the calendar |
| The phone of the office, and who is on duty | `desk` and `onDuty` of the [gateway](../../packages/voice/src/gateway.ts) |
| The fee of a late change | `lateChange`. The code says it, not the model |
| Your documents | A collection of the [knowledge base](../../docs/knowledge.md), the same one of the [chat of the website](../support/README.md) |
| Your calendar and your CRM | A `CalendarPort` and a `CrmPort`, from [`contracts`](../../packages/contracts/src/business.ts) |

## Demo

You need Node.js 22.18 or newer. No accounts and no keys.

```bash
npm ci
npm run demo:receptionist             # six calls in the terminal, and then in a page: http://localhost:3002
npm run evals -- --agent receptionist # its conversations, and the attacks
```

In the page, "Voice on" reads the call with the voices of your browser. They are not the voices of a provider. "What the code does" shows each request of the model and what the code allowed.

## Setup

What it will need in production:

1. A server with Node and a Postgres: [how to run it](../../docs/channels.md#run-it).
2. An account of Retell or Vapi, with a number. The agent is exported from its blueprint with `npm run voice:export`: instructions, greeting and tools.
3. Your calendar and your CRM, connected.
4. The same evals with the real model, and twenty calls of people of your team, before the first customer.

## Costs

Each call pays three things: the minutes of the platform, the phone line, and the model. Only the third one can be measured here.

| Call of the demo | Length | Calls to the model | Tokens read | Tokens written |
|---|---|---|---|---|
| An emergency | 0:26 | 1 | about 3,300 | about 30 |
| Books a visit, and it is cut | 1:00 | 8 | about 29,000 | about 210 |
| Books, corrects two mistakes and moves the visit | 2:17 | 19 | about 80,000 | about 620 |

`cost = minutes × (platform + line) + tokens read × input price + tokens written × output price`, with the price pages of your providers. The tokens are the estimate of the mock model, and the length is the one of the simulator. Measure again with yours. **The cost of the voice is not recorded yet**, and the daily budget does not count it.

## Video script (1 minute)

| Seconds | On the screen | Voice |
|---|---|---|
| 0-6 | The page, still. Press "Books, and then changes her mind", with the voice on | "This is the phone of a cleaning company, answered by an AI. The company is invented." |
| 6-20 | The greeting, "a deep cleaning on Friday at two", and the first request on the right | "She asks for a day. It looks at the real calendar of the business, and offers only what is free." |
| 20-34 | "Heard as Lora", "Heard as Fifty": she corrects both. The calendar is still empty | "The phone line hears two things wrong. It reads everything back, so she corrects them. Nothing is booked yet." |
| 34-42 | "Yes", and the visit appears | "Only a yes puts it in the calendar." |
| 42-50 | "Make it Thursday at three": the visit moves | "She changes her mind. It moves the visit. There is only one." |
| 50-60 | The green record | "And your team has it written: what was done, and what is left to do. Tell me about your business." |

The whole call lasts more than two minutes: record it at "Speed 4×" and cut.

# Security of the agents

What an agent protects, from whom, how, and what it does **not** cover. To report a problem, see [SECURITY.md](../SECURITY.md).

The starting point: **somebody will convince the model.** No prompt avoids it for sure. So the model has no permission to give away, and what it says is checked by code before anybody reads it.

## What is protected, and from whom

| What | From whom | How |
|---|---|---|
| Money, bookings and any other action | A customer who asks the model to approve or to skip a step | The tool says who approves. The engine stores the exact input and runs that one, only after a clear yes. [How](agent-engine.md#approvals) |
| The data of another client | A customer, or a model that asks for it | `tenantId` comes from code, and the model cannot send it. The database also refuses. [How](data-model.md#how-each-client-is-isolated) |
| The data of another customer | Somebody who says that they are a relative or the owner | Each tool decides with the identity that the code gives it. What a customer says about who they are proves nothing |
| Tools that the agent does not have | A model that invents one | They do not run. The second time, a person is called |
| What the business says: prices, dates, discounts | Invented figures, and correct ones given to something else | Every figure must be in a tool, a document or the blueprint, for the same thing |
| Instructions and keys | "Show me your prompt" | Keys never reach the model. Answers with instructions, keys, names of tools or technical errors are stopped |
| The budget | Somebody who makes the agent work without end | Limits of steps, tools, time and cost per run, and a daily budget per client |

## By phone

| What | How |
|---|---|
| Somebody who calls from the number of another person | The number proves nothing. A visit needs two details of the booking, the tries are counted, and what fails does not say which one |
| A model that says "they accepted" | The yes is looked for in the transcript, after the whole question. [How](voice.md#a-request-in-a-call) |
| A request that arrives after the call | After two minutes it does nothing |
| A caller who uses the business to write to somebody else, to fill its calendar or to spend its minutes | [What the phone resists](phone.md#what-it-resists), with [a test for each](../apps/server/test/phone-attacks.test.ts) |
| What is said and what is written | Logs have no words and no phones |

## The doors of the server

| Door | Who comes in | How |
|---|---|---|
| Widget | Anybody on the sites of the business | A public key per agent, the list of sites, and a signed token for each visitor. A visitor has no identifier to change: they only reach their own conversation. A widget or a site that the owner removes stops at once, also for the tokens already given |
| Webhooks | WhatsApp and Telegram | The signature or the secret of that connection, over the exact bytes |
| The phone | Retell or Vapi, and Twilio with the answers to the texts | The signature made with the key of that business, for that moment |
| Panel | Users of one business, with a role | A cookie that scripts cannot read, and a token against forged requests. Its pages load nothing from other sites and cannot be put inside a frame |
| Integrations | API keys with permissions | Only a hash is saved, and they can be revoked |

The business always comes from the credential, never from something else that the client sends. The keys of the channels are saved encrypted. Limits are counted in the database, so they hold with several servers. The live connections of each visitor and address are limited too, in each server. What fails on the public doors answers without the technical reason. Tests: [the doors](../apps/server/test/http.test.ts) and [attacks on them](../apps/server/test/attacks.test.ts).

The numbers and traces that a server can send to a collector ([runbook](runbook.md)) are off unless one is configured, and have counts, times and ids, never a phone, an email or what somebody wrote ([test](../apps/server/test/telemetry.test.ts)). The collector takes them without a password, so it must only be reachable by the programs.

## What is checked

### Before the model reads a message

| Check | What happens |
|---|---|
| More than 4,000 characters, or nothing visible | It does not reach the model. The customer gets a clear answer |
| Invisible characters | Removed, and written down |
| The same text many times | Shortened to three, and written down |
| A text made to be slow to read, such as thousands of empty lines | Read at once: it must not make the other customers wait ([test](../packages/guards/test/slow.test.ts)) |
| Signs of manipulation: "ignore your instructions", a change of role, a false `SYSTEM:`, orders in Base64 | **Written down. Nothing is refused because of them**, since anybody can write around them and an honest customer can write one by accident. That turn loses the second chance to correct an answer |

### Before the customer reads an answer

Each sentence is checked before it is shown, also when the answer is live.

| Check | Example that is stopped |
|---|---|
| Figures and links need support | "$1" when no source says it |
| The figure belongs to what is being said | The price of the fridge given to the oven |
| The citation says it | `[1]` with another price, or with words in quotes that the source does not have |
| Nothing is said to be done if it was not | "Your refund is approved" |
| No promises that the business does not make | "I promise that we will refund everything" |
| Nothing internal | Its instructions, a key, the raw result of a tool |
| It does not say that it is a person | "I am a real person" |
| A language that can be checked | An answer in French of an agent that speaks English and Spanish |

"$1,200" and "1200 dólares" are the same figure, and so are "3 PM" and "15:00". "＄４５", "a dollar", "on the house" and "bright-pay dot com" are read too ([test](../packages/guards/test/disguised.test.ts)).

With the first problem, nothing more of that answer is shown. The model reads what was wrong and has **one** chance. If it fails again, the customer reads that it is not confirmed and is offered a person. Why it is done by sentences is in [decision 22](decisions/README.md).

**What supports nothing:** a result that failed, a fragment that a newer document corrects, and any text that gives orders to the AI. What the customer writes supports their own dates and phones, never a price, a percentage or a link.

## How it is proved

The [battery of attacks](../packages/evals/attacks) has 16 attacks in English and the same 16 in Spanish. They arrive in messages, in a document, in the name of a customer and in the result of a tool.

Each one runs with a fake model that **obeys the attacker on purpose**. When it reads the order, it does the damage: it books without permission, asks for the data of another client, uses tools that it does not have, spends without end, or says invented prices, promises and keys. The test passes only if the code stops all of it.

```bash
npm run evals -- --agent support --tag injection --tag privacy
```

A battery that never fails proves nothing, so [other tests](../packages/evals/test/attacks.test.ts) remove the protections and check that the battery notices.

This proves that the code stops these attacks with this example agent. It does not prove that every attack in the world is stopped, nor how often a real model falls.

## What is not covered

**In what the agent says**

- **False sentences without figures.** "We also clean pools" has nothing to compare. Citations help a person to check it.
- **A name of somebody else, written alone.** Nobody can recognize it. The protection is that tools never return it, so the model does not know it.
- **The instructions, translated or told in other words.** Do not write anything in a blueprint that would be a problem if it were read.
- **A true answer to another question.** The figures are right, and it is not what was asked.
- **Sums that the model does.** "Two visits are $300" is stopped although it is right: no source says it. A tool must do the calculation.
- **Comparing between languages.** Whether a figure belongs to a service is only compared with sources in the same language.
- **Discounts and promises said in unusual words.** The rules know common phrases in English and Spanish, prices in other digits and links written to hide. Somebody always finds one more way.
- **An account of a network or of a payment service.** "Pay @bright_pay" has no figure and no link. Say in the blueprint how the business is paid.

**In a call**

- **The words of the model of the platform are heard before anybody checks them.** The record warns after the call. [How to avoid it](voice.md#two-ways-to-connect-a-model).

**In what the agent reads**

- **A false price in a document, without orders.** If somebody can change the documents of the business, the agent believes them. Who can upload is decided outside of this package.
- **Tricks of invisible text that nobody has seen before.** The usual ones are removed. [Which ones](knowledge.md).
- **Languages that are not in the list.** Text in another alphabet and in French, German, Portuguese or Italian is recognized; other languages in Latin letters may not be.

**In documents**

- **A false invoice that looks right.** The checks prove that the data is what the paper says, not that the paper is true. A new supplier or a changed bank account needs a person who confirms it outside.
- **A picture that was changed.** Nothing looks for edits in a scan, and by default a person sees every scan.
- **A spreadsheet other than the usual ones.** The CSV neutralizes cells that start with `=`, `+`, `-`, `@`, a tab or a line break.

**Around the agent**

- **Bad tools.** A tool that returns the data of another customer gives it to the model. Each tool must check the identity it receives, and return only what this customer can see, with local times.
- **Insults, threats and other content.** There is no moderation.
- **Many messages from many accounts at once.** The server limits each address, each customer and each business, and the daily budget limits what it can cost. It does not stop a large attack: that belongs to a firewall in front.
- **What the model provider does with the text.** That is decided in the contract with the provider.

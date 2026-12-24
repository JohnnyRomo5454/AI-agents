# AI Agents for Business — by Johnny Romo

[![CI](https://github.com/JohnnyRomo5454/AI-agents/actions/workflows/ci.yml/badge.svg)](https://github.com/JohnnyRomo5454/AI-agents/actions/workflows/ci.yml)

Three AI agents on one engine, designed to answer from the documents of a business, act only within its rules, and call a person when they should.

> 🇪🇸 Agentes de IA para empresas: atienden la web, contestan el teléfono y leen documentos. Todo se puede probar sin cuentas ni llaves.

**[Call the live demo](https://johnnyromo5454.github.io/agents/)** ([en español](https://johnnyromo5454.github.io/agents/#es)). Call an invented business, write to it, or give it an invoice with a mistake. That page follows a small set of fixed rules in your browser: it shows how the agents behave, and does not run the code below.

| Agent | What it does | Status |
|---|---|---|
| [**Website support**](agents/support/README.md) | Answers customers from the documents of the business, with the source of each answer | ✅ Works in the demo, with a mock model |
| [**Phone receptionist**](agents/receptionist/README.md) | Answers calls, books, moves and cancels visits, takes messages, and leaves each call written | ✅ Works in a simulator, with a mock model. [Not on a real phone yet](agents/receptionist/README.md#what-is-missing-to-put-it-on-a-real-phone) |
| [**Document reader**](agents/document-reader/README.md) | Turns invoices, orders, forms and contracts into checked data, and asks a person when in doubt | ✅ Works in the demo, with a mock model. [Not tried with real scans](agents/document-reader/README.md#what-it-does-and-what-it-does-not) |

[![The chat of an invented company gives a price, and shows the document where it is](docs/images/support-desktop.png)](agents/support/README.md)

[![A call is played: what is said, the calendar with the visit that was booked, and what the code allowed](docs/images/receptionist-booking.png)](agents/receptionist/README.md)

[![The panel of the business: conversations, how many the assistant resolved, what waits for a person, and the cost](docs/images/panel-home.png)](apps/panel/README.md)

**[The panel](apps/panel/README.md)** is where the business sees what the agents did, takes over a conversation, approves an action, reviews a document and publishes a change to an assistant.

🚧 **In construction.** The first agent works from the website to the database, the second one with calls that are simulated, and the third one with invented documents. Claude, OpenAI, Gemini, Retell and Vapi have their adapters, [not yet run against the real services](docs/providers.md), and there is no sign-up for a new business.

## Try it (no accounts, no keys)

You need Node.js 22.18 or newer.

```bash
git clone https://github.com/JohnnyRomo5454/AI-agents.git
cd AI-agents
npm ci
npm run demo:panel          # the panel of two invented businesses with a month of activity, on http://localhost:3000/panel/
npm run demo:support        # a website with its assistant, on http://localhost:3001
npm run demo:receptionist   # six phone calls that you can see and hear, on http://localhost:3002
npm run demo:documents      # 40 invented documents go in; data, warnings and what waits come out
npm run demo:connected      # a chat, a call and an invoice end in a CRM, a calendar and a spreadsheet (all stand-ins)
npm run demo:all            # one day: a question, a call that books, an invoice to approve, and all of it in the panel
```

`npm run demo` shows the rest in the terminal, piece by piece.

## Talk to it without the website

```bash
npm run dev      # server and worker on http://localhost:3000, with the same invented company
```

In another terminal:

```bash
TOKEN=$(curl -s http://localhost:3000/v1/widget/session -H 'origin: http://localhost:3000' \
  -d '{"key":"wk.YnJpZ2h0LWhvbWU.demo"}' | node -pe 'JSON.parse(require("fs").readFileSync(0)).token')

curl -s http://localhost:3000/v1/widget/messages -H "authorization: Bearer $TOKEN" \
  -d '{"id":"m1","text":"How much is the oven cleaning?"}'

curl -N http://localhost:3000/v1/widget/events -H "authorization: Bearer $TOKEN"   # the answer arrives here
```

`npm run demo:channels` shows one person writing by the website, by a fake WhatsApp and by a fake Telegram, a booking confirmed with a button, and a person of the team taking over.

`npm run demo:engine` shows a customer who asks for free times, books a visit, changes the time instead of confirming, confirms, and asks for a person. You see each event: the tools, the approval, the cost and the handoff. Everything is saved in a Postgres that runs inside Node, with nothing to install.

`npm run demo:knowledge` loads 15 documents of that company in 7 formats and answers with the source of each answer. Some are traps: an old price, two policies that contradict each other, and a page with hidden instructions for the AI.

`npm run demo:storage` puts two clients in one database, takes down a worker halfway through a job, and deletes everything about a person.

`npm run demo:evals` attacks an example agent. Each attack also runs with a fake model that **obeys the attacker on purpose**, and the code has to stop the damage. It leaves a page with each conversation, what was expected and what happened.

The mock model follows rules. It proves that the code around it works, not how well a real model answers.

## How it is built

- **The model proposes, the code decides.** Permissions, approvals and limits live in code, never in a prompt.
- **Nothing happens twice.** Two "yes" at once, a repeated delivery or a process that dies halfway do not book the same visit again. [How it works](docs/agent-engine.md#an-external-action-never-happens-twice), with [a test for each path](packages/agent-engine/test/approvals.test.ts).
- **Sources cannot be invented.** The model cites by number, and the code turns it into the document, the page and the exact words, or removes it when no search gave it. Without a good enough result, the agent is told to say that it does not know. [How it works](docs/knowledge.md), with [tests](packages/knowledge/test/agent.test.ts).
- **What it says is checked before anybody reads it.** A price must come from a document or a tool, and belong to what is being said. If not, the customer gets an honest "I don't have that confirmed". [What is checked, and what is not](docs/security.md), with [tests](packages/guards/test/output.test.ts).
- **It is tested with a model that falls.** Convincing the model is not enough to get a refund, the data of another client or an invented discount. [The attacks](docs/security.md#how-it-is-proved), with [their tests](packages/evals/test/attacks.test.ts).
- **A message can arrive five times, and it is answered once.** A send that fails is tried again without paying the model again, and when a person takes a conversation the agent stops, also in the middle of an answer. [How it works](docs/channels.md), with [tests](apps/server/test/flow.test.ts).
- **A yes on the phone is a yes.** The code looks for it in what the caller said, after hearing the whole question. If the call is cut, the line hears something else, or two people want the last hour, there is one booking or none. [How it works](docs/voice.md), with [whole calls as tests](agents/receptionist/test/calls.test.ts).
- **The chat loses nothing and repeats nothing.** Two tabs, a server that falls in the middle of an answer, a page with hostile styles, a strict security policy: [each one is tried in a real browser](apps/demo-site/test/hard.browser.test.ts).
- **A value of a document needs its evidence.** The model says where it read each one, and code checks that those words are on the page, have the value and belong to that field. In doubt, a person. [How it is measured](agents/document-reader/README.md#how-it-is-measured).
- **Each client sees only its own data.** The database itself enforces it, and [a test](packages/storage/test/isolation.test.ts) tries to cross the line through every method. [How it works](docs/data-model.md#how-each-client-is-isolated).
- **It holds when things break.** A worker that is killed, a database that goes away, a full disk and a new version in the middle of conversations lose no message and book nothing twice, with [a test for each](apps/server/test/failures.postgres.test.ts) and [for the smaller ones](apps/server/test/failures.test.ts).
- **An agent is configuration.** A new client is a row, and a new provider is one adapter that passes the [contract tests](packages/models/src/testing/model-contract.ts).
- **Layers that cannot get tangled.** `contracts ← core ← packages ← agents ← apps`, and [the linter fails](tools/eslint/dependency-rule.ts) when an import breaks the order.

| Read | To know |
|---|---|
| [Architecture](docs/architecture.md) | The pieces, the life of a message, and what happens when it grows |
| [Decisions](docs/decisions/README.md) | Why it is built this way, and what each choice costs |
| [Agent engine](docs/agent-engine.md) | The loop, the approvals, the limits, and how to create a tool |
| [The website support agent](agents/support/README.md) | What it does and does not do, how it adapts to a business, and what it costs |
| [The phone receptionist](agents/receptionist/README.md) | The same for the phone, and what is missing to put it on a real line |
| [Voice](docs/voice.md) | How a call becomes a booking, and how to add a platform |
| [The document reader](agents/document-reader/README.md) | What it checks, how it is measured, and what it costs |
| [Add a type of document](docs/new-document-type.md) | One file of data, without touching the process |
| [The panel](apps/panel/README.md) | Its screens, what is proved about them, and what is not there |
| [The widget](apps/widget/README.md) | The line for a website, its options, and what happens when something fails |
| [Create an agent](docs/new-agent.md) | The structure of every agent, and `npm run new:agent` |
| [Channels and the server](docs/channels.md) | The life of a message, human attention, how to connect WhatsApp and Telegram, and how to add a channel |
| [Knowledge](docs/knowledge.md) | How documents are read and searched, how to add a format, and how to adjust it for a client |
| [Data model](docs/data-model.md) | The tables, how clients are kept apart, the job queue, and how data is deleted |
| [Models](packages/models/README.md) | The mock model, its limits, and how to add a provider |
| [Providers](docs/providers.md) | Claude, OpenAI and Gemini compared, how to change one, and what a month costs |
| [Install it](docs/deploy.md) | A server of your own or a managed service, with copies, restoring them, new versions and going back |
| [Runbook](docs/runbook.md) | What is watched, and what to do with each alert |
| [Load](docs/load.md) | How many conversations one machine held, and where it stops first |
| [Security of the agents](docs/security.md) | What is protected, from whom, how, and what is not covered |
| [Evaluations](docs/evals.md) | How to write a case in 5 minutes, and how CI notices that an agent got worse |
| [Reporting a problem](SECURITY.md) | How to do it in private |

## Works with AI-automation

[AI-automation](https://github.com/JohnnyRomo5454/AI-automation) automates the processes of the CRM: leads, follow-up, payments and reports. This repository holds the agents that talk, answer the phone and read documents. The plan is to connect them through one port, `CrmPort`: an agent talks to a person, and the lead continues its way there. Each one also works alone.

## Development

```bash
npm run check                      # types, lint and tests
npm run knowledge:score            # 60 questions to the search, compared with the last result
npm run documents:score            # 40 documents with known answers: no error may pass without review
npm run evals -- --agent support   # conversations and attacks, compared with the last result
npm run test:browser               # the widget, the panel and the pages of the demos in a real Chromium
npm run new:agent <name>           # an agent that already works, to change it
npm run new:package <name>         # a new package with the right structure
```

The numbers of `knowledge:score` are of a **fake** vector model, which compares letters. They show when a change breaks the search, not how good it is with a real model.

TypeScript runs directly on Node, with no build step. Only what goes to a browser is built: `npm run build:widget` and `npm run build:panel`.

## Hire me

I build agents like these for your business, connected to your documents, your calendar and your CRM.

**[Contact me](https://johnnyromo5454.github.io/#hire)**

---

© 2026 Johnny Romo. All rights reserved. You can read and run this repository to evaluate my work; any other use needs permission. See [NOTICE.md](NOTICE.md).

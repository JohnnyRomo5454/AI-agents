# AI Agents for Business — by Johnny Romo

[![CI](https://github.com/JohnnyRomo5454/AI-agents/actions/workflows/ci.yml/badge.svg)](https://github.com/JohnnyRomo5454/AI-agents/actions/workflows/ci.yml)

**Three assistants that take work off a small business: one answers on the website, one answers the phone, one types in the documents.** When they do not know, they say so and call a person.

> 🇪🇸 Tres asistentes de IA para un negocio: uno atiende la web, otro contesta el teléfono y otro pasa documentos a datos. Cuando no saben, lo dicen y llaman a una persona.

**[Call the live demo](https://johnnyromo5454.github.io/agents/)** ([en español](https://johnnyromo5454.github.io/agents/#es)). Call an invented business, write to it, or give it an invoice with a mistake. That page follows a small set of fixed rules in your browser: it shows how the agents behave, and does not run the code below.

[![The chat on the website of an invented cleaning company gives a price, and shows the page of the document where it is](docs/images/support-desktop.png)](agents/support/README.md)

| Assistant | What it does for you | How far it has been tried |
|---|---|---|
| [**Website chat**](agents/support/README.md) | Answers your customers from your documents, and shows where each answer comes from | Complete in the demo, with a fake AI model |
| [**Phone receptionist**](agents/receptionist/README.md) | Takes messages, books visits while the caller is on the line, and tells the team by Telegram, email or WhatsApp | In simulated calls, with the server [ready for a number](docs/phone.md). [Not on a real phone yet](docs/phone.md#to-check-with-a-real-account) |
| [**Document reader**](agents/document-reader/README.md) | Turns invoices, orders, forms and contracts into data, and holds what is in doubt | With invented documents. [Not with real scans](agents/document-reader/README.md#what-it-does-and-what-it-does-not) |

These are **demonstration projects**: the companies and the data are invented, and there are no real customers yet. The AI model of the demos is a fake that follows rules. The adapters for Claude, OpenAI and Gemini are written and [have not been run against the real services](docs/providers.md).

## Demo (no accounts, no keys)

You need Node.js 22.18 or newer.

```bash
git clone https://github.com/JohnnyRomo5454/AI-agents.git
cd AI-agents
npm ci
npm run demo:all            # one day: a question, a call that books, an invoice to approve, and all of it in the panel
```

Each piece on its own:

```bash
npm run demo:panel          # the panel of two invented businesses with a month of activity, on http://localhost:3000/panel/
npm run demo:support        # a website with its assistant, on http://localhost:3001
npm run demo:receptionist   # six phone calls that you can see and hear, on http://localhost:3002
npm run demo:phone          # four calls to three businesses, and the notices, texts and reminders that they leave
npm run demo:documents      # 40 invented documents go in; data, warnings and what waits come out
npm run demo:connected      # a chat, a call and an invoice end in a CRM, a calendar and a spreadsheet (all stand-ins)
```

`npm run demo` shows the engine piece by piece in the terminal: approvals, search with sources, several clients in one database, and [attacks against an agent](docs/evals.md).

<details>
<summary>Talk to it without the website</summary>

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

</details>

## Architecture

One engine, many agents, many clients. A new agent is configuration, a new client is a row, a new provider is an adapter.

```mermaid
flowchart LR
  In["Website · WhatsApp · Telegram<br/>Phone · Files"] --> Server["Server and workers"]
  Server --> Engine["Engine<br/>tools · approvals · budgets · checks"]
  Engine --> Docs["Your documents<br/>with sources"]
  Engine --> Biz["Calendar · CRM<br/>Sheets · Accounting"]
  Engine --> Model["Claude · OpenAI · Gemini · fake"]
  Server --> DB[("Postgres<br/>each client apart")]
  Panel["Panel for your team"] --> Server
```

- **The model proposes, the code decides.** Permissions, approvals and limits live in code, never in a prompt.
- **Sources cannot be invented.** The code turns each citation into the document, the page and the words, or removes it.
- **A message can arrive five times, and it is answered once.** A booking is never made twice.
- **Each client sees only its own data**, enforced by the database itself.

| Read | To know |
|---|---|
| [Architecture](docs/architecture.md) | The pieces, the life of a message, and what happens when it grows |
| [Decisions](docs/decisions/README.md) | Why it is built this way, and what each choice costs |
| [Agent engine](docs/agent-engine.md) | The loop, the approvals, the limits, and how to create a tool |
| [Knowledge](docs/knowledge.md) · [Voice](docs/voice.md) · [Channels](docs/channels.md) | How documents are searched, how a call becomes a booking, how a message travels |
| [The phone of a business](docs/phone.md) | One file for each business, what a call leaves, and [how to turn it on step by step](docs/phone-setup.md) ([español](docs/phone-setup.es.md)) |
| [Connectors](docs/connectors.md) | Calendar, CRM, sheets, accounting, webhooks and MCP |
| [The panel](apps/panel/README.md) · [The widget](apps/widget/README.md) | What your team sees, and the one line that goes on your website |
| [Data model](docs/data-model.md) | The tables, how clients are kept apart, and how data is deleted |
| [Security](docs/security.md) · [Evaluations](docs/evals.md) | What it resists, what it does not, and how a change that makes it worse is noticed |
| [Models](packages/models/README.md) · [Providers](docs/providers.md) | The fake model, Claude, OpenAI and Gemini, and what a month costs |
| [Install](docs/deploy.md) · [Runbook](docs/runbook.md) · [Load](docs/load.md) | Running it on your server, what to watch, and what it held |
| [Client guide](docs/client-guide.md) ([español](docs/client-guide.es.md)) | What to ask, where each requirement goes, and going live |
| [Create an agent](docs/new-agent.md) · [Add a type of document](docs/new-document-type.md) | How to make it yours |
| [Reporting a problem](SECURITY.md) | How to do it in private |

## Quality you can check

Every number comes from a command of this repository or from a saved measure. Those about answers are of the fake model: they prove what surrounds the model, not how well a real one writes.

| What | Number | How to check it |
|---|---|---|
| Conversations of the website chat with the expected result, attacks included | 89 of 89 | `npm run evals -- --agent support` |
| Calls and conversations of the receptionist, attacks included | 64 of 64 | `npm run evals -- --agent receptionist` |
| Written attacks that every agent must stop, also with a model that obeys the attacker | 32 | [The attacks](docs/security.md#how-it-is-proved) |
| Invented documents, and how many were approved with something wrong | 40, and 0 | `npm run documents:score` |
| Simulated customers writing at once on one machine, and messages lost | 500, and 0 | [The measure](docs/load.md) |
| Size of the chat that goes on a website | Under 40 KB compressed | `npm run build:widget` |

And on every change [CI](.github/workflows/ci.yml) runs the types, the linter, the tests, the demos, a real browser, a real Postgres and the containers.

## Works with AI-automation

[AI-automation](https://github.com/JohnnyRomo5454/AI-automation) automates what comes after: leads, follow-up, payments and reports ([see its demo](https://johnnyromo5454.github.io/AI-automation/)). This repository holds the agents that talk, answer the phone and read documents. They connect by a signed webhook: [a small bridge](examples/crm-bridge/README.md) hands the lead of a chat to AI-automation, [tested end to end](examples/crm-bridge/test/joint.test.ts) with a fake CRM. Each one also works alone.

## Development

```bash
npm run check                      # types, lint and tests
npm run check:docs                 # every link and command of these documents exists
npm run knowledge:score            # 60 questions to the search, compared with the last result
npm run test:browser               # the widget, the panel, the page and the demos in a real Chromium
npm run new:agent <name>           # an agent that already works, to change it
npm run new:package <name>         # a new package with the right structure
```

TypeScript runs directly on Node, with no build step. Only what goes to a browser is built: `npm run build:widget` and `npm run build:panel`.

## Hire me

I build assistants like these for your business, connected to your documents, your calendar and your CRM.

**[Contact me](https://johnnyromo5454.github.io/#hire)**

---

© 2026 Johnny Romo. All rights reserved. You can read and run this repository to evaluate my work; any other use needs permission. See [NOTICE.md](NOTICE.md).

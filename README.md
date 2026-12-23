# AI Agents for Business — by Johnny Romo

[![CI](https://github.com/JohnnyRomo5454/AI-agents/actions/workflows/ci.yml/badge.svg)](https://github.com/JohnnyRomo5454/AI-agents/actions/workflows/ci.yml)

Three AI agents on one engine, designed to answer from the documents of a business, act only within its rules, and call a person when they should.

> 🇪🇸 Agentes de IA para empresas: atienden la web, contestan el teléfono y leen documentos. Todo se puede probar sin cuentas ni llaves.

| Agent | What it will do | Status |
|---|---|---|
| **Website support** | Answers customers from the documents of the business, with the source of each answer | 🔜 |
| **Phone receptionist** | Answers calls, books appointments and takes messages | 🔜 |
| **Document reader** | Turns invoices and forms into checked data, and asks a person when in doubt | 🔜 |

🚧 **In construction.** Today you can run the base that the agents will stand on: the contracts, the shared utilities, a mock model, and the automatic checks that keep them in order.

## Try it (no accounts, no keys)

You need Node.js 22.18 or newer.

```bash
git clone https://github.com/JohnnyRomo5454/AI-agents.git
cd AI-agents
npm ci
npm run demo
```

An invented cleaning company gets questions in English and Spanish. A mock model asks for the price list and the calendar, and answers with what they return. The demo also cuts a connection halfway, and shows how the logs hide keys, emails and phones.

The mock model follows rules. It proves that the code around it works, not how well a real model answers.

## How it is built

- **The model proposes, the code decides.** Permissions, money, identity and limits are designed to live in code, never in a prompt.
- **An agent is configuration.** A new client is a row, and a new provider is one adapter that passes the [contract tests](packages/models/src/testing/model-contract.ts).
- **Layers that cannot get tangled.** `contracts ← core ← packages ← agents ← apps`, and [the linter fails](tools/eslint/dependency-rule.ts) when an import breaks the order.

| Read | To know |
|---|---|
| [Architecture](docs/architecture.md) | The pieces, the life of a message, and what happens when it grows |
| [Decisions](docs/decisions/README.md) | Why it is built this way, and what each choice costs |
| [Models](packages/models/README.md) | The mock model, its limits, and how to add a provider |
| [Security](SECURITY.md) | How to report a problem |

## Works with AI-automation

[AI-automation](https://github.com/JohnnyRomo5454/AI-automation) automates the processes of the CRM: leads, follow-up, payments and reports. This repository holds the agents that talk, answer the phone and read documents. The plan is to connect them through one port, `CrmPort`: an agent talks to a person, and the lead continues its way there. Each one also works alone.

## Development

```bash
npm run check                 # types, lint and tests
npm run new:package <name>    # a new package with the right structure
```

TypeScript runs directly on Node, with no build step.

## Hire me

I build agents like these for your business, connected to your documents, your calendar and your CRM.

**Contact me on Upwork:** [UPWORK_LINK]

---

© 2026 Johnny Romo. All rights reserved. You can read and run this repository to evaluate my work; any other use needs permission. See [NOTICE.md](NOTICE.md).

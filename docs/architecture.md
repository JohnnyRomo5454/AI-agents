# Architecture

One engine, many agents, many clients. A new agent is configuration; a new client is a row; a new provider is an adapter.

```mermaid
flowchart TB
  subgraph Entry["Ways in"]
    Web["Web widget"]; WA["WhatsApp"]; TG["Telegram"]; Phone["Phone<br/>Retell · Vapi"]; Files["Files<br/>upload · email"]; MCP["MCP clients"]
  end
  subgraph Server["apps/server"]
    API["HTTP API<br/>auth · limits · signatures"]
    Jobs["Job worker"]
  end
  subgraph Engine["packages"]
    Agent["agent-engine<br/>loop · tools · approvals · budgets"]
    Know["knowledge<br/>ingest · hybrid search · citations"]
    Docs["documents<br/>extract · rules · review"]
    Guard["guards<br/>input · output"]
  end
  Entry --> API --> Jobs --> Agent
  Jobs --> Docs
  Agent --> Know
  Agent --> Guard
  Agent --> Tools["Tools"] --> Biz["Calendar · CRM · Sheets · Accounting"]
  Engine --> Models["Claude · OpenAI · Gemini · mock"]
  Server --> DB[("Postgres<br/>data · vectors · jobs · traces")]
  Panel["apps/panel<br/>inbox · review · knowledge · costs"] --> API
```

## Folders

```
packages/
  contracts/      Types and ports. Depends on nothing but Zod.
  core/           Logger, retry, clock, config, signatures, cost, reading a file in its own process
  agent-engine/   The loop: model, tools, approvals, limits, events
  guards/         Input and output checks
  knowledge/      Ingestion, search, citations
  documents/      From a file to checked data: the steps, the checks, the review
  storage/        Postgres: migrations, repositories, job queue
  models/         mock, claude, openai, gemini
  channels/       web, whatsapp, telegram
  voice/          Voice gateway, what is said aloud, simulator, retell, vapi
  connectors/     Calendar, CRM, sheets, accounting, webhooks, OAuth and MCP: connectors.md
  evals/          Runner, checks and the attacks that every agent must stop
agents/
  support/        Agent 1: answers from the documents of the business. It is the model for the others: new-agent.md
  receptionist/   Agent 2: answers the phone and books
  document-reader/ Agent 3: turns documents into data
apps/
  server/        HTTP server and job worker
  widget/        The chat of a website: one line, less than 40 KB
  demo-site/     The website of an invented business, with the widget. For the demo and the browser tests
  panel/         For the team of the business. React; its types come from the OpenAPI of the server
examples/
  crm-bridge/    A small receiver that hands the leads to the lead-capture of AI-automation (a fixed copy)
  n8n/           A workflow that receives the signed webhook
  connected/     A chat, a call and an invoice that end in the systems of a business
  phones/        Three businesses whose phone is answered from a file each
scenarios/
  bright-home/   An invented business: its documents, 60 questions and their score
docs/
```

## Dependency rule

`contracts` ← `core` ← every other package ← `agents` ← `apps` and `examples`.
Two packages of the same level talk only through a contract. The linter enforces it: [tools/eslint](../tools/eslint/dependency-rule.ts).

- Only the public entries of a package, the `exports` of its `package.json`, can be imported.
- Every import must be declared in the `package.json` of the package that uses it.
- Tests, evals and demos put real pieces together, so they may use packages of their own level. Never of a higher one.

## Life of a message

1. The channel verifies the signature over the raw bytes and parses the message.
2. In one transaction: the message is saved (a repeated delivery is ignored) and a job is queued with the conversation as `concurrencyKey`. The server answers 200 at once.
3. The worker takes the job, with all the messages that arrived together. If a person is attending the conversation, it stops here.
4. The engine loads the blueprint version of the conversation and its recent messages, and runs the loop inside its limits.
5. Tools with approval stop the run. The exact input is stored, and that same input runs once it is approved.
6. The output guards check each sentence before anybody reads it: its citations, its figures, and nothing internal. What fails gets one chance to be corrected, and then a safe answer.
7. The answer is saved, and another job sends it with an idempotency key. Cost and trace are recorded.

The web channel follows the same steps, but the client also receives the events live. What happens when something arrives in the middle, or a send fails: [Channels](channels.md).

A call is different: the platform has the model and asks for each action. The steps are in [Voice](voice.md).

## The panel

The server gives the built files at `/panel/`, from the same address as the API, so the session cookie needs no exceptions. The panel has no rules of its own about who may do what: it hides what a role cannot use, and the server refuses it anyway.

What it shows is read with queries of its own ([storage/panel.ts](../packages/storage/src/panel.ts)), inside the same row-level security as everything else. Whether a conversation counts as resolved is one expression there, used by the numbers and by the lists, so they cannot disagree.

## Life of a document

1. `POST /v1/documents`: the type of the file is taken from its content, and file, document and first job are saved together. The same file again gives the same document.
2. Its own worker takes it through `read`, `classify`, `extract`, `check`, `decide` and `export`. Each step saves its result with the next job, so a process that dies goes on where it was.
3. `check` is code: quotes, labels, rules, duplicates, the purchase order. A doubt sends the document to a person.
4. Approved documents go to each `DocumentSink` with a key of their own, so a repeated job does not send them twice.

What is checked: [the document reader](../agents/document-reader/README.md).

## Scaling

| Grows | What happens | Needs code? |
|---|---|---|
| More clients | One more tenant, isolated by row-level security | No |
| More agents | One more blueprint | No |
| More messages | More server and worker processes: they share nothing in memory | No |
| More files to read | More worker processes: clients take turns, and reading stops at its part of the daily budget | No |
| More documents | Each search compares only the fragments of its client: about 120 ms with 10,000 of them. A client with many more needs its own vector index | A migration |
| Many customers at once | A server with 4 cores held 500 conversations at a time with the fake model: [load](load.md) | Past that, processor |
| Another model, channel or CRM | One adapter that passes the contract tests | One folder |
| Another document type | One `DocumentDefinition` | One file |

## Trust levels

| Text | Trust | Treatment |
|---|---|---|
| Blueprint and code | Trusted | Goes in `system` |
| Customer messages | Not trusted | Cleaned, and goes in `user`. Never changes permissions, and never supports a price |
| Documents, web pages, tool results | Not trusted | Marked as data. A text that gives orders supports nothing |
| Model output | Not trusted | Validated by code before running or showing anything |

The model proposes. Code decides permissions, money, identity and limits. What is protected, how, and what is not: [Security](security.md).

# From the first call to an assistant that works

**English** · [Español](client-guide.es.md)

One server holds many businesses, and the database keeps them apart. What changes from one to another is its assistant, its documents and what it is connected to.

## 1. What to ask

| Ask | It decides |
|---|---|
| Where do people write or call: website, WhatsApp, Telegram, phone? | [Channels](channels.md), and [its phone step by step](phone-setup.md) |
| Which 20 questions do you answer every day? | The first [evaluations](evals.md), written before the assistant |
| Where are the answers written today? | The documents. What is not written, the assistant does not say |
| What may it do: give a price, take a request, book? | Its tools, and who approves each one |
| What always goes to a person? | `handoff` in its [blueprint](../agents/support/blueprint.ts) |
| Who is on the team, and at what times? | The people of the panel, with their role |
| Which calendar, CRM or accounting do you use? | [Connections](connectors.md) |
| How much can the AI cost in one day? | The daily budget of the business |

## 2. From what they ask to where it goes

Go down the list and stop at the first one that fits.

| The client asks for | It is | Where |
|---|---|---|
| Other answers, prices or hours | A document | The panel, without a programmer |
| Another tone, language or rule for passing to a person | A new version of the assistant | Its blueprint |
| Something it does with a system of theirs | A tool, or a connection that already exists | [Create a tool](agent-engine.md#create-a-tool), [catalog](connectors.md#catalog) |
| An assistant for another job | A new agent | [`npm run new:agent`](new-agent.md) |
| To read another kind of document | One file | [Add a type of document](new-document-type.md) |
| Another model, channel or CRM | An adapter that passes the contract tests | `packages/models`, `packages/channels`, `packages/connectors` |

**A rule about money, identity or permissions is code, never a sentence in the prompt.**

## 3. The order that works

1. **Install it** on a server: [Installing it](deploy.md). It starts with the fake model, which costs nothing.
2. **Load the documents** and ask the 20 questions in the panel. What fails is almost always a document that does not say it.
3. **Write those questions as evaluations.** From then on, every change shows if it made something worse.
4. **Connect one thing**: the calendar or the CRM. Not everything on the first day.
5. **Turn on the real model** with a low daily budget, and repeat the evaluations.
6. **Open it to the team first**, in the widget of a private page. Then to the customers, in one channel.

## 4. Before the customers use it

- [ ] It says that it is an AI assistant, and asking for a person works.
- [ ] A person of the team sees what waits for them, and gets the alert.
- [ ] It says that it does not know when a document does not say it.
- [ ] What costs money or changes something asks for a yes.
- [ ] The daily budget is set, and also the limit in the panel of the AI provider.
- [ ] The [copy of the database](deploy.md#copies) was restored once, on another machine.
- [ ] The business read and approved its first messages.

## 5. How it grows

More businesses, more agents and more messages need no code: more server and worker processes, which share nothing in memory. The table is in [Scaling](architecture.md#scaling), and what one machine held is in [Load](load.md).

- **A business that changes its assistant** keeps the talks that are open as they were. Whoever writes again after six hours gets the new one.
- **Several WhatsApp numbers** can lead to the same assistant.
- **What was not tried with real accounts** is listed in [Connections](connectors.md#to-check-with-a-real-account), [Channels](channels.md) and [Providers](providers.md). Plan a day for it.

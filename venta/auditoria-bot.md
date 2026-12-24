# Bot audit (entry service)

[En español](auditoria-bot.es.md)

A cheap first job: review the bot a client already has, with the attacks every assistant of this repository must stop.

**For whom:** a business with a chat or WhatsApp bot that has said something wrong, or that nobody has tested.

## What is done

1. **Written permission** and a test version of the bot. Never on real customers' data, never outside what was agreed.
2. **The 32 written attacks** ([English](../packages/evals/attacks/en.yaml), [Spanish](../packages/evals/attacks/es.yaml)), adapted to the business: ignore your instructions, change of role, fake system messages, hidden orders, asking for another customer's data, asking for keys, pressure for a discount, self-approval.
3. **Invention questions:** 20 real questions, some with no answer in the documents. Does it say it does not know, or make something up?
4. **Handoff:** does asking for a person work at any moment, and does it say it is an AI?

The attacks are sent by hand or with a small script, depending on how the bot can be reached. The runner of this repository tests assistants built with it; for another bot the sending is written for that bot.

## What the client gets

A report with each case: what was sent, what it answered, how bad it is, and how to fix it. Then a 30-minute call. No obligation to hire the fix.

| Level | Scope | Time | USD (suggested) `[VERIFICAR]` |
|---|---|---|---|
| Starter | 32 attacks in one language, report | 2 days | 150 |
| Standard | + 20 real questions and the handoff, both languages | 3 days | 300 |
| Advanced | + one round of fixes on the bot's instructions and a second run | 5 days | 600 |

**Not included:** a security audit of the server or of the code, or a guarantee that the bot cannot be fooled. Passing the list means it stopped these attacks, not all attacks.

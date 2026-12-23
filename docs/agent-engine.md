# The agent engine

`packages/agent-engine` is the loop that every agent runs on. An agent is an `AgentBlueprint`: configuration. The engine knows nothing about model providers, channels or databases. It receives all of them.

```mermaid
flowchart TB
  In["Message of the customer<br/>or decision of the staff"] --> Pre{"Solved by code?"}
  Pre -- "asks for a person,<br/>sensitive topic" --> Hand["Handoff<br/>with a summary"]
  Pre -- "a clear yes to what<br/>was waiting" --> Exact["Run the stored input,<br/>exactly"]
  Pre -- "anything else" --> Limits
  Exact --> Limits{"Steps, cost, time and<br/>daily budget left?"}
  Limits -- no --> Stop["Polite message,<br/>offers a person"]
  Limits -- yes --> Model["Model"]
  Model -- "text only" --> End["Finished"]
  Model -- "tool calls" --> Check{"In the blueprint?<br/>Valid input? A loop?"}
  Check -- no --> Error["The model reads the error.<br/>Second time: a person"] --> Limits
  Check -- "needs approval" --> Wait["Store the validated input<br/>and stop"]
  Check -- yes --> Run["Run the tool"]
  Run -- "result" --> Limits
  Run -- "external, and nobody<br/>knows how it ended" --> Hand
```

Every run ends with one `finished` event. The text events joined are exactly its final text.

## Create a tool

```ts
const cancelVisit = defineTool({
  name: "cancel_visit",
  description: "Cancels a visit. Use it only with a code that the customer gave.",
  input: z.object({ code: z.string().regex(/^BH-\d+$/) }),
  effect: "external",
  approval: "customer",
  describe: ({ code }, language) => (language === "es" ? `cancelar la visita ${code}` : `cancel the visit ${code}`),
  run: ({ code }, { tenantId, idempotencyKey }) => calendar.cancel(tenantId, code, idempotencyKey),
});
```

Add it to the `ToolRegistry`, and its name to the `tools` of the blueprint. The registry checks it when the program starts.

- `effect` decides how it runs. `read` tools run at the same time. `write` and `external` run one by one, in order.
- Throw `AppError("conflict")`, `"invalid_input"`, `"not_found"` and the like only when **nothing was done**. In an `external` tool, a timeout or any other error means that nobody knows, and the conversation goes to a person.
- Pass `idempotencyKey` to the other system.
- `collections` and `customerMessages` say what this agent may read and what the customer wrote. They come from code, so the model cannot change them.

## Approvals

The model proposes and stops. The engine stores the input already validated, and writes the question itself with `describe`, so the customer always reads the real details.

| The customer says | What happens |
|---|---|
| "yes", "sí dale", 👍 | Runs the stored input. The model is not asked again |
| "no", "mejor no" | Nothing runs |
| "yes, but at 5", "yes please cancel", "ok?" | It is not an approval. The pending one is cancelled and the model reads the message |
| "yes", written before the question | It does not count |

Only the customer confirms what is theirs, and only the staff approves what is theirs, through `engine.decide`. One approval waits at a time.

## An external action never happens twice

Before an external action, the engine writes it in the `ActionLedger`. After it, the engine writes how it ended.

| What goes wrong | What the engine does |
|---|---|
| Two "yes" at the same time | `ApprovalStore.take` gives the approval to only one |
| The model asks again for the same thing | Gives back the first result |
| The process dies after the action, and the job runs again with the same `runId` | Reads the result from the ledger and goes on |
| The process dies during the action, or it times out, or the run is cancelled | Does not repeat it. A person checks |
| The job runs again and the model uses other words | Does not run it. A person checks |

It depends on one thing: **the same request must always come with the same `runId`**.

Approvals, ledger and budget are saved in Postgres by [`packages/storage`](data-model.md). The versions in memory are for tests, and both pass the same [contract tests](../packages/agent-engine/src/testing/run-memory-contract.ts). An action in doubt stays open until a person closes it with `actions.close`.

## Limits

`maxSteps`, `maxToolCalls`, `maxCostUsd` and `timeoutMs` come from the blueprint, and `reserveBudget` brings the daily budget of the tenant. Before each model call, the engine estimates its cost, lowers the longest possible answer to what is left, and reserves it. Afterwards it settles with the real usage. The estimate of the input is approximate, so the last call can pass the limit by a small amount.

The third identical call, with nothing changed in between, is a loop and stops the run.

## Handoff

A person is called by code when the customer asks for one, when a sensitive topic of the blueprint appears, after `maxUnanswered` turns in a row without support in the knowledge base, or when a tool leaves a doubt. The model can also call `request_human`, which every agent has.

The rules recognize common phrases in English and Spanish, not every possible one. The model covers the rest.

## Citations

A tool that reads documents calls `cite` with each source and gives its number to the model. The model writes `[1]`, and the engine does the rest:

- The final `RunResult.citations` has only the sources that the text cites, with their number.
- A number that no tool gave in this conversation is removed before the customer sees it, also while the text is being streamed, and it stays in the trace.
- Each turn searches again: the numbers go on from the ones before and are never used twice.

The checks below look at what the sentence says of its source. How the documents are searched is in [Knowledge](knowledge.md).

## What the customer can read

The engine needs `guards`, and [`createGuards()`](../packages/guards/src/index.ts) gives them. There is no way to run without them by accident.

1. The text of the model waits until a sentence is complete, with its citations.
2. The sentence is checked against the results, the sources and the blueprint. If it is right, it goes out.
3. If not, nothing more of that answer goes out. The model reads the reason in a message, and has one more chance. That message is not saved in the history.
4. If it fails again, the customer reads a safe answer with the offer of a person. If something was already done, the engine says that too.

So a text that somebody read is never taken back. Everything withheld stays in the trace as a `guard` step, with its reason. The list of checks is in [Security](security.md#what-is-checked).

## Context

`run.messages` is what each run adds to the history: save it with `history.append` and pass everything in the next one. The engine repairs calls without a result, keeps the latest turns whole, and replaces the older ones with a summary made by code. That summary travels as a message, never as an instruction.

`buildSystemPrompt` is the only place that writes instructions. Text of customers, documents or tools never enters there.

## Trace

Each model call, tool, approval, limit and handoff is a `TraceStep` with time, tokens and cost. By default it does not store what people wrote, only its length. With `traceValues` it does, still without keys, emails or phones. A trace that fails never breaks a run.

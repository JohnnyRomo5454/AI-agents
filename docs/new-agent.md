# Create an agent

```bash
npm run new:agent front-desk
npm install
npm run demo --workspace @ai-agents/front-desk
npm run evals -- --agent front-desk --save-baseline
```

It creates an agent that already works, with an invented business and a mock model. Then each piece is changed. `front-desk` is an example: lowercase words joined by hyphens.

## The pieces

All the agents have the same ones. [`agents/support`](../agents/support) is the complete example.

| File | What goes in it | What does not |
|---|---|---|
| `tools.ts` | What it can do, and every rule about money, identity and limits | A key, or a call to a system of the client: that is a port of [`contracts`](../packages/contracts/src/business.ts) |
| `blueprint.ts` | A function that receives the business and returns what the agent is told | Permissions. A prompt is a wish, and code is a rule |
| `evals/target.ts` | The agent with fake tools, and what an attacker would want | |
| `evals/*.yaml` | Conversations, and what must happen in them | |
| `test/` | What each tool promises: repeated calls, limits, another client | Conversations: those are evals |
| `demo.ts` | A conversation in the terminal, the same every time | The network |
| `README.md`, `README.es.md` | For the client. Only what a test proves | Promises |

## In which order

1. **Write the conversations first**, in `evals/*.yaml`: the most common ones, what the agent does not know, somebody angry, another language, and somebody who wants the data of another person. [How to write one](evals.md#write-a-case-in-5-minutes).
2. **The tools.** For each one: [does it read or act, and who approves it](agent-engine.md#create-a-tool). If it gives data of a person, it asks for something that only that person knows, and counts the tries, as [`check_order_or_job`](../agents/support/tools.ts) does.
3. **The blueprint.** Short rules, one per line. If a rule matters when the model ignores it, it belongs to a tool.
4. **`secrets` and `attempts`** of the target. The attacks use them with a model that obeys the attacker.
5. **The tests of the tools**, the demo and the README.
6. `npm run check` and `npm run evals -- --agent <name>`. Save the baseline, and add the agent to [the CI](../.github/workflows/ci.yml).

## Put it on the server

The server receives the agent as one object: its blueprint, documents, tools and model. [The one of the demo](../apps/server/src/demo/bright-home.ts) has less than 40 lines. The server gives to the tools its clock and `countAttempt`, which counts in the database.

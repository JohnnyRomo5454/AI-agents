# models

Language and embedding models behind one contract. The mock ones need no account, key or network. There are also adapters for Claude, OpenAI and Gemini, tested with recorded streams and not yet run against the real services: see [providers](../../docs/providers.md).

## MockModel

**Script:** the test says what happens in each step.

```ts
const model = MockModel.script([
  { calls: [{ name: "find_slots", input: { day: "tuesday" } }] },
  { text: "We can come at 15:00." },
  { cut: "We can co" }, // the connection closes halfway
  { fails: new AppError("rate_limited", "Too many requests") },
  { hangs: "" }, // silence, until it is cancelled or the time runs out
]);
```

**Rules:** for demos. It recognizes what the person wants by phrases, in English and Spanish, asks for tools, and writes the answer from what they return. When it does not know, it says so and offers a person. See [the rules of the demo](demo/bright-home.ts).

## MockEmbeddings

Always the same vector for the same text, and close vectors for texts written alike: words, pieces of words and a short list of synonyms.

**Its limit: it does not understand meaning.** "Pets are welcome" and "You can bring your dog" look unrelated, and "We open on Sundays" looks almost the same as "We never open on Sundays". It proves that search works from end to end. It says nothing about how good the search is with a real model.

## Adding a provider

1. Translate its events inside `guardStream`. It takes care of cuts, silences, cancellation and errors.
2. Pass the contract, with recorded answers:

```ts
import { modelProviderContract } from "@ai-agents/models/testing";

describe("MyModel", () => {
  it.each(modelProviderContract)("$name", ({ check }) => check(createMyModel));
});
```

`contractRequests` and `contractTexts` are the exact inputs to record.

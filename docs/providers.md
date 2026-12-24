# Providers

The engine asks every language model for the same thing through [one contract](../packages/contracts/src/model.ts). There are adapters for Claude, OpenAI and Gemini, and the mock model that the demos use.

**None of the three has been run against the real service yet.** They are tested with streams [built by hand](../packages/models/test/fixtures), and each file says from where: official documentation or the official package. With a key, the first thing to run is the [smoke test](#try-it-with-a-key).

## What each one is

| | Claude | OpenAI | Gemini |
|---|---|---|---|
| Model that answers customers (`smart`) | `claude-opus-5-6` | `gpt-6.2-sol` | `gemini-3.8-flash` |
| Model for small jobs (`fast`) | `claude-haiku-5-5` | `gpt-6-luna` | `gemini-3.5-flash-lite` |
| Embeddings | none of its own (to confirm) | `text-embedding-3-small` | `gemini-embedding-2` |
| Largest image / PDF / request | 10 / 32 / 128 MB | 20 / 50 / 50 MB | 20 / 20 / 20 MB |
| Checked against | the official documentation | the official package, and the documentation for prices and sizes | the official package, and the documentation for prices, sizes and embeddings |

Names and settings are in [`models.json`](../packages/models/models.json), and prices in [`prices.json`](../packages/models/prices.json), with their date and their source. Change the files, not the code: a model without a price is refused, because its spending could not be limited.

## How to change provider

```bash
# one provider
MODEL_PROVIDER=claude ANTHROPIC_API_KEY=your-key npm run dev
# with a second one behind
MODEL_PROVIDER=claude,openai ANTHROPIC_API_KEY=your-key OPENAI_API_KEY=your-key npm run dev
```

The server stops at the start if a key is missing.

With more than one, [`FallbackModel`](../packages/models/src/fallback.ts) asks the next provider when the first one fails **before it said anything**. Once a word is out, it never changes: the customer would read two answers mixed. A provider that fails twice in a row is left alone for 30 seconds, and one that says how long to wait is left alone for that long. [Tests](../packages/models/test/fallback.test.ts).

What differs between them stays inside each adapter: the shape of the schemas, the order in which results must go back, the ids of tool calls that are missing, the size limits, and the errors, which all arrive as `AppError`.

## Before using Claude

- `claude-opus-5-6` needs 30 days of data retention in the account. With another setting every request is refused.
- The server-side fallback is on for that model: when its safety checks decline a request, another Claude model answers it, and the cost is counted at that model's price. Turn it off with `serverFallback` in `models.json`.
- The reasoning of the model is not sent back in the next step of a turn. The API allows it.

## Embeddings

The server still searches with the mock embeddings. A real embedding model has its own scale of similarity, so the thresholds of the search have to be measured again and every document indexed again. The two adapters exist and pass the [same checks](../packages/models/src/testing/embedding-contract.ts). Claude offers no embedding model of its own (to confirm): a business that answers with Claude searches with OpenAI or Gemini.

## What a client costs in a month

`month = conversations × calls to the model × (new input × price + cached input × cached price + output × price)`

The example: 1,000 conversations a month, each with 6 calls to the model, and each call with 6,000 tokens of input, of which 4,000 are the instructions and tools that stay in the cache after the first call, and 300 of output. Where a provider charges for saving that beginning, the first call pays it. **These sizes are assumptions, not measurements of a real model.**

| Model that answers | Input | Cached input | Output | A month of the example |
|---|---|---|---|---|
| `claude-opus-5-6` | $4 | $0.2 | $20 | $108.00 |
| `gpt-6.2-sol` | $2 | $0.1 | $10 | $54.00 |
| `gemini-3.8-flash` | $1.5 | $0.15 | $7.5 | $40.50 |

Prices are USD per million tokens, on the date of [`prices.json`](../packages/models/prices.json). The cache does not live forever: a customer who writes again much later pays the beginning again.

For the real number of one business, run it for a week and read **Costs** in the panel, which adds up what each request used. The daily limit of each business stops the spending whatever the estimate said. A phone call also pays the minutes of the voice platform and of the line, which are not counted here or there.

## To check with a key

- **OpenAI:** calls of tools go back without their `id`, so the reasoning before them is not asked for.
- **Gemini:** the value `skip_thought_signature_validator`, for a call that Gemini did not make. If it is refused, look at the [guide of thought signatures](https://ai.google.dev/gemini-api/docs/thought-signatures).
- **Gemini:** whether the answer of the embeddings counts its tokens. Without a count, it is estimated on the high side.

## Try it with a key

```bash
ANTHROPIC_API_KEY=your-key npm run smoke -- --provider claude --max-usd 0.10
```

One small request for each promise: text, the second model, tools, output with a schema, an image, a PDF, and embeddings where there are. It costs money, stops before passing the limit, and refuses to run in CI. Without a key it does nothing.

## Voice platforms

Retell and Vapi have their adapters too: [how they connect](voice.md#retell-and-vapi).

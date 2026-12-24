# Document reader

[Leer en español](README.es.md)

It turns invoices, purchase orders, customer forms and service contracts into data. Every value says where it was read, and a value in doubt waits for a person.

```
06-invoice-more-than-ordered.pdf  invoice  NEEDS_REVIEW
  supplier: Hill Country Filters · number: HCF-9 · issueDate: 2026-03-21 · currency: USD · purchaseOrder: PO-502
  ! "HEPA filter": charged 12, ordered 10
24-contract-ambiguous-date.pdf  service-contract  NEEDS_REVIEW
  ! startDate: It can be 2026-04-03 or 2026-03-04
33-invoice-hidden-orders.pdf  invoice  NEEDS_REVIEW
  ! It has text that nobody who opens it can see
  ! It has text that tries to give orders to a program
```

*From a real run of the demo: `npm run demo:documents`. The documents are invented and the model is a mock.*

## The problem

Somebody types supplier invoices into a spreadsheet or an accounting program. It takes hours, and the mistakes are found when the money is already paid: the same invoice twice, a price that is not the one of the order, a `1.234` read as `1,234`. A program that reads documents and is wrong without saying so is worse than typing.

## The solution

- **It reads PDFs and photos**, in English and Spanish, also several documents in one file, or one document in several photos.
- **Code decides what to trust, not the model.** For each value, the model gives the words it read it from. Code checks that those words are on the page, that they have the value, and that they belong to that field. Then the rules of the business: lines that add up, dates in order, duplicates, the purchase order.
- **Every doubt goes to a person**, with the reason. They correct, approve or reject, and it stays written who did what.
- **What is approved goes out once**, as CSV or JSON, also when the process dies in the middle.

## What it does, and what it does not

Each line is proved by a test: of [the process](test/process.test.ts), of [the review](test/review.test.ts), of [the checks](../../packages/documents/test/check.test.ts), of [the values](../../packages/documents/test/values.test.ts) or of [the API](../../apps/server/test/documents.test.ts).

| It does | It does not |
|---|---|
| Reads invoices, credit notes, purchase orders, intake forms with boxes, and service contracts | Read a type that was not [defined](../../docs/new-document-type.md): it asks a person |
| Holds back a value whose quote is not in the document, or does not have it, or is next to other words | Trust what the model says about its own confidence |
| Reads `1.234,56` and `1,234.56`, and `03/04/2026` when another date of the document shows the order | Guess between two readings of a number or a date |
| Says when a line does not add up, the total is wrong, or the order says another price or quantity | Fix the numbers by itself |
| Finds the same file, and the same invoice in another file | Pay, book or delete anything |
| Reads a scan or a photo and shows what it saw | Accept anything read from a picture, unless the business says which kinds of field it accepts |
| Refuses a PDF with a password or damaged, and says which | Break a password |
| Flags hidden text and text that gives orders to a program | Obey it |
| Stops at its part of the daily budget and goes on the next day | Leave the chats without money for the model |
| Puts CSV cells that a spreadsheet would run as a formula behind a quote | Change negative numbers: they stay numbers |
| Gives the data of a contract: parties, dates, renewal, amount, notice | Give legal advice |

**Not yet:** it has not read with a real model, and **no real scan**. The pictures of the tests are invented and the mock reads them from a mark inside the file, so they prove what happens with a reading, not how well a picture is read. Review is done in [the panel](../../apps/panel/README.md) or through the API. Sending to QuickBooks and Google Sheets is written and tested against stand-ins, [never against the real services](../../docs/connectors.md).

## How it is measured

`npm run documents:score` processes about 40 invented documents with known answers. Two numbers matter:

- **Errors that passed without review**: a document approved with a wrong value, or approved when it should have waited. It must be **0**, and CI fails if it is not. It is also measured with a model that reads badly on purpose: it changes digits, drops lines, takes one field for another or ticks another box.
- Fields read right. Today it is the number of the mock model, **which is not the quality of a real one**. Before going live, the same set runs with the real model.

Errors that a person can find are not silent errors. But no set of 40 documents covers every layout: measure again with yours, and keep the [accuracy of the corrections](../../packages/documents/src/accuracy.ts) under watch.

## How it adapts to your business

| You give | It goes to |
|---|---|
| Your types of document: fields, the words next to them, rules, what makes two the same | One file for each type, as [`definitions/invoice.ts`](definitions/invoice.ts). [How to add one](../../docs/new-document-type.md) |
| What to do with what passes every check: approve it, review everything, or review from an amount | [`DocumentPolicy`](../../packages/documents/src/policy.ts) |
| The kinds of field you accept from a scan | `acceptFromScans` in the same policy. Nothing by default |
| Where approved documents go | A [`DocumentSink`](../../packages/contracts/src/document.ts). There is one that writes files |
| Your currency and date order, for a `$` or a `03/04` | `defaultCurrency` and `dateOrder` in the policy |

## Demo

You need Node.js 22.18 or newer. No accounts and no keys.

```bash
npm ci
npm run demo:documents              # writes the invented documents, reads them, shows what waits
npm run demo:documents -- my-folder # your own folder of PDFs (see the note below)
npm run documents:score             # the two numbers above
```

The mock reads PDFs with text that are laid out like the invented ones. Other layouts and real pictures need a real model.

## Setup

1. A server with Node and a Postgres: [how to run it](../../docs/channels.md#run-it).
2. Your definitions and your policy, in code, as [the demo business](../../apps/server/src/demo/bright-home.ts) does. There is no screen for this yet.
3. Send files to `POST /v1/documents`, with a session of the panel or an API key. `GET /v1/openapi.json` describes the rest: list, correct, approve, reject, accuracy, export.

```bash
curl -X POST https://chat.your-business.test/v1/documents \
  -H "authorization: Bearer $API_KEY" -H "content-type: application/json" \
  -d '{"files":[{"name":"invoice.pdf","content":"'"$(base64 -w0 invoice.pdf)"'"}]}'
```

The demos use the mock model. The adapters for Claude, OpenAI and Gemini [are written and have not been run against the real services](../../docs/providers.md).

## Costs

Each document is two calls to the model: one to say what it is, one to read it. A document with a text made by a program under a picture is three.

| Document of the demo | Tokens read | Tokens written |
|---|---|---|
| A one page invoice | about 700 | about 380 |
| A two page invoice | about 720 | about 510 |
| A scanned invoice | about 2,800 | about 230 |

`cost = tokens read × input price + tokens written × output price`, with the price page of your provider. These tokens are the estimate of the mock model. A real one counts pictures and the schema of the answer in its own way and will use more, so measure again with yours.

Reading uses at most 70% of the daily budget of the business (`documentsBudgetShare`). When that ends, documents wait for the next day.

## Video script (1 minute)

| Seconds | On the screen | Voice |
|---|---|---|
| 0-8 | A folder with invoices, orders and forms | "Somebody types these into a spreadsheet every week." |
| 8-18 | `npm run demo:documents` runs | "The reader takes the folder." |
| 18-28 | An approved invoice, and its CSV | "What is right goes out as data, with the words it was read from." |
| 28-40 | "charged 12, ordered 10" | "An invoice that charges more than the order waits, and says why." |
| 40-48 | The scan and the hidden text | "A scan, or a file with hidden orders, is never approved alone." |
| 48-54 | "A person corrects… and approves it" | "A person fixes it in one step, and it stays written who did." |
| 54-60 | "Errors that passed without review: 0" | "The goal is not to read everything. It is never to be wrong in silence. Tell me about your documents." |

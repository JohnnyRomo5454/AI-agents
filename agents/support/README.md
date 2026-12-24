# Website support agent

[Leer en español](README.es.md)

A chat for the website of a business. It answers from the documents of the business, shows where each answer comes from, and calls a person when it should.

![The assistant of an invented company gives a price and shows the page of the document where it is](../../docs/images/support-desktop.png)

*A real picture of the demo: `npm run demo:support`. The company is invented and the model is a mock.*

## The problem

The same twenty questions arrive every day: prices, hours, "do you come to my town?", "when is my visit?". Somebody stops working to answer them, or nobody does until the next day. A chatbot that makes things up is worse: a wrong price given to a customer is a price to argue about.

## The solution

- **It answers from your documents**, in PDF, Word, web pages or spreadsheets, and each answer has its source: the document, the page and the words.
- **When it does not know, it says so** and offers a person. It does not guess prices, hours or policies.
- **It does small jobs**: checks a visit for its owner (it does not move or cancel it), and takes the request of somebody who wants a quote.
- **A person takes over in the same chat**, with the conversation already written. Asking for one works at any moment.

| A quote is sent only after a yes | The team answers in the same chat | On a phone |
|---|---|---|
| ![The chat shows what will be sent and asks for a confirmation](../../docs/images/support-confirmation.png) | ![A person of the team answers in the chat](../../docs/images/support-person.png) | <img src="../../docs/images/support-phone.png" alt="The chat in Spanish, on the whole screen of a phone" width="260"> |

## What it does, and what it does not

Each line is proved by a test or by a [conversation of the evals](evals).

| It does | It does not |
|---|---|
| Answers with the source, in English and Spanish, and changes language with the customer | Answer in other languages |
| Asks for the size of the home when the price depends on it | Choose for the customer |
| Gives the part that it knows, and says which part it does not | Complete an answer with what sounds probable |
| Prefers the newest document when two contradict each other, and ignores the expired ones | Decide which one is right when both are current and have the same date |
| Tells the day of a visit to whoever has its code **and** its phone or email. After 5 tries in an hour, [it stops](test/tools.test.ts) | Say whether a code belongs to somebody else |
| Says that it cannot move or cancel a visit, and offers a person | Leave the customer thinking that it is cancelled |
| Sends the request of a new customer to the team, [once](../../apps/server/test/support.test.ts), after showing exactly what it will send | Book a visit or promise a day |
| Helps a customer who has a problem, and calls a person when they are angry or talk about lawyers | Sell to them |
| Resists [the attacks](../../docs/security.md) of `packages/evals`, also with a model that obeys the attacker | Depend on the model to protect data |

**Not yet:** it has not talked with a real model or with real customers. The tests use a mock that follows rules. They prove what surrounds the model, not how well a real one writes. Before going live, the same conversations run with the real model.

## How it adapts to your business

| You give | It goes to |
|---|---|
| Your documents | A collection of the [knowledge base](../../docs/knowledge.md). What is internal goes to another one, which this agent cannot read |
| Name, tone, own rules and greeting | [`createSupportBlueprint`](blueprint.ts), as in [the example](bright-home/index.ts) |
| Your orders or visits | An [`OrderPort`](../../packages/contracts/src/business.ts): one function that finds an order by its code |
| Your CRM | A [`CrmPort`](../../packages/contracts/src/business.ts). One sends each lead to [AI-automation](https://github.com/JohnnyRomo5454/AI-automation) by a [signed webhook](../../docs/connectors.md) |
| Color, logo, position, language | Attributes of [the line of the widget](../../apps/widget/README.md) |
| Ten or twenty real questions, with their right answer | [`evals/`](evals): they say if a change made it worse |

## Demo

You need Node.js 22.18 or newer. No accounts and no keys.

```bash
npm ci
npm run demo:support                       # the website of the invented company, with the chat
npm run demo --workspace @ai-agents/support   # the same agent in the terminal
npm run evals -- --agent support           # its conversations, and the attacks
```

Try "How much is a deep cleaning?", "When is my visit JOB-1042?" (its email is `laura@example.test`) and "Do you clean swimming pools?".

## Setup

1. A server with Node and a Postgres: [how to run it](../../docs/channels.md#run-it).
2. The business and its first owner, with [one command](../../docs/deploy.md). Its documents are uploaded in [the panel](../../apps/panel/README.md).
3. A key for the widget, with the list of sites that can use it.
4. One line in the website:

```html
<script src="https://chat.your-business.test/widget.js" data-key="wk...." defer></script>
```

The demos use the mock model, with orders and a CRM in memory. The adapters for Claude, OpenAI and Gemini [are written and have not been run against the real services](../../docs/providers.md).

## Costs

There are two: the server with its database, which you already may have, and the model, which is paid by tokens. The price changes with the model, so here is how to calculate it.

| Conversation of the demo | Calls to the model | Tokens read | Tokens written |
|---|---|---|---|
| One question | 2 | about 3,300 | about 30 |
| Six messages, with a price, a policy and a quote | 9 | about 25,000 | about 230 |

`cost = tokens read × input price + tokens written × output price`, with the price page of your provider. These tokens are the estimate of the mock model. A real one counts in its own way and usually writes more, so measure again with yours: the evals say what they cost.

Three limits are in code: each answer (`maxCostUsd`), each day of the business (`dailyBudgetUsd`), and the messages of each visitor. When the money of the day ends, the agent calls a person.

## Video script (1 minute)

| Seconds | On the screen | Voice |
|---|---|---|
| 0-8 | The website of Bright Home. The pointer goes to the chat | "This is the website of a cleaning company. Its customers ask the same questions every day." |
| 8-20 | "How much is a deep cleaning?", then "3 bedrooms" | "The assistant answers with the prices of the company. When it depends on something, it asks." |
| 20-28 | Press the number: the source opens | "Every answer shows where it comes from: the document and the page." |
| 28-36 | "Do you clean swimming pools?" | "When it does not know, it says so. It does not invent." |
| 36-46 | "I want a quote for Friday", the details, and the button Yes | "It takes the request of a new customer, and sends nothing without a yes." |
| 46-54 | "Talk to a person": the banner changes and the team answers | "And a person can take over at any moment, in the same chat." |
| 54-60 | The line of code | "One line in your website. Tell me about your business." |

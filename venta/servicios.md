# Fixed-price services

[En español](servicios.es.md)

Prices and times are **suggested starting points, not market data**: compare them with similar offers before publishing.

**In every package:** English or Spanish (or both), a demo with invented data first, a run of the test cases with the real AI model before the first customer, a short guide, and 14 days of fixes.

**Not in any package:** legal advice (call recording, consent, data protection), payments, and the accounts and usage of third parties, which the client pays directly.

**Be open with every client:** the assistants are tested with a fake model and stand-ins. The first project of each kind also includes connecting and testing the real model and the real services, which has not been done yet.

## 1. Website and messaging assistant

| Level | Scope | Not included | Time | USD |
|---|---|---|---|---|
| Starter | Chat on one website that answers from up to 20 documents and passes to a person | Messaging apps, CRM, orders | 1 week | 600 |
| Standard | Starter + requests to the CRM after a yes, order or visit lookup, the team panel | WhatsApp, a CRM without an API | 2 weeks | 1,500 |
| Advanced | Standard + WhatsApp or Telegram, own rules and tone, own test cases | WhatsApp message templates (not built), sign-up pages | 4 weeks | 3,000 |

## 2. Phone receptionist

The connection to the voice platform (Retell or Vapi) is **not finished**: the first project includes it, and only a real call proves it.

| Level | Scope | Not included | Time | USD |
|---|---|---|---|---|
| Starter | Answers, says it is an AI, answers from documents and takes a message | Booking | 3 weeks | 1,500 |
| Standard | Starter + booking, moving and cancelling in one calendar, passing to a person | A second calendar, outgoing calls | 4 weeks | 3,000 |
| Advanced | Standard + emergencies to the person on duty, records to the CRM, own test calls | Outgoing calls, call audio storage | 6 weeks | 5,000 |

## 3. Document reader

| Level | Scope | Not included | Time | USD |
|---|---|---|---|---|
| Starter | One type of document from PDF with text, review, CSV export | Scans and photos, accounting programs | 1 week | 800 |
| Standard | Up to 3 types, scans and photos, business rules, Google Sheets or webhook | Accounting programs | 2 weeks | 2,000 |
| Advanced | Up to 6 types, QuickBooks as unpaid bills, accuracy measured on the client's own sample | Paying anything, tax filing | 4 weeks | 4,000 |

## 4. The whole system

| Level | Scope | Not included | Time | USD |
|---|---|---|---|---|
| Starter | Website assistant + document reader, one panel | Phone | 3 weeks | 2,500 |
| Standard | Starter + phone receptionist | Messaging apps | 6 weeks | 5,500 |
| Advanced | Standard + WhatsApp and the follow-up of [AI-automation](https://github.com/JohnnyRomo5454/AI-automation) | What each one excludes | 8 weeks | 9,000 |

## What the client pays every month, to third parties

| Who | For what | How much |
|---|---|---|
| AI provider | Each conversation and document | See below. Measure with the client's own traffic: the panel adds up the cost, and a daily limit stops it |
| Server and Postgres | Running it | It depends on the host chosen: we look up its price before starting. [One machine held 500 simulated conversations at once](../docs/load.md) |
| Voice platform and phone number | Minutes and the line | The provider's price of the day, looked up before starting. The minutes are not counted by the panel |
| WhatsApp (Meta) | Messages | Meta's price of the day, looked up before starting |
| Google, QuickBooks | The client's own subscriptions | What the client already pays |

**AI model, as an estimate.** [The worked example](../docs/providers.md#what-a-client-costs-in-a-month) with Claude gives about **$108 a month for 1,000 conversations** of 6 calls each, so about $32 for 300. Other providers in that table come out lower, with prices that could not be checked in their own pages. The sizes are assumptions, not measures of a real model.

**Documents.** The [fake model estimates](../agents/document-reader/README.md#costs) about 700 tokens read and 380 written for a one-page invoice. A real model will use more, especially with pictures: measure before quoting.

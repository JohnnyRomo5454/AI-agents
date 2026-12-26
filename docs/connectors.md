# Connections

What the assistants can use of what a business already has. The code is in
[`packages/connectors`](../packages/connectors/src).

**Everything here is tested against stand-ins written for this repository, with no accounts.** None of it has been
tried against the real service. What only a real account can prove is listed
[below](#to-check-with-a-real-account) and noted in the code.

## Catalog

| Connection | What it does | What it asks for | How to get it |
|---|---|---|---|
| **CRM, by [AI-automation](https://github.com/JohnnyRomo5454/AI-automation)** (`WebhookCrm`) | Sends each lead as a signed webhook with the fields its `lead-capture` reads, so it deduplicates, scores and assigns. Notes go to a second address | A URL and a secret shared with the receiver | [`examples/crm-bridge`](../examples/crm-bridge) is a small receiver ready to run |
| **Google Calendar** (`GoogleCalendar`) | Offers free times from the real calendar, books, moves and cancels. A booking repeated is one event | OAuth scope `calendar.events` | Google Cloud app, below |
| **Cal.com** (`CalCalendar`) | The same, over the event types of the business | An API key | Cal.com, *Settings → API keys* |
| **Google, without a person who connects it** (`ServiceAccount`) | The same calendar and sheets, for the [phone of a business](phone.md): its owner shares them with the email of the account | The JSON file of a [service account](https://developers.google.com/identity/protocols/oauth2/service-account) | [Step by step](phone-setup.md#google-calendar-and-google-sheets) |
| **Google Sheets, one row for each call** (`googleSheet`) | Adds rows of any shape, with the names of the columns that are missing. The same call twice is one row | Any of the two accesses to Google | [Step by step](phone-setup.md#google-calendar-and-google-sheets) |
| **Google Sheets** (`googleSheetsSink`) | Adds each approved document, one row per line. Repeated, or after somebody sorts the rows or moves the columns, it adds nothing twice | OAuth scope `spreadsheets` | Google Cloud app, below |
| **QuickBooks Online** (`quickBooksSink`) | Enters a supplier's invoice as an **unpaid** bill. It never records a payment. An unknown supplier sends the document back to a person | OAuth scope `com.intuit.quickbooks.accounting`, and the account that expenses go to | Intuit app, below |
| **Signed webhook** (`webhookSink`, `sendWebhook`) | Sends approved documents to n8n, Make, Zapier or a server of the business | A URL and a secret | [`examples/n8n`](../examples/n8n) has a workflow that checks the signature |
| **MCP server** (`/mcp`) | Lets an assistant such as Claude search the knowledge, list conversations and read documents. Read only | An API key of the panel with *Read* | Below |

Which of these a business uses is part of its configuration in code, as its tools are. The server itself offers the
connection of accounts in the panel and the MCP address. `npm run demo:connected` shows a chat, a call and an invoice
ending in the CRM, the calendar and the sheet.

## Connecting Google or QuickBooks

The operator of the server registers one app with each provider and sets:

```
PUBLIC_URL=https://assistants.your-domain.example
GOOGLE_CLIENT_ID=…        GOOGLE_CLIENT_SECRET=…
INTUIT_CLIENT_ID=…        INTUIT_CLIENT_SECRET=…
```

The redirect address to register in both is `PUBLIC_URL` followed by `/panel/connected`.

- **Google:** in the [Google Cloud console](https://console.cloud.google.com), enable the Calendar API and the Sheets
  API, set up the consent screen and create an OAuth client of type *Web application*.
- **Intuit:** in [developer.intuit.com](https://developer.intuit.com), create an app with the *Accounting* scope. It
  gives one pair of keys for the sandbox and one for real companies.

Then the owner of each business opens **Settings → Accounts** in the panel and presses **Connect**.

What the server does with that access:

- The answer of the provider is only taken from an owner of the business that started it, once, with `state`, and with PKCE where the
  provider takes it.
- Tokens are stored encrypted with a key derived from `SERVER_SECRET`, one row per business, under row-level security.
- Several processes renew one token once: they take turns in the database.
- When the business removes the app, the panel says so on every screen until it is connected again. Nothing fails in
  silence.

## Addresses typed by a business

A webhook goes only to public `https` addresses. `localhost`, private networks and the metadata address
`169.254.169.254` are refused, also after a redirect, and the connection goes to the same address that was checked
([tests](../packages/connectors/test/guarded.test.ts)).

## MCP

The server speaks the protocol revision `2026-07-28`, stateless, with the official SDK, and still answers clients of
2025. It offers `search_knowledge`, `list_conversations` and `get_document`. The business is the one of the key: no
tool takes it as an argument.

1. In the panel, **Settings → API keys**, create a key with **Read**.
2. Add the server to your client. For Claude Code:

   ```
   claude mcp add --transport http business https://assistants.your-domain.example/mcp --header "Authorization: Bearer ak.…"
   ```

It was tested with the official MCP client, not yet with Claude itself.

## To check with a real account

- **Google:** the behaviour of the Calendar API when two bookings arrive at the same moment, and the Sheets ranges.
- **Cal.com:** the shape of the free slots, whether a moved booking keeps its metadata and whether cancelled bookings
  are listed.
- **QuickBooks:** that there is no PKCE, the query language, `requestid` and the fields of a bill. A
  real company may ask for more, such as tax codes.
- **n8n:** importing the workflow, and the settings of its nodes.
- **Google's review** of an app that asks for these scopes, needed before other people's accounts can use it.

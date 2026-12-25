# The panel

Where a business sees what its assistants did, takes over when it has to, and changes how they behave. React and Vite, in English and Spanish, light and dark, for a computer or a phone.

![The home screen: conversations, how many the assistant resolved, what waits for a person, and the cost](../../docs/images/panel-home.png)

## Try it (no accounts, no keys)

```bash
npm ci
npm run demo:panel      # http://localhost:3000/panel/
```

It builds the panel, writes a month of activity of two invented companies, a cleaning business and a dental clinic, and serves both. It takes about a minute. The login screen has a button for each account: owner, team member and view only.

The activity is made by sending messages, calls and files through the same code that serves real ones, with a mock model. Names, addresses and phone numbers are invented, and so are the costs: they use the price table of the demo.

## What is in it

| Screen | What you do there |
|---|---|
| Home | Conversations, resolved by the assistant, passed to the team, unanswered questions and cost. Each number opens its list, and the screen says what "resolved" means |
| Inbox | Read a conversation with its summary and sources, take it over, answer, give it back, close it. Approve or reject an action after seeing exactly what will be done |
| Documents | The original next to its fields. Choosing a field marks on the page the words it was read from. Correct and approve with the keyboard |
| Knowledge | Upload, see the state of each document, try a search, and answer the questions that nobody could |
| Assistants | Edit instructions, tools and limits, try the draft in a chat that does nothing for real, run the test cases, publish, compare versions and go back |
| Calls | What was said and done in each call, in order, and what is left for the team |
| Costs | By day, assistant and channel, with the daily cap and from how much to warn |
| Settings | Team, API keys, channels, the line for the website and how long data is kept. Only for the owner |

![A contract with two dates that can be read two ways: the field in doubt, and the words it came from marked on the page](../../docs/images/panel-review.png)

## What is proved

[In a real Chromium](test/panel.browser.test.ts), on the server of the demo:

- Every screen on a computer, light and dark, and on a phone: nothing is wider than the screen, and the automatic accessibility checks of WCAG A and AA pass. They find part of the problems, not all of them.
- The numbers of the home screen are the ones of the database, and they lead to their lists.
- Somebody who can only look gets no button to change anything, and the API refuses them anyway.
- Changing of business leaves nothing of the previous one on the screen.
- Two people in one conversation or one document never write over each other without knowing.
- A list of more than a thousand conversations loads by pages and keeps scrolling smoothly.
- On the first day of a business, its owner reads what to do first, and each step leads to its screen.
- A forgotten password is replaced by the owner, and its person changes it from a phone. The old one and its sessions stop working.
- A document is corrected and approved with the keyboard, an action is approved, a conversation is answered from a phone, an assistant is published and taken back, and an unanswered question gets its answer.

The screenshots of that run stay in `.data/screenshots/panel`. Who may do what through each door is [tested on the API](../server/test/panel.test.ts).

## What is not there

- No sign-up of a new business, and no payments. A business and its first owner are created with code, as [the demo does](../server/src/demo/seed.ts).
- Signing in is with email and password. There is no Google login and no reset by email: everybody changes their own password, an owner gives a new one to whoever forgot it, and [whoever installs it](../../docs/deploy.md#a-forgotten-password) gives one to an owner.
- The names of the fields of a document are in English also when the panel is in Spanish.
- Lists refresh every few seconds. They are not pushed the instant something happens.
- The warning of the daily cap shows on the home screen and goes to the log of the server. No email or message is sent.
- Calls have no audio: there is the transcript and what was done.

## With your own database

```bash
DATABASE_URL=… SERVER_SECRET=… npm run seed   # the two invented companies, only into a database for a demo
npm run build:panel
DATABASE_URL=… SERVER_SECRET=… npm run dev    # the panel at /panel/
```

The accounts that `seed` creates have a public password: never run it on a database with real data. Without `DATABASE_URL`, `seed` writes into `.data/panel`, and `PANEL_DATA=.data/panel npm run demo:panel` opens it.

## Work on it

The types of the API are written from its OpenAPI description: `npm run api-types --workspace @ai-agents/panel`, and [a test](test/types.test.ts) fails when they are old. The texts are in [`src/i18n`](src/i18n/en.ts): a text that is missing in Spanish does not compile.

```bash
npm run test:browser
```

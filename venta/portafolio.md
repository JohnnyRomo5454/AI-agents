# Portfolio pieces

[En español](portafolio.es.md)

Four pieces for a portfolio. All of them are **my own demonstration projects**, with invented companies and data, and a fake AI model. No client has used them yet: say so in each piece.

**Live demo:** https://johnnyromo5454.github.io/agents/ (call, chat and invoice). It follows fixed rules in the browser to show the behavior, and does not run the code of this repository.

## 1. Website and messaging assistant

**Title:** AI chat that answers from your own documents, with the source

**Problem.** The same questions arrive every day: prices, hours, areas. Somebody stops working to answer, or nobody does until tomorrow. A bot that makes up a price is worse than no bot.

**Solution.** An assistant that answers from the documents of the business, shows where each answer comes from, stops a price that is not in them, sends a request only after the customer says yes, and passes to a person when it does not know.

**What to show**
- [The chat with a price and its source](../docs/images/support-desktop.png), and [the person taking over](../docs/images/support-person.png).
- Run `npm run demo:support` and ask "How much is a deep cleaning?", then "Do you clean swimming pools?".
- [What it does and does not do](../agents/support/README.md).

## 2. Phone receptionist

**Title:** AI receptionist that books while the caller is on the line

**Problem.** Who is on a job cannot answer. The call goes to voicemail, and the customer calls the next company.

**Solution.** It says it is an AI, books, moves and cancels in a calendar, reads everything back before doing it, passes emergencies to the person on duty, and leaves each call written.

**What to show**
- [A call and the calendar](../docs/images/receptionist-booking.png), and [a call that is cut after the yes](../docs/images/receptionist-cut.png).
- Run `npm run demo:receptionist`.
- Say clearly: calls are simulated. [What is missing for a real phone line](../agents/receptionist/README.md#what-is-missing-to-put-it-on-a-real-phone).

## 3. Document reader

**Title:** Invoices and forms into data, and doubts to a person

**Problem.** Typing supplier invoices takes hours, and the mistake is found when the money is paid.

**Solution.** It reads each value with the words it came from, checks them with code and business rules, and holds anything in doubt for a person. What passes review goes out once.

**What to show**
- [A date that can be read two ways, waiting for a person](../docs/images/panel-review.png).
- Run `npm run demo:documents` and `npm run documents:score`.
- Say clearly: no real scans and no real model yet.

## 4. The whole system

**Title:** From the first question to the follow-up

**Problem.** The chat, the phone, the invoices and the CRM are four places that do not talk to each other.

**Solution.** The assistants talk with customers and documents, a panel shows everything, and leads go on to [AI-automation](https://github.com/JohnnyRomo5454/AI-automation) for follow-up and collections.

**What to show**
- Run `npm run demo:all`: a question, a call that books, an invoice to approve, and the panel with all of it.
- [The bridge to AI-automation](../examples/crm-bridge/README.md), tested with a fake CRM.
- [The panel](../docs/images/panel-home.png).

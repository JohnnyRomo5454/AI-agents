# Decisions

Closed decisions. To change one, add a new entry that says what it replaces and why.

| # | Decision | Why | Accepted cost |
|---|---|---|---|
| 1 | TypeScript monorepo with npm workspaces | Same language as AI-automation, no extra tools | Slower than a bundler setup; not noticeable here |
| 2 | Own agent loop, no agent framework | It is small, it is what clients pay to understand, and limits, approvals and audit must be ours | We maintain it |
| 3 | Postgres for everything: data, vectors, jobs, traces | One system to run, back up and explain | A dedicated vector or queue service may be needed at very large scale; both are behind contracts |
| 4 | Tests and demos run on PGlite (Postgres inside Node, with pgvector) | Same SQL and same row-level security as production, with no account or Docker | One connection: the tests of several processes need a real server, and run in CI |
| 5 | Hybrid search: vectors + full text, joined by rank | Vectors miss codes and names; full text misses synonyms | Two queries per search |
| 6 | Agents are data (`AgentBlueprint`), versioned | A new client does not touch code; every answer can be traced to its exact configuration | Validation is needed when saving |
| 7 | At-least-once jobs + idempotency everywhere | Exactly-once does not exist between systems | Every external tool must accept a key |
| 8 | Phone audio belongs to Retell or Vapi | Turn-taking and telephony are their business; ours is what happens in the call | Depends on a paid provider in production |
| 9 | Inbound calls only | Outbound AI calls need prior consent and carry legal risk | Outbound is a separate project per client |
| 10 | On WhatsApp the agent only covers the business of the client | Meta does not allow general-purpose assistants on its business API since January 15, 2026 | Open questions are declined |
| 11 | Small utilities are copied from AI-automation, not imported | Both repos can be cloned and sold alone | A fix must be made twice; `docs/origin.md` lists what was copied |
| 12 | Node runs TypeScript directly, with no build step | Nothing to configure, and errors point to the real line | Node 22.18 or newer, and only TypeScript that can be erased: no `enum`, no parameter properties |
| 13 | Contract tests are plain functions, not tied to a test library | They can also be run against providers that are wrong on purpose, to prove that they catch them | Failure messages are written by hand |
| 14 | Every external action is written in a ledger before it happens | An approval is used once, but a process can die between acting and saving. Only a record made before can stop a repetition | One more write per action, and a person checks the doubtful ones |
| 15 | One transaction per tenant, with a role that owns nothing, instead of one database or schema per client | One migration and one pool for every client, and a query that forgets the tenant gets zero rows | A very big client may need its own database one day |
| 16 | The job queue is ours, under 500 lines of SQL and TypeScript | Jobs are saved with their data, isolated by tenant and deleted with a person. The libraries for Postgres bring their own tables, outside of those rules | We maintain it |
| 17 | The first outcome of an action is the one that counts | A person who checks a doubtful action must not be contradicted by a process that comes back late | If that person was wrong, it is corrected in the other system |
| 18 | Vectors are compared one by one inside each client, with no approximate index | An index shared by all the clients filters after searching, and a small client could get few results or none | It grows with the documents of the client: about 120 ms with 10,000 fragments |
| 19 | Our own readers over small libraries, each file in its own thread | The place of each thing (page, row, title) is needed for the citations, and a broken file cannot take down the server | About 0.2 seconds more per document, and we maintain them |
| 20 | The model cites by number, and code turns it into a source | A model can invent a title or a page, and nobody would notice. An invented number is recognized and removed | A cited source exists, but a sentence without figures can still be wrong |
| 21 | The threshold of "I don't know" is measured with questions, for each embedding model | Each model has its own scale, and a number chosen by eye cannot be defended | Changing the model asks for a new measure |
| 22 | Live answers go out by whole sentences, each one checked before it is shown | Checking at the end would show something and then take it back, and the customer has already read it. Checking each word is not possible: "$1" can be the start of "$1,200" | The text arrives in sentences and not in words. If a later sentence is wrong, what was already read stays, because it was correct |
| 23 | One chance to correct, and then a safe answer | A model often fixes a mistake that is pointed out, and more chances cost money and time. Whoever tries to manipulate it gets none | Sometimes a correct answer ends in "I don't have that confirmed" |
| 24 | Figures are checked by code, against what the tools and the documents said, and not by another model | It costs nothing, it always gives the same result, and nobody can convince it | It does not see false sentences without figures |
| 25 | Signs of manipulation are written down, and refuse nothing | A filter of phrases is always avoided, and stops honest customers. The defense is that the model has no permissions | An attack reaches the model, which can answer something strange but do no damage |
| 26 | Attacks are tested with a model that obeys them | A real model that resists today says nothing about tomorrow. If the code stops one that always falls, the model stops mattering | It proves the damages that somebody thought of |
| 27 | Our own runner of evaluations | It has to see approvals, handoffs and tools that did not run, and those are ours. It adds one library, to read YAML | We maintain it |
| 28 | Each file is read in its own process. It replaces the thread of decision 19 | When a thread asks for a lot of memory at once, Node ends the whole process, and one file could take down the server | More memory while a file is read: a process weighs more than a thread |
| 29 | Answering and sending are two jobs, and each piece of an answer is saved before it leaves | A send that fails is tried again without calling the model, and a person can see what did not leave | One more table and one more job per answer |
| 30 | A send that may have arrived is not repeated | WhatsApp and Telegram give no key to recognize a repetition, and two identical messages to a customer look broken | Sometimes a person has to check, and a message that did not arrive waits for them |
| 31 | A new message restarts the answer only while nothing was done or shown | Restarting after a booking could book twice, and after a visible sentence it would take back what was read | The second message is sometimes answered apart |
| 32 | Hono, and our own OpenAPI from the Zod schemas | Small, runs on Node without a build, and the schema that checks a request is the one that describes it | The description of the answers is not generated |
| 33 | Limits are counters in Postgres | They hold with several servers without another system | A write for each request that is limited |
| 34 | The widget is Preact in a Shadow DOM, and not a page inside an `iframe` | One request instead of a whole page, and it can use the space of a phone. The Shadow DOM already keeps the styles apart | A script of the page can read the chat. A site that does not trust its own scripts needs an `iframe` |
| 35 | The widget reads the live events with `fetch`, and not with `EventSource` | The token goes in a header and not in an address that ends in logs, and the widget knows why a connection failed | About 50 lines to read the format, and to try again |
| 36 | Our own reader of Markdown, that gives data and never HTML | The libraries give HTML that must then be cleaned, and weigh more than the rest of the widget. What is never HTML needs no cleaning | It knows only what an answer uses: no tables |
| 37 | An order is told only to whoever has its code and its contact, and the tries are counted in the database | A code is in a paper that anybody can read. In memory, each server would give new tries | Somebody who mistypes five times waits for an hour, or talks to a person |
| 38 | An agent is a folder with the same files, made by a command | The second agent begins with evals, attacks and tests, and not with an empty file | The template must be kept up to date: a test creates an agent, compiles it and runs its evals |

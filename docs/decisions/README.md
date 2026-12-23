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
| 20 | The model cites by number, and code turns it into a source | A model can invent a title or a page, and nobody would notice. An invented number is recognized and removed | A cited source exists, but the sentence can still be wrong |
| 21 | The threshold of "I don't know" is measured with questions, for each embedding model | Each model has its own scale, and a number chosen by eye cannot be defended | Changing the model asks for a new measure |

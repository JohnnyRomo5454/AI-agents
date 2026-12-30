import type { ProcessedDocument, TenantId, TenantStore } from "@ai-agents/contracts";
import { describe, expect, it } from "vitest";
import { OF_A_CONVERSATION } from "../src/privacy.ts";
import { blueprint, person, publishDocument, talkTo, useStorage } from "./helpers.ts";

const t = useStorage();
const at = "2026-01-05T12:00:00.000Z";

const documentOf = (id: string, conversationId?: string): ProcessedDocument => ({
  id,
  ...(conversationId === undefined ? {} : { conversationId }),
  fileName: "invoice.pdf",
  type: "invoice",
  status: "received",
  fields: {},
  failedRules: [],
  corrections: [],
  createdAt: at,
});

/** A tenant with one row in every table. */
async function fill(tenantId: TenantId) {
  const conversation = await talkTo(t.storage, tenantId, "u1");
  const conversationId = conversation.id;
  const ref = { tenantId, conversationId };
  const action = { key: `${tenantId}:k`, conversationId, runId: "run_1", tool: "book_visit", input: {} };
  await t.storage.ledger.begin(tenantId, action);
  await t.storage.approvals.set(ref, { id: "a", tool: "x", by: "staff", description: "x", input: {}, expiresAt: "2027-01-01T00:00:00Z" });
  await t.storage.reserveBudget(tenantId, 0.1);
  await t.storage.trace.record({ ...ref, runId: "run_1", index: 0, kind: "model", name: "m", startedAt: at, ms: 1, ok: true, detail: {} });
  const { jobId, messageId } = await t.storage.forTenant(tenantId, async (store) => {
    const { message } = await store.messages.add({ conversationId, author: "customer", text: "secret", citations: [], externalId: "e1" });
    await store.history.append(conversationId, "run_1", [{ role: "user", parts: [{ type: "text", text: "secret" }] }]);
    await store.documents.save(documentOf(`${tenantId}:doc`, conversationId));
    await store.costs.add({ kind: "model", provider: "mock", model: "m", costUsd: 0.1, at });
    await publishDocument(store, "secret");
    const job = await store.jobs.enqueue({ type: "answer", payload: "secret", conversationId, dedupeKey: "d1" });
    return { jobId: job.id, messageId: message.id };
  });
  await t.storage.forServer(tenantId, async (_, server) => {
    await server.deliveries.add({ id: "d1", conversationId, messageId, part: 0, text: "secret", options: [] });
    await server.events.add(conversationId, "message", { text: "secret" });
    await server.widgetKeys.save({ id: "w1", agentId: "support", allowedOrigins: [] });
    await server.connections.save({ id: "c1", channel: "telegram", agentId: "support", config: {}, secrets: "secret" });
    await server.users.save({ id: "u1", email: "owner@bright-home.test", name: "Owner", role: "owner", passwordHash: "secret" });
    await server.sessions.create("hash", "u1", "csrf", "2027-01-01T00:00:00Z");
    await server.apiKeys.create({ id: "k1", name: "key", keyHash: "hash", scopes: [] });
    await server.limits.hit("visitor:x", 60_000);
    await server.panel.noteUnanswered({ conversationId, question: "secret", topic: "secret" });
    await server.phone.startText({ id: "x1", conversationId, contact: "secret", kind: "review" });
    await server.phone.stopTexts("secret");
    await server.phone.agreeToTexts("secret", conversationId);
    await server.phone.setPassesTo("secret");
  });
  await t.storage.connections.save(tenantId, { provider: "google", status: "active", secrets: "secret", expiresAt: at, updatedAt: at });
  await t.storage.connections.addPending(tenantId, "hash", { provider: "google", verifier: "secret", expiresAt: "2027-01-01T00:00:00.000Z" });
  await t.storage.coordinator.take(tenantId, "oauth:google", "secret", 60_000);
  await t.storage.coordinator.markDone(tenantId, "move:secret");
  await t.storage.calls.open(tenantId, { callId: "erased", agentId: "support", from: "secret erased", to: "", language: "en", startedAt: at });
  await t.storage.calls.end(tenantId, "erased", { at, endedBy: "caller", transcript: [], durationSeconds: 60 }, "en");
  await t.storage.forTenant(tenantId, (store) => store.privacy.eraseCustomer("voice", "secret erased"));
  await t.storage.calls.open(tenantId, { callId: "c1", agentId: "support", from: "secret", to: "", language: "en", startedAt: at });
  await t.storage.calls.begin(tenantId, "c1", { toolCallId: "t1", tool: "book_visit", input: "secret", at, turn: 0 });
  const document = { ...documentOf(`${tenantId}:file-doc`, conversationId), createdAt: at };
  await t.storage.documents.receive(
    tenantId,
    { fileId: "f1", parts: [{ name: "secret", mediaType: "application/pdf", content: new Uint8Array([1]) }] },
    { document, work: "secret", jobs: [] },
  );
  await t.storage.documents.claim(tenantId, "secret", document.id);
  await t.admin("update jobs set status = 'dead', finished_at = $2::timestamptz, last_error = 'x' where id = $1", [jobId, at]);
  const [knowledge] = await t.admin<{ document_id: string; id: string }>("select document_id, id from knowledge_chunks where tenant_id = $1", [tenantId]);
  return { conversationId, jobId, messageId, actionKey: action.key, documentId: `${tenantId}:doc`, sourceId: knowledge?.document_id ?? "", chunkId: knowledge?.id ?? "" };
}

/** Everything that the administrator sees of one tenant. */
async function contentOf(tenantId: TenantId): Promise<Record<string, unknown[]>> {
  const tables = await t.admin<{ name: string }>("select tablename as name from pg_tables where schemaname = 'public' order by 1");
  const content: Record<string, unknown[]> = {};
  for (const { name } of tables) {
    if (name === "schema_migrations") continue;
    content[name] = await t.admin(`select * from ${name} where tenant_id = $1 order by ${name}::text`, [tenantId]);
  }
  return content;
}

describe("one tenant with the ids of another", () => {
  it("cannot read, write, change or delete anything through any method", async () => {
    const [mine, theirs] = [await t.newTenant(), await t.newTenant()];
    const { conversationId, jobId, actionKey, documentId, sourceId, chunkId } = await fill(theirs);
    const before = await contentOf(theirs);
    for (const [table, rows] of Object.entries(before)) expect(rows.length, `${table} needs a row for this test`).toBeGreaterThan(0);

    const ref = { tenantId: mine, conversationId };
    const outcome = { ok: true, content: "stolen" };
    const nothing = [null, 0, undefined];
    // With `satisfies`, a new group of methods without its attempts does not compile.
    const attempts = {
      agents: [(s) => s.agents.get("support", 2)],
      conversations: [
        (s) => s.conversations.get(conversationId),
        (s) => s.conversations.findOpen("whatsapp", "u1"),
        (s) => s.conversations.changeStatus(conversationId, "ai", "closed"),
        (s) => s.conversations.update(conversationId, { language: "es" }),
        (s) => s.conversations.setApproval(conversationId, null),
        (s) => s.conversations.takeApproval(conversationId, "a"),
        (s) => s.conversations.list({}, {}).then(({ items }) => items.length),
      ],
      messages: [
        (s) => s.messages.add({ conversationId, author: "staff", text: "x", citations: [] }),
        (s) => s.messages.recent(conversationId, 10).then(({ length }) => length),
      ],
      history: [
        (s) => s.history.append(conversationId, "run_2", []),
        (s) => s.history.get(conversationId, "run_1"),
        (s) => s.history.recent(conversationId, 10).then(({ length }) => length),
      ],
      actions: [(s) => s.actions.listOpen({}).then(({ items }) => items.length), (s) => s.actions.close(actionKey, outcome)],
      documents: [
        (s) => s.documents.get(documentId),
        (s) => s.documents.list({}, {}).then(({ items }) => items.length),
        (s) => s.documents.save(documentOf("doc_2", conversationId)),
      ],
      knowledge: [
        (s) => s.knowledge.get(sourceId),
        (s) => s.knowledge.list({}, {}).then(({ items }) => items.length),
        (s) => s.knowledge.open(sourceId, 1),
        (s) => s.knowledge.remove(sourceId),
        (s) => s.knowledge.fail(sourceId, 1, "stolen"),
        (s) => s.knowledge.saveChunks(sourceId, 1, [{ text: "x", headingPath: "", locator: "", textHash: "h", words: "x" }], ["stolen"]),
        (s) => s.knowledge.saveVectors("m2", [{ chunkId, vector: [1, 0, 0] }]),
        (s) => s.knowledge.publish(sourceId, 1).then(() => undefined),
        (s) => s.knowledge.withoutVector("m2", { documentId: sourceId, version: 1 }, 10).then(({ length }) => length),
        (s) => s.knowledge.withoutVector("m2", "live", 10).then(({ length }) => length),
        (s) => s.knowledge.activeModel("m1").then(() => undefined),
        (s) => s.knowledge.activate("m2").then(() => undefined),
        (s) =>
          s.knowledge
            .search({ collections: ["services"], model: "m1", vector: [1, 0, 0], words: [{ word: "secret", weight: 1 }], limit: 5 })
            .then(({ length }) => length),
        (s) =>
          s.knowledge
            .add({ collection: "services", title: "Prices", type: "text", contentHash: "other", content: new Uint8Array([2]) })
            .then(({ created }) => (created ? undefined : "it found the one of another tenant")),
      ],
      jobs: [
        (s) => s.jobs.listDead({}).then(({ items }) => items.length),
        (s) => s.jobs.retry(jobId),
        (s) => s.jobs.enqueue({ type: "answer", payload: null, conversationId }),
      ],
      costs: [(s) => s.costs.totalSince("2000-01-01T00:00:00Z")],
      privacy: [(s) => s.privacy.eraseCustomer("whatsapp", "u1").then((counts) => Object.values(counts).reduce((a, b) => a + b, 0))],
    } satisfies Record<keyof TenantStore, ((store: TenantStore) => Promise<unknown>)[]>;

    for (const attempt of Object.values(attempts).flat()) {
      const result = await t.storage.forTenant(mine, attempt).catch((error: unknown) => error);
      if (result instanceof Error) expect(result, String(attempt)).toMatchObject({ code: "not_found" });
      else expect(nothing, String(attempt)).toContain(result);
    }

    await t.storage.forServer(mine, async (_, { phone }) => {
      expect(await phone.usage("2000-01-01T00:00:00Z", "2100-01-01T00:00:00Z")).toMatchObject({ calls: 0, seconds: 0 });
      expect(await phone.between("2000-01-01T00:00:00Z", "2100-01-01T00:00:00Z")).toEqual([]);
      expect(await phone.lastText("secret", "review")).toBeNull();
      expect(await phone.wantsNoTexts("secret")).toBe(false);
      expect(await phone.agreedToTexts("secret")).toBeNull();
      expect(await phone.passesTo()).toBeNull();
      expect(await phone.tell("c1", "hash")).toBe("same");
      await phone.allowTexts("secret");
      await phone.endText("x1", "refused");
      await phone.forgetText("x1");
    });
    await expect(t.storage.forServer(mine, (_, { phone }) => phone.startText({ id: "x2", conversationId, contact: "c", kind: "review" }))).rejects.toMatchObject({ code: "not_found" });
    await expect(t.storage.forServer(mine, (_, { phone }) => phone.agreeToTexts("secret", conversationId))).rejects.toMatchObject({ code: "not_found" });
    expect(await t.storage.calls.get(mine, "c1")).toBeNull();
    expect(await t.storage.approvals.get(ref)).toBeNull();
    expect(await t.storage.approvals.take(ref, "a")).toBeNull();
    await expect(t.storage.approvals.set(ref, { id: "b", tool: "x", by: "staff", description: "x", input: {}, expiresAt: at })).rejects.toMatchObject({ code: "not_found" });
    expect(await t.storage.ledger.ofConversation(ref)).toEqual([]);
    await t.storage.ledger.finish(mine, actionKey, outcome);
    const stolen = { key: "k2", conversationId, runId: "r", tool: "x", input: {} };
    await expect(t.storage.ledger.begin(mine, stolen)).rejects.toMatchObject({ code: "not_found" });
    const step = { ...ref, runId: "r", index: 0, kind: "model" as const, name: "m", startedAt: at, ms: 1, ok: true, detail: {} };
    await expect(t.storage.trace.record(step)).rejects.toMatchObject({ code: "not_found" });

    expect(await t.storage.connections.get(mine, "google")).toBeNull();
    expect(await t.storage.connections.list(mine)).toEqual([]);
    expect(await t.storage.connections.takePending(mine, "hash")).toBeNull();
    await t.storage.connections.delete(mine, "google");
    await t.storage.coordinator.release(mine, "oauth:google", "secret");
    expect(await t.storage.coordinator.isDone(mine, "move:secret")).toBe(false);
    expect(await contentOf(theirs)).toEqual(before);
  });

  it("can use the same ids and keys for its own rows", async () => {
    const [a, b] = [await t.newTenant(), await t.newTenant()];
    const save = (tenantId: TenantId, fileName: string) =>
      t.storage.forTenant(tenantId, (store) => store.documents.save({ ...documentOf("doc_1"), fileName }));
    await save(a, "a.pdf");
    await save(b, "b.pdf");
    expect((await t.storage.forTenant(a, (store) => store.documents.get("doc_1")))?.fileName).toBe("a.pdf");
    const enqueue = (tenantId: TenantId) => t.storage.forTenant(tenantId, (store) => store.jobs.enqueue({ type: "x", payload: 1, dedupeKey: "same" }));
    expect([(await enqueue(a)).created, (await enqueue(b)).created, (await enqueue(b)).created]).toEqual([true, true, false]);
  });
});

describe("the database, also when the code forgets the tenant", () => {
  const asRole = <T>(role: string, tenantId: string | undefined, text: string) =>
    t.db.transaction(async (sql) => {
      await sql.query("select set_config('role', $1, true)", [role]);
      if (tenantId !== undefined) await sql.query("select set_config('app.tenant_id', $1, true)", [tenantId]);
      return sql.query<T>(text);
    });

  it("gives zero rows without a tenant, also in a connection that had one before", async () => {
    const tenantId = await t.newTenant();
    await fill(tenantId);
    for (const table of Object.keys(await contentOf(tenantId))) {
      expect((await asRole("ai_agents_app", undefined, `select * from ${table}`)).rows, table).toEqual([]);
      expect((await asRole("ai_agents_app", "", `select * from ${table}`)).rows, table).toEqual([]);
      expect((await asRole("ai_agents_app", tenantId, `select * from ${table}`)).rows.length, table).toBeGreaterThan(0);
    }
  });

  it("rejects a row for another tenant, and changes none", async () => {
    const [mine, theirs] = [await t.newTenant(), await t.newTenant()];
    await fill(theirs);
    const insert = `insert into documents (tenant_id, id, status, document, created_at) values ('${theirs}', 'x', 'received', '{}', now())`;
    await expect(asRole("ai_agents_app", mine, insert)).rejects.toMatchObject({ code: "forbidden" });
    expect((await asRole("ai_agents_app", mine, "delete from conversations")).count).toBe(0);
    expect((await asRole("ai_agents_app", mine, "update documents set status = 'rejected'")).count).toBe(0);
    await talkTo(t.storage, mine);
    await expect(asRole("ai_agents_app", mine, `update conversations set tenant_id = '${theirs}'`)).rejects.toMatchObject({ code: "forbidden" });
  });

  it("does not let the program change a saved agent or its own costs", async () => {
    const tenantId = await t.newTenant();
    for (const text of ["update agent_versions set version = 9", "delete from agent_versions", "delete from costs", "update costs set cost_usd = 0"]) {
      await expect(asRole("ai_agents_app", tenantId, text), text).rejects.toMatchObject({ code: "forbidden" });
    }
  });

  it("lets the worker see only the jobs, and of the tenants only their ids", async () => {
    const tenantId = await t.newTenant();
    await fill(tenantId);
    expect((await asRole("ai_agents_worker", undefined, "select * from jobs")).rows.length).toBeGreaterThan(0);
    expect((await asRole("ai_agents_worker", undefined, "select tenant_id from tenants")).rows.length).toBeGreaterThan(0);
    for (const table of ["messages", "conversations", "history", "documents", "costs", "tenants", "schema_migrations"]) {
      await expect(asRole("ai_agents_worker", tenantId, `select * from ${table}`), table).rejects.toMatchObject({ code: "forbidden" });
    }
    await expect(asRole("ai_agents_app", tenantId, "select * from claim_job('{}', now(), now())")).rejects.toMatchObject({ code: "forbidden" });
  });
});

/** Read from the catalog of Postgres, so a future table that forgets something fails here. */
describe("every table", () => {
  const WITHOUT_TENANT = ["schema_migrations"];

  it("has a tenant that cannot be empty, and forced row-level security with exactly the expected policies", async () => {
    const tables = await t.admin<{ name: string; enabled: boolean; forced: boolean; tenant: boolean | null }>(
      `select c.relname as name, c.relrowsecurity as enabled, c.relforcerowsecurity as forced,
         (select a.attnotnull from pg_attribute a where a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped) as tenant
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where c.relkind in ('r', 'p', 'm', 'f') and n.nspname not in ('pg_catalog', 'information_schema') and n.nspname not like 'pg\\_%'`,
    );
    const withData = tables.filter(({ name }) => !WITHOUT_TENANT.includes(name));
    expect(withData.length).toBeGreaterThanOrEqual(12);
    for (const table of withData) expect(table).toMatchObject({ enabled: true, forced: true, tenant: true });

    const policies = await t.admin<{ table: string; policy: string; roles: string; using: string; check: string | null }>(
      `select tablename as table, policyname as policy, array_to_string(roles, ',') as roles, qual as using, with_check as check from pg_policies`,
    );
    const own = "(tenant_id = current_setting('app.tenant_id'::text, true))";
    for (const { name } of withData) {
      expect(policies.filter(({ table, roles }) => table === name && roles === "ai_agents_app")).toEqual([
        { table: name, policy: "tenant_isolation", roles: "ai_agents_app", using: own, check: own },
      ]);
    }
    const others = policies.filter(({ roles }) => roles !== "ai_agents_app").map(({ table, roles }) => `${roles} ${table}`);
    expect(others.sort()).toEqual(["ai_agents_worker jobs", "ai_agents_worker tenants"]);
  });

  it("starts its indexes with the tenant", async () => {
    const wrong = await t.admin(
      `select i.indexrelid::regclass::text as index from pg_index i
       join pg_class c on c.oid = i.indrelid join pg_namespace n on n.oid = c.relnamespace
       left join pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[0]
       where n.nspname = 'public' and c.relname <> 'schema_migrations' and a.attname is distinct from 'tenant_id'`,
    );
    expect(wrong).toEqual([]);
  });

  it("points to another one always with the tenant", async () => {
    const keys = await t.admin<{ definition: string }>("select pg_get_constraintdef(oid) as definition from pg_constraint where contype = 'f'");
    expect(keys.length).toBeGreaterThan(0);
    for (const { definition } of keys) expect(definition).toMatch(/^FOREIGN KEY \(tenant_id(, \w+)*\) REFERENCES \w+\(tenant_id/);
  });

  it("with a conversation disappears with it, and is counted when a person is deleted", async () => {
    const tables = await t.admin<{ name: string; definition: string | null }>(
      `select c.relname as name, (
         select pg_get_constraintdef(k.oid) from pg_constraint k
         where k.conrelid = c.oid and k.contype = 'f' and k.confrelid = 'conversations'::regclass
       ) as definition
       from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attname = 'conversation_id'
       where c.relkind = 'r' and c.relnamespace = 'public'::regnamespace`,
    );
    expect(tables.map(({ name }) => name).sort()).toEqual([...OF_A_CONVERSATION].sort());
    for (const { definition } of tables) expect(definition).toMatch(/ON DELETE CASCADE$/);
  });

  it("is used through roles that cannot skip any of this", async () => {
    const roles = await t.admin(
      "select rolname, rolsuper, rolbypassrls, rolcanlogin, rolcreaterole from pg_roles where rolname like 'ai\\_agents\\_%' order by 1",
    );
    const none = { rolsuper: false, rolbypassrls: false, rolcanlogin: false, rolcreaterole: false };
    expect(roles).toEqual([
      { rolname: "ai_agents_app", ...none },
      { rolname: "ai_agents_worker", ...none },
    ]);
    const owned = await t.admin("select relname from pg_class where relowner in ('ai_agents_app'::regrole, 'ai_agents_worker'::regrole)");
    expect(owned).toEqual([]);
  });
});

describe("the code that uses the storage", () => {
  it("cannot use a store after its transaction ended", async () => {
    const tenantId = await t.newTenant();
    const leaked = await t.storage.forTenant(tenantId, async (store) => ({ store }));
    await expect(leaked.store.conversations.list({}, {})).rejects.toMatchObject({ code: "internal" });
  });

  it("cannot open a transaction inside another, and can right after it", async () => {
    const [a, b] = [await t.newTenant(), await t.newTenant()];
    const inside = (tenantId: TenantId) => t.storage.forTenant(a, () => t.storage.forTenant(tenantId, async () => "never"));
    await expect(inside(a)).rejects.toMatchObject({ code: "internal" });
    await expect(inside(b)).rejects.toMatchObject({ code: "forbidden" });
    expect(await t.storage.forTenant(b, async () => "yes")).toBe("yes");
  });

  it("works for one tenant only when it runs inside it", async () => {
    const [a, b] = [await t.newTenant(), await t.newTenant()];
    await t.storage.insideTenant(a, async () => {
      expect(await t.storage.forTenant(a, async () => 1)).toBe(1);
      expect(await t.storage.forTenant(a, async () => 2)).toBe(2);
      await expect(t.storage.forTenant(b, async () => 3)).rejects.toMatchObject({ code: "forbidden" });
      await expect(t.storage.reserveBudget(b, 0.1)).rejects.toMatchObject({ code: "forbidden" });
    });
  });

  it.each(["", " ", "a\0", "a b", "../a", "x".repeat(65)])("cannot use %j as a tenant", async (tenantId) => {
    await expect(t.storage.forTenant(tenantId as TenantId, async () => 1)).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("needs a tenant that exists to write", async () => {
    const nobody = "nobody" as TenantId;
    await expect(t.storage.forTenant(nobody, (store) => store.agents.save(blueprint))).rejects.toMatchObject({ code: "not_found" });
    await expect(t.storage.reserveBudget(nobody, 0)).rejects.toMatchObject({ code: "not_found" });
    expect(await t.storage.getTenant(nobody)).toBeNull();
    expect((await t.storage.forTenant(nobody, (store) => store.conversations.list({}, {}))).items).toEqual([]);
    await expect(t.storage.forTenant(nobody, (store) => store.conversations.create(person("u1")))).rejects.toMatchObject({ code: "not_found" });
  });
});

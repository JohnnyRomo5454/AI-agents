/* The doors of the documents: what each role can do, what one business sees, and the whole way through. */
import type { ProcessedDocument, TenantId } from "@ai-agents/contracts";
import { samples } from "@ai-agents/document-reader/testing";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { brightHome } from "../src/index.ts";
import { createWorld } from "./world.ts";

const READER = brightHome.reader;

const fileOf = (name: string) => (samples().find((sample) => sample.name === name)?.files ?? []).map(({ name: file, content }) => ({ name: file, content: Buffer.from(content).toString("base64") }));

async function office(reader = READER) {
  const world = await createWorld({}, { ...brightHome, ...(reader === undefined ? {} : { reader }) });
  const documents = world.assembly.createDocumentWorker();
  if (documents === undefined) throw new Error("This server reads documents");
  const staff = await world.staff();
  const send = async (name: string) => {
    const response = await staff.post("/v1/documents", { files: fileOf(name) });
    expect(response.status, name).toBe(202);
    return ((await response.json()) as { created: boolean; document: ProcessedDocument }).document;
  };
  const get = async (id: string) => (await (await staff.get(`/v1/documents/${id}`)).json()) as ProcessedDocument;
  return { world, staff, send, get, work: () => documents.runDue() };
}

const code = async (response: Response | Promise<Response>) => {
  const done = await response;
  return [done.status, ((await done.json()) as { error: { code: string } }).error.code];
};

describe("documents through the API", () => {
  it("takes a file, reads it, and gives the approved ones as CSV and JSON", async () => {
    const { staff, send, get, work } = await office();
    const sent = await send("invoice-acme");
    expect(sent.status).toBe("received");
    expect((await send("invoice-acme")).id).toBe(sent.id);
    await work();

    const read = await get(sent.id);
    expect(read).toMatchObject({ type: "invoice", status: "approved" });
    expect(read.fields.total?.evidence?.quote).toContain("Total");

    const csv = await staff.get("/v1/documents/export");
    expect(csv.headers.get("content-type")).toContain("text/csv");
    expect(csv.headers.get("content-disposition")).toContain("documents.csv");
    expect((await csv.text()).split("\n")[0]).toContain("supplier");
    expect(await (await staff.get("/v1/documents/export?format=json&type=invoice")).json()).toHaveLength(1);
    expect(await (await staff.get("/v1/documents/export?format=json&type=intake-form")).json()).toEqual([]);
    const list = (await (await staff.get("/v1/documents?status=approved")).json()) as { items: ProcessedDocument[] };
    expect(list.items.map(({ id }) => id)).toEqual([sent.id]);
  });

  it("lets a person correct and approve, and measures what was right", async () => {
    const { staff, send, get, work } = await office();
    const sent = await send("invoice-wrong-total");
    await work();
    const waiting = await get(sent.id);
    expect(waiting.status).toBe("needs_review");

    const total = Number(waiting.fields.subtotal?.value) + Number(waiting.fields.tax?.value ?? 0);
    const corrected = (await (await staff.post(`/v1/documents/${sent.id}/fields`, { corrections: [{ field: "total", value: total.toFixed(2) }] })).json()) as ProcessedDocument;
    expect(corrected.failedRules).toEqual([]);
    expect(corrected.corrections[0]?.by).toMatch(/^user:/);
    expect(await code(staff.post(`/v1/documents/${sent.id}/approve`, { revision: waiting.revision }))).toEqual([409, "conflict"]);
    expect((await staff.post(`/v1/documents/${sent.id}/approve`, { revision: corrected.revision, note: "Checked with the supplier" })).status).toBe(200);
    expect(await (await staff.get("/v1/documents/accuracy")).json()).toMatchObject({ documents: 1, fields: { "invoice.total": { read: 1, corrected: 1 } } });
  });

  it("lets a person reject, say the type, and be told when nothing failed", async () => {
    const { staff, send, get, work } = await office();
    const letter = await send("letter");
    await work();
    expect(await code(staff.post(`/v1/documents/${letter.id}/retry`))).toEqual([409, "conflict"]);
    expect(await code(staff.post(`/v1/documents/${letter.id}/type`, { type: "recipe" }))).toEqual([400, "invalid_input"]);
    expect((await staff.post(`/v1/documents/${letter.id}/type`, { type: "invoice" })).status).toBe(200);
    await work();
    expect((await get(letter.id)).status).toBe("needs_review");
    expect((await staff.post(`/v1/documents/${letter.id}/reject`, { note: "It is a letter" })).status).toBe(200);
    expect(await get(letter.id)).toMatchObject({ status: "rejected", decision: { note: "It is a letter" } });
  });

  it("refuses what it cannot read, what is too large and what does not exist", async () => {
    const { staff, world } = await office();
    const text = Buffer.from("just some text").toString("base64");
    expect(await code(staff.post("/v1/documents", { files: [{ name: "invoice.pdf", content: text }] }))).toEqual([400, "invalid_input"]);
    expect(await code(staff.post("/v1/documents", { files: [{ name: "a.pdf", content: "%%%" }] }))).toEqual([400, "invalid_input"]);
    expect(await code(staff.post("/v1/documents", { files: fileOf("invoice-acme"), conversationId: "conv_nobody" }))).toEqual([404, "not_found"]);
    expect(await code(staff.post("/v1/documents", { files: [{ name: "a.pdf", content: "A".repeat(23_000_000) }] }))).toEqual([413, "invalid_input"]);
    expect(await code(staff.post("/v1/documents/doc_1/reject", { note: "x".repeat(100_000) }))).toEqual([413, "invalid_input"]);
    expect(await code(staff.get("/v1/documents/doc_nobody"))).toEqual([404, "not_found"]);
    // Without a session nothing of the body is read.
    expect(await code(world.request("/v1/documents", world.json({ files: fileOf("invoice-acme") })))).toEqual([401, "unauthorized"]);
  });

  it("gives each role and each key only what it can do", async () => {
    const { world, staff, send, work } = await office();
    const sent = await send("invoice-wrong-total");
    await work();
    const made = (await (await staff.post("/v1/panel/api-keys", { name: "Scanner", scopes: ["read", "write"] })).json()) as { key: string };
    const asKey = (path: string, body?: unknown) =>
      world.request(path, body === undefined ? { headers: { authorization: `Bearer ${made.key}` } } : world.json(body, { authorization: `Bearer ${made.key}` }));

    expect((await asKey("/v1/documents", { files: fileOf("contract") })).status).toBe(202);
    expect((await asKey(`/v1/documents/${sent.id}`)).status).toBe(200);
    expect(await code(asKey(`/v1/documents/${sent.id}/approve`, { revision: 1, anyway: true }))).toEqual([403, "forbidden"]);
    expect(await code(asKey(`/v1/documents/${sent.id}/reject`, {}))).toEqual([403, "forbidden"]);
    expect(await code(world.request(`/v1/documents/${sent.id}/reject`, world.json({}, { cookie: staff.headers.cookie })))).toEqual([403, "forbidden"]);
  });

  it("shows a business nothing of another", async () => {
    const { world, send, work } = await office();
    const sent = await send("invoice-acme");
    await work();
    const other = "other-business" as TenantId;
    await world.runtime.storage.saveTenant(other, { name: "Other", dailyBudgetUsd: 5, retentionDays: null });
    await world.runtime.storage.forServer(other, async (_, server) =>
      server.apiKeys.create({ id: "k1", name: "k", keyHash: createHash("sha256").update("secret-of-the-other").digest("hex"), scopes: ["read", "write", "approve"] }),
    );
    const theirs = { authorization: `Bearer ak.${Buffer.from(other).toString("base64url")}.k1.secret-of-the-other` };

    expect(await code(world.request(`/v1/documents/${sent.id}`, { headers: theirs }))).toEqual([404, "not_found"]);
    expect(await (await world.request("/v1/documents", { headers: theirs })).json()).toEqual({ items: [] });
    expect(await (await world.request("/v1/documents/export?format=json", { headers: theirs })).json()).toEqual([]);
    expect(await code(world.request(`/v1/documents/${sent.id}/reject`, world.json({}, theirs)))).toEqual([404, "not_found"]);
  });

  it("is not there on a server that does not read documents", async () => {
    const { reader: _, ...business } = brightHome;
    const world = await createWorld({}, business);
    expect(world.assembly.createDocumentWorker()).toBeUndefined();
    const staff = await world.staff();
    expect((await staff.get("/v1/documents")).status).toBe(404);
  });
});

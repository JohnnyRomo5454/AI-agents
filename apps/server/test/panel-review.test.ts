/* The panel: two changes at once, somebody demoted, repeated answers, another business and Spanish. */
import type { TenantId } from "@ai-agents/contracts";
import { describe, expect, it } from "vitest";
import { brightHome } from "../src/index.ts";
import { hashPassword } from "../src/secrets.ts";
import { createWorld, type World } from "./world.ts";

const read = async <T>(response: Response | Promise<Response>): Promise<T> => (await (await response).json()) as T;

async function office() {
  const world = await createWorld({}, brightHome);
  const owner = await world.staff();
  const ask = async (id: string, text: string) => {
    const visitor = await world.visitor();
    await visitor.say(id, text);
    await world.run();
  };
  return { world, owner, ask };
}

async function colleague(world: World, name: string, role: "agent" | "viewer" | "owner", tenantId = world.tenantId) {
  const email = `${name.toLowerCase()}@bright-home.test`;
  const passwordHash = await hashPassword("a-long-password");
  await world.runtime.storage.forServer(tenantId, (_, server) => server.users.save({ id: name, email, name, role, passwordHash }));
  return world.staff({ widgetKey: "", owner: { business: tenantId, email, password: "a-long-password" } });
}

interface Topics {
  items: { topic: string; question: string; times: number }[];
}

describe("the panel, at its edges", () => {
  it("the settings and the budget saved at the same time are both kept", async () => {
    const { owner } = await office();
    const done = await Promise.all([
      owner.post("/v1/panel/settings", { name: "Bright Home Two", retentionDays: 45 }),
      owner.post("/v1/panel/budget", { dailyBudgetUsd: 7, alertShare: 0.5 }),
    ]);
    expect(done.map(({ status }) => status)).toEqual([200, 200]);
    const { business } = await read<{ business: Record<string, unknown> }>(owner.get("/v1/panel/settings"));
    expect(business).toEqual({ name: "Bright Home Two", retentionDays: 45, dailyBudgetUsd: 7, alertShare: 0.5 });
  });

  it("somebody who is demoted cannot write with the session that was open", async () => {
    const { world, owner, ask } = await office();
    const ana = await colleague(world, "Ana", "agent");
    await ask("m1", "I want to talk to a person");
    const [{ id } = { id: "" }] = (await read<{ items: { id: string }[] }>(owner.get("/v1/panel/conversations"))).items;
    expect((await owner.post("/v1/panel/team/Ana/role", { role: "viewer" })).status).toBe(200);
    expect((await ana.post(`/v1/conversations/${id}/take`)).status).toBe(403);
  });

  it("answering the same question twice at once adds it once", async () => {
    const { world, owner, ask } = await office();
    await ask("m1", "Do you repair swimming pools?");
    const [{ topic, question } = { topic: "", question: "" }] = (await read<Topics>(owner.get("/v1/panel/unanswered"))).items;
    const answer = () => owner.post("/v1/panel/unanswered/answer", { topic, question, answer: "Yes, on Fridays.", collection: "public" });
    const done = await Promise.all([answer(), answer()]);
    await world.run();
    const { items } = await read<{ items: { title: string }[] }>(owner.get("/v1/panel/knowledge"));
    expect(done.map(({ status }) => status)).toEqual([202, 202]);
    expect(items.filter(({ title }) => title.startsWith("Answer:"))).toHaveLength(1);
  });

  it("another business cannot dismiss a question of this one, even with its words", async () => {
    const { world, owner, ask } = await office();
    await ask("m1", "Do you repair swimming pools?");
    const [{ topic } = { topic: "" }] = (await read<Topics>(owner.get("/v1/panel/unanswered"))).items;
    const other = "harbor" as TenantId;
    await world.runtime.storage.saveTenant(other, { name: "Harbor", dailyBudgetUsd: 1, retentionDays: 30 });
    const hal = await colleague(world, "Hal", "owner", other);
    expect((await hal.post("/v1/panel/unanswered/dismiss", { topic })).status).toBe(200);
    expect((await read<Topics>(owner.get("/v1/panel/unanswered"))).items).toHaveLength(1);
  });

  it("the same question in Spanish, with and without accents and signs, is one", async () => {
    const { owner, ask } = await office();
    await ask("m1", "¿Reparan lavadoras?");
    await ask("m2", "reparan   LAVADORAS");
    await ask("m3", "¿Reparan lavadorás?");
    const { items } = await read<Topics>(owner.get("/v1/panel/unanswered"));
    expect(items.map(({ times }) => times)).toEqual([3]);
  });

  it("a closed conversation takes no reply and no new owner", async () => {
    const { owner, ask } = await office();
    await ask("m1", "I want to talk to a person");
    const [{ id } = { id: "" }] = (await read<{ items: { id: string }[] }>(owner.get("/v1/panel/conversations"))).items;
    expect((await owner.post(`/v1/conversations/${id}/close`)).status).toBe(200);
    expect((await owner.post(`/v1/conversations/${id}/close`)).status).toBe(200);
    expect((await owner.post(`/v1/conversations/${id}/take`, { force: true })).status).toBe(409);
    expect((await owner.post(`/v1/conversations/${id}/reply`, { text: "late" }, { "idempotency-key": "z" })).status).toBe(409);
  });

  it("the same email in another case is the same person", async () => {
    const { world, owner } = await office();
    await colleague(world, "Ana", "agent");
    expect((await owner.post("/v1/panel/team", { name: "Ana again", email: "ANA@bright-home.test", role: "viewer" })).status).toBe(409);
  });

  it("a period without anything gives zeros", async () => {
    const { owner } = await office();
    const { totals } = await read<{ totals: Record<string, number> }>(owner.get("/v1/panel/overview?days=1"));
    expect(totals).toMatchObject({ conversations: 0, resolvedByAi: 0, passedToPeople: 0, unansweredQuestions: 0 });
  });
});

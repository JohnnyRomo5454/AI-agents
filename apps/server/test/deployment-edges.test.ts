/* Attempts that the first tests of deployment did not make. */
import { describe, expect, it } from "vitest";
import type { TenantId } from "@ai-agents/contracts";
import { createBusiness, readConfig } from "../src/index.ts";
import { brightHome } from "../src/demo/bright-home.ts";
import { createWorld } from "./world.ts";

const juniper = { id: "juniper-dental", name: "Juniper Dental", about: "A dental clinic on Alder Street.", ownerEmail: "owner@juniper-dental.test", site: "https://juniper-dental.test" };

describe("creating a business again", () => {
  it("with the same owner changes nothing", async () => {
    const world = await createWorld({}, brightHome);
    expect((await createBusiness(world.assembly, juniper)).password).toBeDefined();
    expect((await createBusiness(world.assembly, juniper)).password).toBeUndefined();
  });

  it("with the name of another business and a new owner does not give that person its data", async () => {
    const world = await createWorld({}, brightHome);
    await createBusiness(world.assembly, juniper);
    const other = { ...juniper, name: "Harbor Cafe", about: "A cafe next to the harbor.", ownerEmail: "owner@harbor-cafe.test", site: "https://harbor-cafe.test" };
    await expect(createBusiness(world.assembly, other)).rejects.toMatchObject({ code: "conflict" });
    const tenantId = juniper.id as TenantId;
    expect(await world.runtime.storage.forServer(tenantId, (_, server) => server.users.byEmail(other.ownerEmail))).toBeNull();
    expect(await world.runtime.storage.forTenant(tenantId, async (store) => (await store.knowledge.list({}, { limit: 50 })).items.map(({ title }) => title))).toEqual(["About Juniper Dental"]);
  });
});

describe("variables that a server has for other things", () => {
  it.each(["DATABASE_PORT", "DATABASE_SSL", "DATABASE_HOST", "DATABASE_NAME", "SERVER_PORT", "PANEL_DATA", "HOSTNAME", "LOG_FILE", "NODE_ENV"])("starts with %s", (name) => {
    expect(() => readConfig({ [name]: "5432" })).not.toThrow();
  });

  it.each(["DATABSE_URL", "DATABASE_URI", "SERVER_SECRE", "ANTHROPIC_APIKEYS", "WORKER_CONCURENCY"])("still refuses %s", (name) => {
    expect(() => readConfig({ [name]: "something" })).toThrow(/written wrong/);
  });

  it("answers no phone when it says no, although the folder is there", () => {
    expect(readConfig({ BUSINESSES_DIR: "/app/businesses", ANSWER_PHONES: "no" }).BUSINESSES_DIR).toBeUndefined();
    expect(readConfig({ BUSINESSES_DIR: "/app/businesses", ANSWER_PHONES: "yes" }).BUSINESSES_DIR).toBe("/app/businesses");
    expect(() => readConfig({ ANSWER_PHONES: "maybe" })).toThrow("ANSWER_PHONES");
  });
});

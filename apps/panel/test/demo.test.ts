/* The two invented businesses that `npm run seed` writes, on a database that is kept in a folder. */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { folderSecret, openWorld, type World } from "../demo/world.ts";

const count = (world: World) =>
  world.db.transaction(async (tx) => {
    const { rows } = await tx.query<Record<string, number | string>>(
      `select tenant_id,
              count(*)::int as conversations,
              count(*) filter (where channel = 'voice')::int as calls,
              (select count(*)::int from documents d where d.tenant_id = c.tenant_id) as documents,
              (select count(distinct topic)::int from unanswered_questions u where u.tenant_id = c.tenant_id) as unanswered
         from conversations c group by tenant_id order by tenant_id`,
    );
    return rows;
  });

describe("the data of the demo", () => {
  it("is a month of two businesses, and seeding again changes nothing", async () => {
    const root = await mkdtemp(join(tmpdir(), "panel-data-"));
    const folder = join(root, "data");
    try {
      const options = { folder, serverSecret: await folderSecret(folder), logLevel: "error" as const };
      const first = await openWorld(options);
      expect(first.seeded).toBe(true);
      const written = await count(first);
      await first.close();

      const [brightHome, harborDental] = written;
      expect(brightHome).toMatchObject({ tenant_id: "bright-home", unanswered: 4 });
      expect(harborDental).toMatchObject({ tenant_id: "harbor-dental" });
      expect(Number(brightHome?.conversations)).toBeGreaterThan(80);
      expect(Number(brightHome?.calls)).toBeGreaterThan(10);
      expect(Number(brightHome?.documents)).toBe(24);
      expect(Number(harborDental?.conversations)).toBeGreaterThan(30);

      const again = await openWorld(options);
      expect(again.seeded).toBe(false);
      expect(await count(again)).toEqual(written);
      // The secret of the folder is the same one, or what it encrypted would not open.
      expect(await folderSecret(folder)).toBe(options.serverSecret);
      await again.close();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 240_000);
});

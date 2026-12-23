import type { Transaction } from "@electric-sql/pglite";
import { databaseError, guardTransaction, type Database, type Sql } from "./database.ts";

/**
 * Postgres inside this process, for tests and demos: nothing to install. In memory, or in a folder to keep the data.
 * It has one connection, so the transactions run one after another.
 */
export async function openPglite(folder?: string): Promise<Database> {
  const { PGlite } = await import("@electric-sql/pglite");
  const { vector } = await import("@electric-sql/pglite-pgvector");
  const db = await PGlite.create({ extensions: { vector }, ...(folder === undefined ? {} : { dataDir: folder }) });

  const sqlOf = (tx: Transaction): Sql => ({
    query: async <Row>(text: string, params: readonly unknown[] = []) => {
      const { rows, affectedRows } = await tx.query<Row>(text, [...params]);
      return { rows, count: affectedRows || rows.length };
    },
    script: async (text) => void (await tx.exec(text)),
  });

  return {
    name: "pglite",
    transaction: async (work) => {
      try {
        return await db.transaction((tx) => guardTransaction(sqlOf(tx), work));
      } catch (error) {
        throw databaseError(error);
      }
    },
    close: () => db.close(),
  };
}

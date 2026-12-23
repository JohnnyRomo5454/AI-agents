import type { Logger } from "@ai-agents/core";
import type { PoolConfig } from "pg";
import { databaseError, guardTransaction, type Database, type Sql } from "./database.ts";

export interface PostgresOptions {
  url: string;
  logger: Logger;
  /** Connections of this process. Default 10. */
  max?: number;
  /** Default 30 seconds. Migrations have no limit. */
  statementTimeoutMs?: number;
  ssl?: PoolConfig["ssl"];
}

/** The real one. Also works through a pooler in transaction mode: nothing is stored in the connection. */
export async function openPostgres(options: PostgresOptions): Promise<Database> {
  const { url, logger, max = 10, statementTimeoutMs = 30_000, ssl } = options;
  const { default: pg } = await import("pg");
  const pool = new pg.Pool({
    connectionString: url,
    max,
    connectionTimeoutMillis: 10_000,
    ...(ssl === undefined ? {} : { ssl }),
  });
  // Without a listener, a connection lost while idle would stop the process.
  pool.on("error", (error) => logger.warn("An idle database connection was lost", { error: databaseError(error) }));

  return {
    name: "postgres",
    transaction: async (work) => {
      const client = await pool.connect().catch((error: unknown) => {
        throw databaseError(error);
      });
      // The same when it is lost between two queries. The next query reports it.
      const ignore = (): void => undefined;
      client.on("error", ignore);
      let broken: Error | undefined;
      const sql: Sql = {
        query: async <Row>(text: string, params: readonly unknown[] = []) => {
          const { rows, rowCount } = await client.query(text, [...params]);
          return { rows: rows as Row[], count: rowCount ?? rows.length };
        },
        script: async (text) => void (await client.query(text)),
      };
      try {
        await client.query("begin");
        // `idle_in_transaction` frees the locks of a process that stopped halfway.
        await client.query(
          "select set_config('statement_timeout', $1, true), set_config('idle_in_transaction_session_timeout', $1, true)",
          [String(statementTimeoutMs)],
        );
        const result = await guardTransaction(sql, work);
        await client.query("commit");
        return result;
      } catch (error) {
        // A connection that cannot even undo is not given back: the next one would inherit the transaction.
        await client.query("rollback").catch((cause: unknown) => (broken = databaseError(cause)));
        throw databaseError(error);
      } finally {
        client.off("error", ignore);
        client.release(broken);
      }
    },
    close: () => pool.end(),
  };
}

import { AppError, type ErrorCode } from "@ai-agents/contracts";
import { toAppError } from "@ai-agents/core";

/** The little that this package needs from a database driver. */

export interface QueryResult<Row> {
  rows: Row[];
  /** Rows returned or changed. */
  count: number;
}

export interface Sql {
  query<Row = Record<string, unknown>>(text: string, params?: readonly unknown[]): Promise<QueryResult<Row>>;
  /** Several statements at once, without parameters: only for migrations. */
  script(text: string): Promise<void>;
}

export interface Database {
  readonly name: string;
  /** Commits when `work` ends well, and undoes everything when it does not. */
  transaction<T>(work: (sql: Sql) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

const CODES: Readonly<Record<string, ErrorCode>> = {
  "23505": "conflict", // unique
  "23503": "not_found", // foreign key
  "23502": "invalid_input", // not null
  "23514": "invalid_input", // check
  "42501": "forbidden", // privileges and row-level security
  "54000": "invalid_input", // too long for an index
  "57014": "timeout", // statement timeout
  "55P03": "unavailable", // lock timeout
  "40001": "unavailable", // serialization
  "40P01": "unavailable", // deadlock
  "25P03": "unavailable", // idle in transaction
};
/** Classes of errors that trying again can solve: connection, resources and shutdown. */
const TEMPORARY = /^(08|53|57)/;

/**
 * The messages of Postgres can carry the values of a row, and an `AppError` ends up in the logs. So only the code
 * and the names of things go out, and the original error is not attached.
 */
export function databaseError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  const { code, constraint, message } = error as { code?: unknown; constraint?: unknown; message?: unknown };
  if (typeof code !== "string" || !/^[0-9A-Z]{5}$/.test(code)) {
    // The driver itself: no connection, or it was cut.
    const isConnection = /connect|terminated|closed|ECONN|timeout/i.test(String(message));
    return isConnection ? new AppError("unavailable", `Database connection: ${String(message)}`) : toAppError(error);
  }
  const mapped = CODES[code] ?? (TEMPORARY.test(code) ? "unavailable" : code.startsWith("22") ? "invalid_input" : "internal");
  // 42 is a mistake in our own SQL: its message names tables and columns, never values.
  const detail = code.startsWith("42") ? `: ${String(message)}` : typeof constraint === "string" ? ` (${constraint})` : "";
  return new AppError(mapped, `Database error ${code}${detail}`);
}

/**
 * What every driver must respect inside a transaction. The queries go one by one, because there is one connection.
 * A failed query spoils the transaction, although somebody catches its error: Postgres would undo everything and
 * answer the commit as if nothing had happened. And nobody can use it once it ended: by then, the connection
 * belongs to somebody else.
 */
export async function guardTransaction<T>(raw: Sql, work: (sql: Sql) => Promise<T>): Promise<T> {
  let last: Promise<unknown> = Promise.resolve();
  let failure: AppError | undefined;
  let ended = false;

  const inLine = <R>(run: () => Promise<R>): Promise<R> => {
    if (ended) return Promise.reject(new AppError("internal", "The transaction already ended: every query must be awaited inside it"));
    const next = last.then(async () => {
      if (failure !== undefined) throw failure;
      try {
        return await run();
      } catch (error) {
        failure = databaseError(error);
        throw failure;
      }
    });
    last = next.catch(() => undefined);
    return next;
  };

  try {
    const result = await work({
      query: (text, params) => inLine(() => raw.query(text, params)),
      script: (text) => inLine(() => raw.script(text)),
    });
    await last;
    if (failure !== undefined) throw failure;
    return result;
  } finally {
    ended = true;
    await last;
  }
}

import { AppError, type Clock, type Page, type PageRequest, type TenantId, type Timestamp } from "@ai-agents/contracts";
import type { IdGenerator } from "@ai-agents/core";
import { z } from "zod";
import type { QueryResult, Sql } from "./database.ts";

/** What the repositories share: one open transaction of one tenant. */
export interface Tenant {
  id: TenantId;
  sql: Sql;
  clock: Clock;
  newId: IdGenerator;
  /** The tenant is always $1, so every query names it. Row-level security checks it again. */
  query<Row = Record<string, unknown>>(text: string, ...params: unknown[]): Promise<QueryResult<Row>>;
}

export function tenantOf(options: { id: TenantId; sql: Sql; clock: Clock; newId: IdGenerator }): Tenant {
  return { ...options, query: (text, ...params) => options.sql.query(text, [options.id, ...params]) };
}

export const iso = (date: Date): Timestamp => date.toISOString();

export const nowOf = ({ clock }: Pick<Tenant, "clock">): Timestamp => iso(clock.now());

/** Postgres cannot store the character zero nor half of an emoji, and a customer can send both. */
function storable(value: unknown): unknown {
  if (typeof value === "string") return value.replaceAll("\0", "").toWellFormed();
  if (Array.isArray(value)) return value.map(storable);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [storable(key), storable(item)]));
}

export const plainText = (text: string): string => storable(text) as string;

/** For a `::jsonb` parameter. What JSON cannot say, such as `undefined`, is stored as null. */
export function json(value: unknown): string {
  // Dates and classes become plain data first.
  const text = JSON.stringify(value);
  return text === undefined ? "null" : JSON.stringify(storable(JSON.parse(text)));
}

/** Leaves out the empty columns: in the contracts, what does not exist is absent. */
export function withoutNulls<T extends object>(row: T): { [K in keyof T]: Exclude<T[K], null> } {
  return Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null)) as { [K in keyof T]: Exclude<T[K], null> };
}

const MAX_PAGE = 200;
const cursorSchema = z.tuple([z.iso.datetime(), z.string()]);

function readCursor(cursor: string): [Timestamp, string] {
  try {
    return cursorSchema.parse(JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")));
  } catch {
    throw new AppError("invalid_input", "That page cursor is not valid");
  }
}

interface PageQuery<Row, T> {
  /** With `id`, and with the date that gives the order as `sort_at`. */
  select: string;
  from: string;
  /** Column behind `sort_at`. */
  sortAt: string;
  sortId?: string;
  /** Default: latest first. */
  oldestFirst?: boolean;
  /** `is` compares a column with a value, and `sql` writes its own condition. The rest is fixed text. */
  where?: readonly (string | { column: string; is: unknown } | { sql: (param: (value: unknown) => string) => string })[];
  request: PageRequest;
  map: (row: Row) => T;
}

/** By position and not by number of page, so new rows do not repeat or hide others. */
export async function readPage<Row, T>(tenant: Tenant, query: PageQuery<Row, T>): Promise<Page<T>> {
  const { select, from, sortAt, sortId = "id", oldestFirst = false, where = [], request, map } = query;
  const limit = request.limit ?? 50;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE) {
    throw new AppError("invalid_input", `The limit of a page goes from 1 to ${MAX_PAGE}`);
  }
  const params: unknown[] = [];
  const param = (value: unknown): string => `$${params.push(value) + 1}`;

  const condition = (one: (typeof where)[number]): string => {
    if (typeof one === "string") return one;
    return "sql" in one ? one.sql(param) : `${one.column} = ${param(one.is)}`;
  };
  const conditions = ["tenant_id = $1", ...where.map(condition)];
  if (request.cursor !== undefined) {
    const [at, id] = readCursor(request.cursor);
    conditions.push(`(${sortAt}, ${sortId}) ${oldestFirst ? ">" : "<"} (${param(at)}::timestamptz, ${param(id)}::text)`);
  }
  const order = oldestFirst ? "asc" : "desc";
  // As text: a `Date` would lose the microseconds, and with them the rows of the same millisecond.
  const { rows } = await tenant.query<Row & { sort_at: string; sort_id: string }>(
    `select ${select}, to_char(${sortAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as sort_at, ${sortId} as sort_id from ${from}
     where ${conditions.join(" and ")} order by ${sortAt} ${order}, ${sortId} ${order} limit ${limit + 1}`,
    ...params,
  );
  const items = rows.slice(0, limit);
  const last = items.at(-1);
  const page: Page<T> = { items: items.map(map) };
  if (rows.length > limit && last !== undefined) {
    page.nextCursor = Buffer.from(JSON.stringify([last.sort_at, last.sort_id])).toString("base64url");
  }
  return page;
}

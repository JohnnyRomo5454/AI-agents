/*
 * Adds approved documents to a Google Sheet, one row for each line. Every row carries the key of its document in
 * the column "Export key", and before adding, that column is read: a repeated export, an answer that got lost or a
 * sheet that somebody sorted add nothing twice. Rows and columns are found by their names, never by their place.
 *
 * API: https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets.values [VERIFICAR: the
 * page could not be opened; the names of the parameters come from the official package `googleapis` 191.0.0].
 */
import type { Clock, Coordinator, DocumentSink, ProcessedDocument, TenantId } from "@ai-agents/contracts";
import { z } from "zod";
import { withLock } from "../coordinator.ts";
import { call, type CallOptions } from "../http/request.ts";
import type { AccessSession } from "../oauth/session.ts";

export interface SheetsSinkOptions extends CallOptions {
  tenantId: TenantId;
  spreadsheetId: string;
  /** The name of the tab. */
  sheet: string;
  access: AccessSession;
  coordinator: Coordinator;
  /** The columns and rows of a document: `toRows` of the documents package, with its definitions. */
  rows: (document: ProcessedDocument) => { columns: string[]; rows: Record<string, unknown>[] };
  clock: Clock;
  token: () => string;
  sleep: (ms: number) => Promise<void>;
}

export const KEY_COLUMN = "Export key";
const API = "https://sheets.googleapis.com/v4/spreadsheets";
const rangeSchema = z.object({ values: z.array(z.array(z.unknown())).default([]) });

/** 0 is A, 26 is AA. */
export const columnName = (index: number): string => (index < 26 ? "" : columnName(Math.floor(index / 26) - 1)) + String.fromCharCode(65 + (index % 26));

const cell = (value: unknown): string | number | boolean => {
  if (value === null || value === undefined) return "";
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean" ? value : JSON.stringify(value);
};

export function googleSheetsSink(options: SheetsSinkOptions): DocumentSink {
  const { tenantId, spreadsheetId, sheet, access, coordinator, rows: rowsOf, clock, token, sleep } = options;
  const tab = `'${sheet.replaceAll("'", "''")}'`;

  const send = (method: "GET" | "PUT" | "POST", range: string, query: Record<string, string> = {}, values?: unknown[][]): Promise<unknown> =>
    access.use(tenantId, (accessToken) => {
      // The ":append" of the address is not part of the range, so it is not encoded with it.
      const [target = "", action] = range.split("|");
      const url = `${API}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(target)}${action === undefined ? "" : `:${action}`}`;
      const search = new URLSearchParams(query).toString();
      return call(
        {
          method,
          url: search === "" ? url : `${url}?${search}`,
          headers: { authorization: `Bearer ${accessToken}`, ...(values === undefined ? {} : { "content-type": "application/json" }) },
          ...(values === undefined ? {} : { body: JSON.stringify({ values }) }),
        },
        options,
      );
    });
  const read = async (range: string): Promise<unknown[][]> => rangeSchema.parse(await send("GET", range, { valueRenderOption: "UNFORMATTED_VALUE" })).values;

  async function add(document: ProcessedDocument, idempotencyKey: string): Promise<void> {
    const { columns, rows } = rowsOf(document);
    const header = ((await read(`${tab}!1:1`))[0] ?? []).map(String);
    const missing = [KEY_COLUMN, ...columns].filter((name) => !header.includes(name));
    if (missing.length > 0) {
      header.push(...missing);
      // RAW: nothing that was read from a document is ever taken as a formula.
      await send("PUT", `${tab}!1:1`, { valueInputOption: "RAW" }, [header]);
    }
    const keys = columnName(header.indexOf(KEY_COLUMN));
    const present = new Set((await read(`${tab}!${keys}:${keys}`)).map((row) => (typeof row[0] === "string" ? row[0] : "")));
    const added = rows.flatMap((row, index) => {
      const key = `${idempotencyKey}#${index + 1}`;
      return present.has(key) ? [] : [header.map((name) => cell(name === KEY_COLUMN ? key : row[name]))];
    });
    if (added.length > 0) await send("POST", `${tab}!A1|append`, { valueInputOption: "RAW", insertDataOption: "INSERT_ROWS" }, added);
  }

  return {
    name: "google-sheets",
    export: async (document, idempotencyKey) => {
      // One writer at a time: two that read before either adds would both add.
      await withLock(coordinator, tenantId, `sheets:${spreadsheetId}:${sheet}`, () => add(document, idempotencyKey), { holder: token(), clock, sleep });
      return { externalId: `${spreadsheetId}/${idempotencyKey}` };
    },
  };
}

/*
 * The values of one Google Sheets spreadsheet, in memory, with the ranges that the connector asks for. Built by hand
 * from https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets.values [VERIFICAR: the page
 * was not opened, and nothing was recorded from the real service].
 */
import { fakeServer, type FakeServer } from "./fake-http.ts";

export interface FakeSheets extends FakeServer {
  /** The cells of a tab, row by row. A person can sort or rearrange them. */
  grid: (tab: string) => unknown[][];
  /** The access tokens that open the spreadsheet. */
  tokens: Set<string>;
}

const indexOf = (column: string): number => [...column].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1;

export function fakeSheets(spreadsheetId: string, token: string): FakeSheets {
  const tabs = new Map<string, unknown[][]>();
  const tokens = new Set([token]);
  const grid = (tab: string): unknown[][] => {
    const found = tabs.get(tab) ?? [];
    tabs.set(tab, found);
    return found;
  };
  const server = fakeServer(async ({ method, url, headers, body }) => {
    const prefix = `/v4/spreadsheets/${spreadsheetId}/values/`;
    if (url.host !== "sheets.googleapis.com" || !url.pathname.startsWith(prefix)) return { status: 404 };
    if (!tokens.has(headers.authorization?.replace("Bearer ", "") ?? "")) return { status: 401 };
    const raw = url.pathname.slice(prefix.length);
    const isAppend = raw.endsWith(":append");
    const [, quotedTab = "", range = ""] = /^'((?:[^']|'')*)'!(.+)$/.exec(decodeURIComponent(isAppend ? raw.slice(0, -":append".length) : raw)) ?? [];
    const rows = grid(quotedTab.replaceAll("''", "'"));
    const sent = body === "" ? [] : (JSON.parse(body) as { values: unknown[][] }).values;
    await new Promise((resolve) => setImmediate(resolve));
    if (method !== "GET" && url.searchParams.get("valueInputOption") !== "RAW") return { status: 400 };
    if (isAppend) {
      rows.push(...structuredClone(sent));
      return { body: { updates: { updatedRows: sent.length } } };
    }
    if (method === "PUT") {
      rows.splice(0, sent.length, ...structuredClone(sent));
      return { body: {} };
    }
    if (range === "1:1") return { body: rows.length === 0 ? {} : { values: [rows[0]] } };
    const column = indexOf(range.split(":")[0] ?? "");
    return { body: { values: rows.map((row) => (row[column] === undefined ? [] : [row[column]])) } };
  });
  return { ...server, grid, tokens };
}

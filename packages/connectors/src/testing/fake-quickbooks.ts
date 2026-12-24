/*
 * Vendors and bills of one QuickBooks Online company, in memory. Built by hand from what is known of
 * https://developer.intuit.com/app/developer/qbo/docs/api/accounting/all-entities/bill [VERIFICAR: the page was not
 * opened, and nothing was recorded from the real service].
 */
import { fakeServer, type FakeServer } from "./fake-http.ts";

export interface FakeBill {
  Id: string;
  VendorRef: { value: string };
  DocNumber: string;
  [field: string]: unknown;
}

export interface FakeQuickBooks extends FakeServer {
  bills: FakeBill[];
}

export function fakeQuickBooks(company: string, token: string, vendors: readonly string[]): FakeQuickBooks {
  const known = vendors.map((DisplayName, index) => ({ Id: String(index + 1), DisplayName }));
  const bills: FakeBill[] = [];
  const byRequest = new Map<string, FakeBill>();
  const server = fakeServer(async ({ method, url, headers, body }) => {
    if (headers.authorization !== `Bearer ${token}`) return { status: 401 };
    const path = url.pathname.replace(`/v3/company/${company}/`, "");
    await new Promise((resolve) => setImmediate(resolve));
    if (method === "GET" && path === "query") {
      const [, entity = "", value = ""] = /^select \* from (\w+) where \w+ = '(.*)'$/.exec(url.searchParams.get("query") ?? "") ?? [];
      const wanted = value.replace(/\\(.)/g, "$1").toLowerCase();
      if (entity === "Vendor") return { body: { QueryResponse: { Vendor: known.filter(({ DisplayName }) => DisplayName.toLowerCase() === wanted) } } };
      return { body: { QueryResponse: { Bill: bills.filter(({ DocNumber }) => DocNumber.toLowerCase() === wanted) } } };
    }
    if (method === "POST" && path === "bill") {
      const request = url.searchParams.get("requestid") ?? "";
      const repeated = byRequest.get(request);
      if (repeated !== undefined) return { body: { Bill: repeated } };
      const bill = { ...(JSON.parse(body) as Omit<FakeBill, "Id">), Id: `bill-${bills.length + 1}` } as FakeBill;
      bills.push(bill);
      if (request !== "") byRequest.set(request, bill);
      return { body: { Bill: bill } };
    }
    return { status: 404 };
  });
  return { ...server, bills };
}

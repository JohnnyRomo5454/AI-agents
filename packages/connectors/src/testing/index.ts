/**
 * Contract tests for a calendar, a CRM and the accounts, and stand-ins for the systems outside:
 *
 *   describe("MyCalendar", () => {
 *     it.each(calendarContract)("$name", ({ check }) => check(createMyCalendar));
 *   });
 */
export * from "./calendar-contract.ts";
export * from "./connections-contract.ts";
export * from "./crm-contract.ts";
export * from "./fake-cal.ts";
export * from "./fake-google-calendar.ts";
export * from "./fake-http.ts";
export * from "./fake-oauth.ts";
export * from "./fake-quickbooks.ts";
export * from "./fake-sheets.ts";
export * from "./fake-service-account.ts";

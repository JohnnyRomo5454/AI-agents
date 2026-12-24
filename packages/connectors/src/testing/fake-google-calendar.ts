/*
 * The part of Google Calendar v3 that the adapter uses, in memory. Built by hand from the types of the official package
 * `googleapis` and https://developers.google.com/workspace/calendar/api/v3/reference/events [VERIFICAR: the page was
 * not opened, and nothing was recorded from the real service].
 */
import { fakeServer, type FakeAnswer, type FakeServer } from "./fake-http.ts";

export interface FakeEvent {
  id: string;
  status: string;
  created: string;
  summary?: string;
  description?: string;
  transparency?: string;
  start: { dateTime?: string; date?: string };
  end: { dateTime?: string; date?: string };
  extendedProperties?: { private?: Record<string, string> };
}

export interface FakeGoogleCalendar extends FakeServer {
  events: (calendarId: string) => FakeEvent[];
  /** Something that a person put on the calendar by hand. */
  add: (calendarId: string, event: Pick<FakeEvent, "start" | "end"> & Partial<FakeEvent>) => FakeEvent;
  /** The access tokens that open each calendar. Empty the set to take the access away. */
  tokens: Map<string, Set<string>>;
}

const timeOf = (moment: { dateTime?: string; date?: string }): number => Date.parse(moment.dateTime ?? `${moment.date ?? ""}T00:00:00Z`);

export function fakeGoogleCalendar(access: Readonly<Record<string, string>>, pageSize = 2500): FakeGoogleCalendar {
  const calendars = new Map<string, Map<string, FakeEvent>>();
  const tokens = new Map(Object.entries(access).map(([calendar, token]) => [calendar, new Set([token])]));
  let stamp = 0;
  const of = (calendarId: string): Map<string, FakeEvent> => {
    const found = calendars.get(calendarId) ?? new Map<string, FakeEvent>();
    calendars.set(calendarId, found);
    return found;
  };
  const created = (): string => new Date(Date.UTC(2026, 0, 1) + stamp++).toISOString();
  const missing: FakeAnswer = { status: 404, body: { error: { code: 404, message: "Not Found" } } };

  const server = fakeServer(async ({ method, url, headers, body }) => {
    const match = /^\/calendar\/v3\/calendars\/([^/]+)\/events(?:\/([^/]+))?$/.exec(url.pathname);
    if (url.host !== "www.googleapis.com" || match === null) return missing;
    const calendarId = decodeURIComponent(match[1] ?? "");
    const token = headers.authorization?.replace("Bearer ", "") ?? "";
    if (tokens.get(calendarId)?.has(token) !== true) return { status: 401, body: { error: { code: 401, message: "Invalid Credentials" } } };
    const events = of(calendarId);
    const id = match[2];
    const sent = body === "" ? {} : (JSON.parse(body) as Partial<FakeEvent>);
    // A turn of the loop, so two requests made together really overlap.
    await new Promise((resolve) => setImmediate(resolve));

    if (id === undefined && method === "GET") {
      const from = url.searchParams.get("timeMin");
      const to = url.searchParams.get("timeMax");
      const wanted = url.searchParams.getAll("privateExtendedProperty");
      const found = [...events.values()].filter(
        (event) =>
          (url.searchParams.get("showDeleted") === "true" || event.status !== "cancelled") &&
          (from === null || timeOf(event.end) > Date.parse(from)) &&
          (to === null || timeOf(event.start) < Date.parse(to)) &&
          wanted.every((property) => {
            const [name = "", ...value] = property.split("=");
            return event.extendedProperties?.private?.[name] === value.join("=");
          }),
      );
      const start = Number(url.searchParams.get("pageToken") ?? 0);
      return { body: { items: found.slice(start, start + pageSize), ...(start + pageSize < found.length ? { nextPageToken: String(start + pageSize) } : {}) } };
    }
    if (id === undefined && method === "POST") {
      const wanted = sent.id ?? `manual${stamp}`;
      if (events.has(wanted)) return { status: 409, body: { error: { code: 409, message: "The requested identifier already exists." } } };
      const event: FakeEvent = { ...(sent as FakeEvent), id: wanted, status: "confirmed", created: created() };
      events.set(wanted, event);
      return { body: event };
    }
    const event = events.get(id ?? "");
    if (event === undefined) return missing;
    if (method === "GET") return { body: event };
    if (method === "PATCH") {
      Object.assign(event, sent);
      return { body: event };
    }
    event.status = "cancelled";
    return { status: 204 };
  });

  return {
    ...server,
    tokens,
    events: (calendarId) => [...of(calendarId).values()],
    add: (calendarId, event) => {
      const made: FakeEvent = { id: `manual${stamp}`, status: "confirmed", created: created(), ...event };
      of(calendarId).set(made.id, made);
      return made;
    },
  };
}

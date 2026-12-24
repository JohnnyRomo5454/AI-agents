/** Rules every adapter applies the same way, so a module behaves alike on any CRM. */
import { CrmValidationError } from "./types.ts";

interface Stamped {
  id: string;
  createdAt: string;
  updatedAt: string;
}

/** Drops null and undefined, so an empty optional field is simply missing. */
export function compact<T extends object>(record: T): T {
  return Object.fromEntries(Object.entries(record).filter(([, value]) => value !== undefined && value !== null)) as T;
}

/** Accepts undefined because webhook data can skip the type check. */
export function requireText(value: string | undefined, field: string): void {
  if (!value?.trim()) throw new CrmValidationError(`${field} is required`);
}

/** Dates become UTC ISO strings, so they can be compared as text. */
export function toIso(value: string, field: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new CrmValidationError(`${field} is not a valid date: ${value}`);
  return date.toISOString();
}

export function requireAmount(amount: number): void {
  if (!Number.isFinite(amount) || amount < 0) throw new CrmValidationError(`Deal amount must be zero or more: ${amount}`);
}

export function appointmentTimes(item: { startsAt: string; endsAt: string }): { startsAt: string; endsAt: string } {
  const startsAt = toIso(item.startsAt, "Appointment startsAt");
  const endsAt = toIso(item.endsAt, "Appointment endsAt");
  if (endsAt <= startsAt) throw new CrmValidationError("Appointment must end after it starts");
  return { startsAt, endsAt };
}

/** Applies an update: undefined keeps, null clears, `customFields` merge key by key. */
export function mergeRecord<T extends Stamped>(previous: T, changes: object): T {
  const given = Object.fromEntries(Object.entries(changes).filter(([, value]) => value !== undefined));
  const next = { ...previous, ...given } as T & { customFields?: object };
  if ("customFields" in previous) {
    next.customFields = { ...(previous.customFields as object), ...(given.customFields as object | undefined) };
  }
  // Generated fields never change, even if untyped input tries to.
  return compact({ ...next, id: previous.id, createdAt: previous.createdAt, updatedAt: previous.updatedAt });
}

export const oldestFirst = <T extends { createdAt: string }>(items: T[]): T[] =>
  items.sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));

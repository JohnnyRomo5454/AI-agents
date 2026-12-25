/** 1, 2, 2.5 or 5 times a power of ten above the largest value, so the lines of the axis are round numbers. */
export function ceiling(max: number): number {
  if (max <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(max));
  return [1, 2, 2.5, 5, 10].map((step) => step * power).find((value) => value >= max) ?? max;
}

/** Anything under this is written as `$0.00`: a chart of it would be bars without a size. */
export const LEAST_COST = 0.0005;

/** Every day from `since` to `until`, both included, as `2026-07-20`. */
export function daysBetween(since: string, until: string): string[] {
  const days: string[] = [];
  const last = Date.parse(`${until.slice(0, 10)}T00:00:00Z`);
  for (let at = Date.parse(`${since.slice(0, 10)}T00:00:00Z`); at <= last; at += 86_400_000) days.push(new Date(at).toISOString().slice(0, 10));
  return days;
}

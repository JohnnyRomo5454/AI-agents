/** Bright Home, an invented company that cleans and repairs homes: what its receptionist needs to answer the phone. */
import type { CalendarRules, OpenHours } from "@ai-agents/connectors";
import type { TenantId } from "@ai-agents/contracts";
import { toLocal, weekdayOf } from "@ai-agents/core";
import type { Desk } from "@ai-agents/voice";
import { createReceptionistBlueprint } from "../blueprint.ts";
import type { ReceptionistToolDeps, Service } from "../tools.ts";

export const BRIGHT_HOME = "bright-home" as TenantId;
export const TIME_ZONE = "America/Chicago";

/** How long each one takes. The ones with a price for each size are different services: the length is not the same. */
export const brightHomeServices: readonly Service[] = [
  { id: "Standard cleaning", minutes: 120, name: { en: "a standard cleaning", es: "una limpieza estándar" } },
  { id: "Deep cleaning", minutes: 240, name: { en: "a deep cleaning", es: "una limpieza profunda" } },
  { id: "Water heater inspection", minutes: 60, name: { en: "a water heater inspection", es: "una revisión del calentador de agua" } },
  { id: "Repair visit", minutes: 60, name: { en: "a repair visit", es: "una visita de reparación" } },
];

/** The same hours as its documents: visits start between 8 and 16, and nobody works on Sundays. */
const VISITS: readonly OpenHours[] = [{ from: "08:00", to: "13:00" }, { from: "14:00", to: "20:00" }];
export const STARTS_BETWEEN = { from: "08:00", to: "16:00" };

export const brightHomeCalendar: CalendarRules = {
  timeZone: TIME_ZONE,
  services: Object.fromEntries(brightHomeServices.map(({ id, minutes }) => [id, minutes])),
  hours: { 1: VISITS, 2: VISITS, 3: VISITS, 4: VISITS, 5: VISITS, 6: [{ from: "09:00", to: "14:00" }] },
  specialDays: {
    "*-01-01": [], "*-07-04": [], "*-12-25": [],
    // Thanksgiving, which has another date each year.
    "2026-11-26": [], "2027-11-25": [],
    "*-12-24": [{ from: "08:00", to: "13:00" }],
    "*-12-31": [{ from: "08:00", to: "13:00" }],
  },
  lastStart: STARTS_BETWEEN.to,
  marginMinutes: 30,
  stepMinutes: 30,
  noticeMinutes: 120,
  horizonDays: 90,
};

/** As its cancellation policy says. */
export const LATE_CHANGE: NonNullable<ReceptionistToolDeps["lateChange"]> = { hours: 24, fee: { en: "forty dollars", es: "cuarenta dólares" } };

/** The office answers from Monday to Friday, 8 to 18, and on Saturday, 9 to 14. */
export const brightHomeDesk: Desk = {
  phone: "+15125550100",
  isOpen: (now) => {
    const { date, time } = toLocal(now, TIME_ZONE);
    const day = weekdayOf(date);
    if (brightHomeCalendar.specialDays?.[date]?.length === 0 || brightHomeCalendar.specialDays?.[`*${date.slice(4)}`]?.length === 0) return false;
    if (day === 0) return false;
    return day === 6 ? time >= "09:00" && time < "14:00" : time >= "08:00" && time < "18:00";
  },
};
/** Its number for emergencies. */
export const ON_DUTY = { phone: "+15125550142" };

export const brightHomeReceptionist = createReceptionistBlueprint({
  name: "Bright Home",
  about: "A company that cleans and repairs homes in Riverton and the towns around it.",
  languages: ["en", "es"],
  collections: ["public"],
  rules: ["Prices are per visit, unless the price list says another thing.", "Repairs that are not in the list of services are booked as a repair visit."],
  isRecorded: true,
});

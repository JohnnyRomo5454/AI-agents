/** Dates, hours and phones as a person writes them in a message. As they are said aloud: `packages/voice`. */
import type { Language } from "@ai-agents/contracts";
import type { LocalDate, LocalMoment, LocalTime } from "./zone.ts";

const LOCALE: Record<Language, string> = { en: "en-US", es: "es" };
const names = (language: Language, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat => new Intl.DateTimeFormat(LOCALE[language], { ...options, timeZone: "UTC" });
const NAMES: Record<Language, { weekday: Intl.DateTimeFormat; month: Intl.DateTimeFormat }> = {
  en: { weekday: names("en", { weekday: "long" }), month: names("en", { month: "long" }) },
  es: { weekday: names("es", { weekday: "long" }), month: names("es", { month: "long" }) },
};

/** "Tuesday, July 21", "martes 21 de julio". */
export function writtenDate(date: LocalDate, language: Language): string {
  const day = new Date(`${date}T00:00:00Z`);
  const weekday = NAMES[language].weekday.format(day);
  const month = NAMES[language].month.format(day);
  return language === "es" ? `${weekday} ${day.getUTCDate()} de ${month}` : `${weekday}, ${month} ${day.getUTCDate()}`;
}

/** "3:00 PM", "3:00 p. m.". */
export function writtenTime(time: LocalTime, language: Language): string {
  const hour = Number(time.slice(0, 2));
  const isMorning = hour % 24 < 12;
  return `${hour % 12 === 0 ? 12 : hour % 12}${time.slice(2)} ${language === "es" ? (isMorning ? "a. m." : "p. m.") : isMorning ? "AM" : "PM"}`;
}

/** "Tuesday, July 21 at 3:00 PM", "martes 21 de julio a las 3:00 p. m.". */
export function writtenMoment({ date, time }: LocalMoment, language: Language): string {
  const isOne = Number(time.slice(0, 2)) % 12 === 1;
  return `${writtenDate(date, language)} ${language === "es" ? (isOne ? "a la" : "a las") : "at"} ${writtenTime(time, language)}`;
}

/** "(604) 555-0142" for the ten digits of North America, with or without its 1. Any other number stays as it came. */
export function writtenPhone(phone: string): string {
  const [, area, exchange, line] = /^1?(\d{3})(\d{3})(\d{4})$/.exec(phone.replace(/\D/g, "")) ?? [];
  return area === undefined ? phone.trim() : `(${area}) ${exchange}-${line}`;
}

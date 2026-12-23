import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { en } from "./en.ts";
import { es } from "./es.ts";

export const LANGUAGES = { en, es };
export type Lang = keyof typeof LANGUAGES;

const STORED = "panel.language";

function firstLanguage(): Lang {
  const stored = localStorage.getItem(STORED);
  if (stored === "en" || stored === "es") return stored;
  return navigator.language.toLowerCase().startsWith("es") ? "es" : "en";
}

interface Value {
  t: typeof en;
  lang: Lang;
  setLang: (lang: Lang) => void;
}

const Context = createContext<Value>({ t: en, lang: "en", setLang: () => undefined });

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setLang] = useState<Lang>(firstLanguage);
  useEffect(() => {
    localStorage.setItem(STORED, lang);
    // A screen reader takes the pronunciation from here.
    document.documentElement.lang = lang;
    document.title = LANGUAGES[lang].app.name;
  }, [lang]);
  const value = useMemo(() => ({ t: LANGUAGES[lang], lang, setLang }), [lang]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export const useT = (): Value => useContext(Context);

export function useFormat() {
  const { t } = useT();
  return useMemo(() => {
    const locale = t.locale;
    const dateTime = new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
    const day = new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", timeZone: "UTC" });
    const number = new Intl.NumberFormat(locale);
    return {
      dateTime: (value: string): string => dateTime.format(new Date(value)),
      /** Of a `2026-07-20`. */
      day: (value: string): string => day.format(new Date(`${value.slice(0, 10)}T12:00:00Z`)),
      number: (value: number): string => number.format(value),
      /** Small costs keep the digits that say something. */
      usd: (value: number): string =>
        new Intl.NumberFormat(locale, { style: "currency", currency: "USD", currencyDisplay: "narrowSymbol", maximumFractionDigits: value !== 0 && Math.abs(value) < 1 ? 3 : 2 }).format(value),
      seconds: (value: number): string => `${Math.floor(value / 60)}:${String(Math.floor(value % 60)).padStart(2, "0")}`,
    };
  }, [t]);
}

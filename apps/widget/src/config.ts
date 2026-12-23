/** Read from the `data-` attributes of the script. A wrong value never leaves a site without its chat: the default is used and the console says so. */
import * as z from "zod/mini";
import { readColor } from "./theme.ts";

export interface Config {
  key: string;
  /** Where the server is. Default: where the script comes from. */
  server: string;
  title: string | undefined;
  color: string;
  logo: string | undefined;
  position: "left" | "right";
  language: "en" | "es";
  /** Shown instead of the one of the agent. The header says that it is an AI in any case. */
  greeting: string | undefined;
  theme: "auto" | "light" | "dark";
  /** Questions to begin with one touch. */
  suggestions: readonly string[];
}

export interface ConfigSource {
  /** `script.dataset`. */
  data: Readonly<Record<string, string | undefined>>;
  scriptUrl: string;
  pageUrl: string;
  /** Of the page first, and then those of the browser. */
  languages: readonly string[];
}

const MAX_SUGGESTIONS = 4;
const text = (max: number) => z.string().check(z.trim(), z.minLength(1), z.maxLength(max));
const webAddress = (base: string) =>
  z.pipe(
    z.string(),
    z.transform((value: string, context) => {
      try {
        const url = new URL(value, base);
        if (url.protocol === "https:" || url.protocol === "http:") return url;
      } catch {
        // Told below.
      }
      context.issues.push({ code: "custom", message: "is not a web address", input: value });
      return z.NEVER;
    }),
  );

export function readConfig({ data, scriptUrl, pageUrl, languages }: ConfigSource, warn: (message: string) => void): Config | undefined {
  const take = <T, D>(name: string, schema: z.ZodMiniType<T>, otherwise: D): T | D => {
    const value = data[name];
    if (value === undefined || value.trim() === "") return otherwise;
    const parsed = schema.safeParse(value);
    if (parsed.success) return parsed.data;
    warn(`data-${name}="${value}" is not valid and is not used.`);
    return otherwise;
  };
  const key = take("key", text(300), undefined);
  if (key === undefined) {
    warn("data-key is missing: the chat is not shown.");
    return undefined;
  }
  const spoken = languages.map((language) => language.slice(0, 2).toLowerCase()).find((language) => language === "en" || language === "es");
  return {
    key,
    server: take("server", webAddress(pageUrl), new URL(scriptUrl, pageUrl)).origin,
    title: take("title", text(60), undefined),
    color: take("color", z.string().check(z.refine((value) => readColor(value) !== undefined)), "#0f5c4d"),
    logo: take("logo", webAddress(pageUrl), undefined)?.href,
    position: take("position", z.enum(["left", "right"]), "right"),
    language: take("language", z.enum(["en", "es"]), spoken ?? "en"),
    greeting: take("greeting", text(500), undefined),
    theme: take("theme", z.enum(["auto", "light", "dark"]), "auto"),
    suggestions: (data.suggestions ?? "").split("|").map((one) => one.trim()).filter((one) => one !== "").slice(0, MAX_SUGGESTIONS),
  };
}

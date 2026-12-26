/** What every command of `npm run phone` gets. */
import type { Language } from "@ai-agents/contracts";
import type { Fetch } from "@ai-agents/connectors";
import type { OpenTunnel } from "./tunnel.ts";

export interface Context {
  /** Where the businesses are. */
  folder: string;
  language: Language;
  print: (line?: string) => void;
  /** The same thing in the two languages: the one of whoever runs it. */
  say: (es: string, en: string) => string;
  env: Readonly<Record<string, string | undefined>>;
  now: () => Date;
  /** A stand-in for everything outside. */
  fetch?: typeof fetch;
  /** Waits for a line of whoever is writing. Undefined when they are done. */
  ask?: (prompt: string) => Promise<string | undefined>;
  /** The same, without showing what is written. */
  askSecret?: (prompt: string) => Promise<string | undefined>;
  /** Gives this computer an address that Retell can call. */
  openTunnel?: OpenTunnel;
  wait?: (ms: number) => Promise<void>;
}

export const using = ({ fetch }: Context): { fetch?: typeof fetch } => (fetch === undefined ? {} : { fetch });
/** For the connectors, which use less of it. */
export const asking = ({ fetch }: Context): { fetch?: Fetch } => (fetch === undefined ? {} : { fetch });

/** The address of the server, as the platforms call it. */
export function addressOf({ env }: Context, given?: string): string | undefined {
  const url = given ?? env.PUBLIC_URL;
  if (url === undefined || !URL.canParse(url) || new URL(url).protocol !== "https:") return undefined;
  return new URL(url).origin;
}

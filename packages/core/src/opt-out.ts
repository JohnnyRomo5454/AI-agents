import { fold, phrasePattern } from "./text.ts";

const OPT_OUT_WORDS = new Set(["stop", "stopplease", "pleasestop", "unsubscribe", "baja", "alto"]);
const OPT_OUT_PHRASES = [
  "unsubscribe",
  "stop messaging",
  "stop emailing",
  "stop texting",
  "stop contacting",
  "do not contact me",
  "don't contact me",
  "remove me from",
  "no me escriban",
  "no me escribas",
  "no me contacten",
  "no me contactes",
  "dejen de escribir",
].map(phrasePattern);
/** "Dar de baja mi cita" cancels a visit, and the person still wants to hear from the business. */
const UNSUBSCRIBE_ES = /(?<!\p{L})dar(?:me)? de baja(?!\p{L})(?! (?:mi|la|una|esta) (?:cita|reserva|reservacion|visita)(?!\p{L}))/u;

/** Where an email program starts copying the earlier messages, or the signature. */
const HISTORY = [
  /^\s*On\b[^\n]*(?:\n[^\n]*)?\bwrote:\s*$/im,
  /^\s*El\b[^\n]*(?:\n[^\n]*)?\bescribi[oó]:\s*$/im,
  /^\s*-{2,}\s*(?:original message|mensaje original)\s*-{2,}/im,
  /^\s*(?:from|de):[^\n]*@/im,
  /^-- ?$/m,
];

/** Only what the person typed now: without the quoted history that email replies carry. */
export function newText(text: string): string {
  const unix = text.replace(/\r\n?/g, "\n");
  const end = Math.min(unix.length, ...HISTORY.map((pattern) => unix.search(pattern)).filter((at) => at >= 0));
  return unix
    .slice(0, end)
    .split("\n")
    .filter((line) => !line.trimStart().startsWith(">"))
    .join("\n")
    .trim();
}

/** A fixed rule, not a guess of the model: did the person ask not to be contacted? */
export function isOptOut(text: string): boolean {
  const typed = newText(text);
  const clean = fold(typed);
  const letters = (value: string): string => value.replace(/[^\p{L}]/gu, "");
  // The first line alone counts too: phones add "Sent from my iPhone" under a bare "STOP".
  const [first = ""] = typed.split("\n");
  if (OPT_OUT_WORDS.has(letters(clean)) || OPT_OUT_WORDS.has(letters(fold(first)))) return true;
  return UNSUBSCRIBE_ES.test(clean) || OPT_OUT_PHRASES.some((phrase) => clean.search(phrase) >= 0);
}

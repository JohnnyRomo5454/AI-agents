import type { Language, PendingApproval } from "@ai-agents/contracts";

/** What the engine says by itself, when the model cannot or must not speak. Never a technical detail. */
type Text = Readonly<Record<Language, string>>;

export const TEXTS = {
  limit: {
    en: "I couldn't finish this on my own. Would you like to talk to a person?",
    es: "No pude terminar esto por mi cuenta. ¿Quieres hablar con una persona?",
  },
  failed: {
    en: "I'm having a problem right now. You can try again in a moment, or I can call a person.",
    es: "Tengo un problema en este momento. Puedes intentarlo de nuevo en un rato, o llamo a una persona.",
  },
  refused: {
    en: "I can't help with that here. Would you like to talk to a person?",
    es: "No puedo ayudarte con eso por aquí. ¿Quieres hablar con una persona?",
  },
  silent: {
    en: "I'm not sure how to answer that. Would you like to talk to a person?",
    es: "No estoy seguro de cómo responder a eso. ¿Quieres hablar con una persona?",
  },
  cutShort: { en: "That was only part of the answer. Shall I continue?", es: "Esa fue solo una parte de la respuesta. ¿Continúo?" },
  alreadyDecided: { en: "I already have your answer, thank you.", es: "Ya tengo tu respuesta, gracias." },
} satisfies Record<string, Text>;

const withoutFinalDot = (text: string): string => text.trim().replace(/[.\s]+$/, "");

export function approvalQuestion({ by, description }: PendingApproval, language: Language): string {
  const what = withoutFinalDot(description);
  if (by === "customer") {
    return language === "es" ? `Voy a hacer esto: ${what}. ¿Lo confirmas?` : `Here is what I will do: ${what}. Do you confirm?`;
  }
  return language === "es"
    ? `Pedí al equipo que apruebe esto: ${what}. Te aviso en cuanto respondan.`
    : `I asked the team to approve this: ${what}. I will let you know as soon as they answer.`;
}

/** When something was done and the model could not say it, the customer must know. */
export function doneNotice(descriptions: readonly string[], language: Language): string {
  if (descriptions.length === 0) return "";
  return `${language === "es" ? "Ya quedó hecho" : "This is done"}: ${descriptions.map(withoutFinalDot).join("; ")}.`;
}

export interface HandoffFacts {
  wants: string;
  done: readonly string[];
  missing: readonly string[];
}

/** For the person who takes over: what the customer wants, what was done and what is missing. */
export function handoffSummary({ wants, done, missing }: HandoffFacts, language: Language): string {
  const labels =
    language === "es"
      ? { wants: "Quiere", done: "Hecho", missing: "Falta", nothing: "nada", answer: "responderle" }
      : { wants: "Wants", done: "Done", missing: "Missing", nothing: "nothing", answer: "an answer" };
  return [
    `${labels.wants}: ${wants}`,
    `${labels.done}: ${done.map(withoutFinalDot).join("; ") || labels.nothing}`,
    `${labels.missing}: ${missing.map(withoutFinalDot).join("; ") || labels.answer}`,
  ].join("\n");
}

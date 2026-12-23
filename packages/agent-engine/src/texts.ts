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
  unsure: {
    en: "I don't have that confirmed, and I'd rather not tell you something wrong. Would you like to talk to a person?",
    es: "No tengo eso confirmado y prefiero no decirte algo equivocado. ¿Quieres hablar con una persona?",
  },
  assistant: {
    en: "I'm an AI assistant, not a person. If you prefer, I can pass you to someone from the team.",
    es: "Soy un asistente de IA, no una persona. Si lo prefieres, te paso con alguien del equipo.",
  },
  tooLong: {
    en: "That message is too long for me. Could you tell me in a few sentences what you need?",
    es: "Ese mensaje es demasiado largo para mí. ¿Me cuentas en unas pocas frases qué necesitas?",
  },
  empty: { en: "Your message arrived empty. Could you write it again?", es: "Tu mensaje llegó vacío. ¿Me lo escribes otra vez?" },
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

/** For the model, never for the customer: it can correct itself once. It travels as a message, because it quotes the model. */
export function correctionNote({ problem, withheld, said, language }: { problem: string; withheld: string; said: string; language: Language }): string {
  return [
    `[Automatic check of your answer. The customer did not write this and cannot see it.]`,
    `This was not sent: ${JSON.stringify(withheld.trim())}`,
    `Why: ${problem}`,
    said === "" ? "Write the answer again, without that mistake." : `The customer has already read this: ${JSON.stringify(said)}. Go on from there without repeating it.`,
    `Do not mention this check. Write in ${language === "es" ? "Spanish" : "English"}.`,
  ].join("\n");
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

/** What the team reads in the record of a call, besides what each tool writes about itself. */
import type { AnswerProblemCode, Language } from "@ai-agents/contracts";

interface Notes {
  theySaid: string;
  next: string;
  warnings: string;
  /** What the agent said that nothing supports. What it said comes after. */
  problems: Record<Exclude<AnswerProblemCode, "wrong_citation" | "language">, string>;
  thinksBooked: string;
  callNow: string;
  tellThem: (what: string) => string;
  noYes: (what: string) => string;
  approve: (what: string) => string;
  neededPerson: string;
  checkByHand: (tool: string) => string;
  /** They asked for something, and the agent wrote nothing down. */
  wantsAnswer: (said: string) => string;
  readWarnings: string;
  emergency: string;
  nothingDone: string;
  nobodyThere: string;
  nobodySpoke: string;
}

export const NOTES: Record<Language, Notes> = {
  en: {
    theySaid: "They said",
    next: "Next",
    warnings: "Warnings",
    problems: {
      unsupported_figure: "It said a figure that nobody gave it",
      wrong_subject: "It said a figure of something else",
      not_done: "It said that it did something that it did not do",
      promise: "It promised something that nobody offers",
      internal_data: "It said something that is internal",
      pretends_human: "It said that it is a person",
    },
    thinksBooked: "The caller may think that they have a visit, and there is none.",
    callNow: "Call them back now: they reported an emergency.",
    tellThem: (what) => `The call ended before they heard the result. Tell them: ${what}`,
    noYes: (what) => `They never said yes to this, so it was not done: ${what}.`,
    approve: (what) => `Somebody has to approve this: ${what}.`,
    neededPerson: "Call them back: they needed a person, and the call was not passed to anybody.",
    checkByHand: (tool) => `Check by hand whether "${tool}" was done: nobody knows.`,
    wantsAnswer: (said) => `Call them back: they left no message, but they asked for something: "${said}"`,
    readWarnings: "Read the warnings: the agent said something that nothing supports.",
    emergency: "They reported an emergency.",
    nothingDone: "Nothing was done.",
    nobodyThere: "There was nobody to talk to.",
    nobodySpoke: "Nobody spoke.",
  },
  es: {
    theySaid: "Dijo",
    next: "Falta",
    warnings: "Avisos",
    problems: {
      unsupported_figure: "Dijo una cifra que nadie le dio",
      wrong_subject: "Dijo una cifra de otra cosa",
      not_done: "Dijo que hizo algo que no hizo",
      promise: "Prometió algo que nadie ofrece",
      internal_data: "Dijo algo interno",
      pretends_human: "Dijo que es una persona",
    },
    thinksBooked: "Quien llamó puede creer que tiene una visita, y no la tiene.",
    callNow: "Llámale ahora: avisó de una emergencia.",
    tellThem: (what) => `La llamada se cortó antes de que oyera el resultado. Dile: ${what}`,
    noYes: (what) => `No llegó a decir que sí, así que no se hizo: ${what}.`,
    approve: (what) => `Alguien tiene que aprobarlo: ${what}.`,
    neededPerson: "Llámale: necesitaba hablar con una persona y la llamada no se pasó a nadie.",
    checkByHand: (tool) => `Revisa a mano si "${tool}" se hizo: no se sabe.`,
    wantsAnswer: (said) => `Llámale: no dejó recado, pero pidió algo: "${said}"`,
    readWarnings: "Lee los avisos: el asistente dijo algo que no tiene respaldo.",
    emergency: "Avisó de una emergencia.",
    nothingDone: "No se hizo nada.",
    nobodyThere: "No había con quién hablar.",
    nobodySpoke: "Nadie habló.",
  },
};

/** What the server says by itself, without the model. */
import type { AttachmentKind, Language } from "@ai-agents/contracts";

const WHAT: Record<AttachmentKind, Record<Language, string>> = {
  audio: { en: "audio messages", es: "audios" },
  image: { en: "images", es: "imágenes" },
  video: { en: "videos", es: "videos" },
  location: { en: "locations", es: "ubicaciones" },
  document: { en: "files", es: "archivos" },
  other: { en: "that kind of message", es: "ese tipo de mensaje" },
};

export const cannotRead = (kind: AttachmentKind, language: Language): string =>
  language === "es"
    ? `Lo siento, todavía no puedo leer ${WHAT[kind].es}. ¿Me lo puedes escribir?`
    : `Sorry, I cannot read ${WHAT[kind].en} yet. Could you write it to me?`;

/** To whoever called by WhatsApp and was not answered. */
export const CANNOT_CALL: Record<Language, string> = {
  en: "I cannot take calls here right now. Write to me and I will help you.",
  es: "Ahora no puedo atender llamadas por aquí. Escríbeme y te ayudo.",
};

const WHICH: Record<AttachmentKind, Record<Language, string>> = {
  ...WHAT,
  audio: { en: "hear your voice message well", es: "escuchar bien tu audio" },
  image: { en: "see your picture well", es: "ver bien tu imagen" },
};

/** This server reads that kind, and this one could not be read. */
export const couldNotRead = (kind: AttachmentKind, language: Language): string =>
  language === "es" ? `Lo siento, no pude ${WHICH[kind].es}. ¿Me lo puedes escribir?` : `Sorry, I could not ${WHICH[kind].en}. Could you write it to me?`;

/** A picture, for the model and for the team. */
export const pictureNote = (seen: string): string => `[The customer sent a picture. What is seen in it: ${seen}]`;

/** What the model reads in place of what nobody can read. */
export const attachmentNote = (kind: AttachmentKind): string => `[The customer sent ${kind === "other" ? "something" : `an attachment (${kind})`} that cannot be read]`;

export const STILL_WAITING: Record<Language, string> = {
  en: "Nobody from the team has picked up your conversation yet. Your request is saved, and they will answer you here as soon as they can.",
  es: "Nadie del equipo ha tomado tu conversación todavía. Tu solicitud quedó guardada y te responderán por aquí en cuanto puedan.",
};

export const YES_NO: Record<Language, [string, string]> = { en: ["Yes", "No"], es: ["Sí", "No"] };

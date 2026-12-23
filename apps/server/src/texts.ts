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

/** What the model reads in place of what nobody can read. */
export const attachmentNote = (kind: AttachmentKind): string => `[The customer sent ${kind === "other" ? "something" : `an attachment (${kind})`} that cannot be read]`;

export const STILL_WAITING: Record<Language, string> = {
  en: "Nobody from the team has picked up your conversation yet. Your request is saved, and they will answer you here as soon as they can.",
  es: "Nadie del equipo ha tomado tu conversación todavía. Tu solicitud quedó guardada y te responderán por aquí en cuanto puedan.",
};

export const YES_NO: Record<Language, [string, string]> = { en: ["Yes", "No"], es: ["Sí", "No"] };

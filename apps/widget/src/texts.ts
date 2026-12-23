/** Everything that the widget says by itself. What the agent says comes from the server. */
import type { FailReason } from "./state.ts";

export type Language = "en" | "es";

export interface Texts {
  open: string;
  close: string;
  title: string;
  /** Under the name, always: whoever writes must know what is answering. */
  assistant: string;
  waiting: string;
  person: string;
  ended: string;
  connecting: string;
  offline: string;
  refused: string;
  placeholder: string;
  send: string;
  you: string;
  team: string;
  writing: string;
  slow: string;
  failed: Record<FailReason, string>;
  retry: string;
  sources: (count: number) => string;
  source: (number: number, title: string) => string;
  askPerson: string;
  /** What is sent when the button is pressed. The server understands it in both languages. */
  askPersonMessage: string;
  newMessages: string;
  unread: (count: number) => string;
  notice: string;
}

export const TEXTS: Record<Language, Texts> = {
  en: {
    open: "Open the chat",
    close: "Close the chat",
    title: "Assistant",
    assistant: "AI assistant",
    waiting: "A person will join you here soon",
    person: "A person is attending you",
    ended: "This conversation ended. Write to start another one.",
    connecting: "Connecting…",
    offline: "No connection. We keep trying, and what you write is not lost.",
    refused: "This chat is not available right now.",
    placeholder: "Write your question",
    send: "Send",
    you: "You",
    team: "Team",
    writing: "The assistant is writing",
    slow: "This is taking longer than usual. The answer will appear here.",
    failed: { offline: "Not sent.", too_many: "Too many messages. Wait a minute.", rejected: "This message could not be sent." },
    retry: "Try again",
    sources: (count) => (count === 1 ? "1 source" : `${count} sources`),
    source: (number, title) => `Source ${number}: ${title}`,
    askPerson: "Talk to a person",
    askPersonMessage: "I want to talk to a person",
    newMessages: "New messages",
    unread: (count) => (count === 1 ? "1 new message" : `${count} new messages`),
    notice: "Answers are written by an AI and can have mistakes.",
  },
  es: {
    open: "Abrir el chat",
    close: "Cerrar el chat",
    title: "Asistente",
    assistant: "Asistente de IA",
    waiting: "Una persona te atenderá por aquí pronto",
    person: "Te atiende una persona",
    ended: "Esta conversación terminó. Escribe para empezar otra.",
    connecting: "Conectando…",
    offline: "Sin conexión. Seguimos intentando, y lo que escribas no se pierde.",
    refused: "Este chat no está disponible ahora.",
    placeholder: "Escribe tu pregunta",
    send: "Enviar",
    you: "Tú",
    team: "Equipo",
    writing: "El asistente está escribiendo",
    slow: "Está tardando más de lo normal. La respuesta aparecerá aquí.",
    failed: { offline: "No se envió.", too_many: "Demasiados mensajes. Espera un minuto.", rejected: "Este mensaje no se pudo enviar." },
    retry: "Intentar de nuevo",
    sources: (count) => (count === 1 ? "1 fuente" : `${count} fuentes`),
    source: (number, title) => `Fuente ${number}: ${title}`,
    askPerson: "Hablar con una persona",
    askPersonMessage: "Quiero hablar con una persona",
    newMessages: "Mensajes nuevos",
    unread: (count) => (count === 1 ? "1 mensaje nuevo" : `${count} mensajes nuevos`),
    notice: "Las respuestas las escribe una IA y pueden tener errores.",
  },
};

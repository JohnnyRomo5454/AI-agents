/** What the caller hears from the code, and not from the model. */
import type { Language } from "@ai-agents/contracts";

export const PHRASES: Record<Language, Readonly<Record<"wait" | "problem" | "readAgain" | "noProof" | "staff" | "over" | "passing" | "closed" | "tooMuch" | "emergency" | "emergencyTransfer" | "anythingElse", string>>> = {
  en: {
    wait: "One moment, please. I'm still checking.",
    problem: "I'm sorry, I couldn't do that. Nothing was changed.",
    readAgain: "Let me read it again before I do it.",
    noProof: "I can't confirm that by phone right now. I can take a message for the team.",
    staff: "Somebody from the team has to approve that. They will call you back.",
    over: "The call is over.",
    passing: "I'm passing you to a person now. Please stay on the line.",
    closed: "Nobody from the team can talk right now. I can take a message, and they will call you back.",
    tooMuch: "I think that a person can help you better with this.",
    emergency: "If anyone is in danger, hang up and call nine one one now. Go to a safe place first.",
    emergencyTransfer: "If you stay on the line, I'm passing you to our person on duty.",
    anythingElse: "Is there anything else that I can help you with?",
  },
  es: {
    wait: "Un momento, por favor. Lo sigo consultando.",
    problem: "Lo siento, no pude hacerlo. No se cambió nada.",
    readAgain: "Te lo repito antes de hacerlo.",
    noProof: "Ahora no puedo confirmarlo por teléfono. Puedo tomar un recado para el equipo.",
    staff: "Una persona del equipo tiene que aprobarlo. Te llamará.",
    over: "La llamada terminó.",
    passing: "Te paso con una persona ahora mismo. No cuelgues, por favor.",
    closed: "Ahora no hay nadie del equipo que pueda atenderte. Puedo tomar un recado y te llamarán.",
    tooMuch: "Creo que una persona te puede ayudar mejor con esto.",
    emergency: "Si alguien está en peligro, cuelga y llama ahora al nueve uno uno. Primero ve a un lugar seguro.",
    emergencyTransfer: "Si sigues en la línea, te paso con nuestra persona de guardia.",
    anythingElse: "¿Te ayudo con algo más?",
  },
};

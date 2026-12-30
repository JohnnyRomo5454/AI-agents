/** How each result sounds, and what the team reads about it later, in its own language. */
import type { Language } from "@ai-agents/contracts";
import { sayMoment, sayOptions, sayPhone, type CallNote, type VoiceTool } from "@ai-agents/voice";
import { writtenMoment, type LocalDate } from "@ai-agents/core";
import type { FoundTimes } from "./agenda.ts";
import { sayCode, type Service, type VisitResult, type VisitsFound } from "./tools.ts";

export interface VoiceTextDeps {
  services: readonly Service[];
  /** Now, in the zone of the business. */
  today: () => LocalDate;
}

type Texts = Record<Language, string>;

const PROBLEMS: Record<NonNullable<FoundTimes["problem"]>, Texts> = {
  morning_or_afternoon: { en: "Is that in the morning or in the afternoon?", es: "¿De la mañana o de la tarde?" },
  not_a_date: { en: "I didn't get the day. Which day would you like?", es: "No entendí el día. ¿Qué día te gustaría?" },
  past: { en: "That day has already passed. Which day would you like?", es: "Ese día ya pasó. ¿Qué día te gustaría?" },
  mismatch: { en: "That date is another day of the week. Which day do you prefer?", es: "Esa fecha cae en otro día de la semana. ¿Qué día prefieres?" },
  several: { en: "Which of those days do you prefer to look at first?", es: "¿Cuál de esos días prefieres que mire primero?" },
};

const NOT_FOUND: Texts = {
  en: "Those details do not match any visit. Please check them, or I can take a message for the team.",
  es: "Esos datos no coinciden con ninguna visita. Revísalos, por favor, o puedo tomar un recado para el equipo.",
};
const TOO_MANY: Texts = {
  en: "I can't keep checking details on this call. I can take a message, or pass you to a person.",
  es: "No puedo seguir comprobando datos en esta llamada. Puedo tomar un recado, o pasarte con una persona.",
};

/** "2:00 p. m." brings its own period. */
const sentence = (text: string): string => (text.endsWith(".") ? text : `${text}.`);
/** The code of a visit, or a mark that somebody will see. */
const codeOf = ({ code = "?" }: VisitResult): string => code;
const written = ({ date, time }: { date?: string; time?: string }, language: Language): string => (date === undefined || time === undefined ? "?" : writtenMoment({ date, time }, language));

export function createReceptionistVoice({ services, today }: VoiceTextDeps): Record<string, VoiceTool> {
  const nameOf = (id: string | undefined, language: Language): string => services.find((one) => one.id === id)?.name[language] ?? "";
  const options = (list: FoundTimes["options"], language: Language): string => {
    const said = sayOptions(list, language, today());
    return language === "es" ? `Tengo el ${said.replaceAll("; o ", "; o el ")}.` : `I have ${said}.`;
  };
  const moment = (visit: VisitResult | VisitsFound["visits"][number], language: Language): string =>
    visit.date === undefined || visit.time === undefined ? "" : `${language === "es" ? "el " : ""}${sayMoment({ date: visit.date, time: visit.time }, language, today())}`;

  const sayTimes = ({ match, problem, options: list }: FoundTimes, language: Language): string => {
    const isSpanish = language === "es";
    if (problem !== undefined) return PROBLEMS[problem][language];
    if (match === "none") return isSpanish ? "No tengo nada libre en las próximas semanas. ¿Quieres que tome un recado para el equipo?" : "I have nothing free in the next weeks. Shall I take a message for the team?";
    const [first] = list;
    if (match === "exact" && first !== undefined) {
      const day = sayMoment(first, language, today());
      return isSpanish ? `Sí, está libre el ${day}. ¿Lo reservo?` : `Yes, ${day} is free. Shall I book it?`;
    }
    const start = match === "other_time" ? (isSpanish ? "Esa hora no está libre. " : "That time is not free. ") : "";
    return `${start}${options(list, language)} ${isSpanish ? (list.length === 1 ? "¿Te sirve?" : "¿Cuál prefieres?") : list.length === 1 ? "Does that work for you?" : "Which one do you prefer?"}`;
  };

  const sayRefusal = (visit: VisitResult, language: Language): string => {
    const isSpanish = language === "es";
    switch (visit.problem) {
      case "taken": {
        const list = visit.options ?? [];
        const start = isSpanish ? "Lo siento, alguien acaba de tomar esa hora, así que no hice ningún cambio." : "I'm sorry, somebody has just taken that time, so I changed nothing.";
        return list.length === 0 ? `${start} ${isSpanish ? "¿Quieres que tome un recado?" : "Shall I take a message?"}` : `${start} ${options(list, language)} ${isSpanish ? "¿Te sirve alguna?" : "Does one of those work for you?"}`;
      }
      case "already_booked":
        return isSpanish ? `Ya tienes esa visita ${moment(visit, "es")}. ¿Quieres que la cambie de hora?` : `You already have that visit on ${moment(visit, "en")}. Would you like me to move it?`;
      case "too_many":
        return TOO_MANY[language];
      case "already_cancelled":
        return isSpanish ? "Esa visita ya estaba cancelada." : "That visit was already cancelled.";
      case "passed":
        return isSpanish ? "Esa visita ya empezó o ya pasó, así que no puedo cambiarla. ¿Quieres hablar con una persona?" : "That visit has already started or passed, so I can't change it. Would you like to talk to a person?";
      case "not_found":
      case undefined:
        break;
    }
    return NOT_FOUND[language];
  };
  /** The three that change the calendar. */
  const visitTool = (sayDone: (visit: VisitResult, language: Language) => string, note: (visit: VisitResult, input: unknown, team: Language) => CallNote): VoiceTool => ({
    say: (data, language) => ((data as VisitResult).done ? sayDone(data as VisitResult, language) : sayRefusal(data as VisitResult, language)),
    note: (input, data, team) => ((data as VisitResult).done ? note(data as VisitResult, input, team) : undefined),
  });
  const contactOf = (input: unknown): NonNullable<CallNote["contact"]> => {
    const { name, phone, email } = input as { name?: string; phone?: string; email?: string };
    return { ...(name === undefined ? {} : { name }), ...(phone === undefined ? {} : { phone }), ...(email === undefined ? {} : { email }) };
  };

  return {
    // The model answers with the fragments: which one answers, it has to read.
    search_knowledge: { say: () => "", note: () => ({ result: "answered" }) },
    find_times: { say: (data, language) => sayTimes(data as FoundTimes, language) },
    book_visit: visitTool(
      (visit, language) =>
        language === "es"
          ? `¡Listo, tu visita quedó reservada! Es ${moment(visit, "es")}. Tu código es ${sayCode(visit.code ?? "", "es")}. Lo repito: ${sayCode(visit.code ?? "", "es")}. ¿Te ayudo con algo más?`
          : `All set. Your visit is on ${moment(visit, "en")}. Your code is ${sayCode(visit.code ?? "", "en")}. Again: ${sayCode(visit.code ?? "", "en")}. Anything else?`,
      (visit, input, team) => {
        const { name, address } = input as { name: string; address: string };
        const done =
          team === "es"
            ? `Reservó ${nameOf(visit.service, "es")} para ${name}: ${written(visit, "es")}, en ${address}. Código ${codeOf(visit)}.`
            : `Booked ${nameOf(visit.service, "en")} for ${name}: ${written(visit, "en")}, at ${address}. Code ${codeOf(visit)}.`;
        return { result: "booked", done, contact: contactOf(input) };
      },
    ),
    check_visit: {
      say: (data, language) => {
        const { found, visits, problem } = data as VisitsFound;
        if (!found) return problem === "too_many" ? TOO_MANY[language] : NOT_FOUND[language];
        const said = visits.map((visit) => {
          const isCancelled = visit.status === "cancelled";
          return language === "es" ? `${nameOf(visit.service, "es")} ${moment(visit, "es")}${isCancelled ? ", que está cancelada" : ""}` : `${nameOf(visit.service, "en")} on ${moment(visit, "en")}${isCancelled ? ", which is cancelled" : ""}`;
        });
        return language === "es" ? `Tienes ${said.join("; y ")}. ¿Qué necesitas?` : `You have ${said.join("; and ")}. What do you need?`;
      },
      note: (input, data) => ((data as VisitsFound).found ? { result: "answered", contact: contactOf(input) } : undefined),
    },
    change_visit: visitTool(
      (visit, language) => (language === "es" ? `¡Listo, ya la cambié! Ahora tu visita es ${moment(visit, "es")}. El código es el mismo. ¿Te ayudo con algo más?` : `All done! Your visit is now on ${moment(visit, "en")}. The code is the same. Anything else?`),
      (visit, input, team) => ({ result: "moved", done: team === "es" ? sentence(`Movió la visita ${codeOf(visit)}. Ahora es ${written(visit, "es")}`) : `Moved the visit ${codeOf(visit)} to ${written(visit, "en")}.`, contact: contactOf(input) }),
    ),
    cancel_visit: visitTool(
      (visit, language) => (language === "es" ? `Listo, ya está. Tu visita de ${moment(visit, "es").replace(/^el /, "")} queda cancelada. ¿Te ayudo con algo más?` : `That's done. Your visit on ${moment(visit, "en")} is cancelled. Anything else?`),
      (visit, input, team) => ({ result: "cancelled", done: team === "es" ? sentence(`Canceló la visita ${codeOf(visit)}, que era ${written(visit, "es")}`) : `Cancelled the visit ${codeOf(visit)}, which was ${written(visit, "en")}.`, contact: contactOf(input) }),
    ),
    take_message: {
      say: (data, language) => {
        const { phone } = data as { phone?: string };
        if (language === "es") return `El equipo ya tiene tu recado${phone === undefined ? "" : ` y te llamará al ${sayPhone(phone, "es")}`}. ¿Te ayudo con algo más?`;
        return `The team has your message${phone === undefined ? "" : `, and they will call you at ${sayPhone(phone, "en")}`}. Anything else?`;
      },
      note: (input, data, team) => {
        const { about, isUrgent = false, visitFor } = input as { about: string; isUrgent?: boolean; visitFor?: string };
        const { leadId } = data as { leadId: string };
        const said = about.replace(/[.\s]+$/, "");
        const [done, nextStep] =
          team === "es"
            ? [`Dejó un recado: "${said}".`, isUrgent ? "Llámale ahora: dijo que es urgente." : visitFor === undefined ? "Llámale." : `Confírmale la cita (${visitFor.replace(/[.\s]+$/, "")}). Todavía no está reservada.`]
            : [`Took a message: "${said}".`, isUrgent ? "Call them back now: they said that it is urgent." : visitFor === undefined ? "Call them back." : `Confirm the visit with them (${visitFor.replace(/[.\s]+$/, "")}). It is not booked yet.`];
        return { result: "message", done, nextStep, ...(isUrgent ? { isUrgent } : {}), contact: contactOf(input), leadId };
      },
    },
    report_emergency: { say: () => "", note: (_, __, team) => ({ result: "emergency", done: team === "es" ? "Avisó de una emergencia." : "They reported an emergency." }), then: () => "emergency" },
    end_call: {
      say: (data, language) => {
        const { reason } = data as { reason: string };
        if (reason === "finished" || reason === "selling") return language === "es" ? "Gracias por llamar. ¡Hasta luego!" : "Thank you for calling. Goodbye!";
        if (reason === "wrong_number") return language === "es" ? "No pasa nada. ¡Hasta luego!" : "No problem. Goodbye!";
        return language === "es" ? "No escucho a nadie, así que voy a colgar. Puedes volver a llamar cuando quieras." : "I can't hear anybody, so I'm going to hang up. You can call again at any time.";
      },
      note: (input, _, team) => {
        const { reason } = input as { reason: string };
        if (reason === "finished") return undefined;
        if (reason === "selling") return { result: "wrong_number", done: team === "es" ? "Querían vender algo." : "They wanted to sell something." };
        return { result: reason === "wrong_number" ? "wrong_number" : "no_answer" };
      },
      then: () => "hang_up",
    },
  };
}


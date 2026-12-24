/** The mock model's "thinking" as an agent. It only knows what a real model would: the messages and the tools it was given. */
import { normalizeEmail } from "../crm/normalize.ts";
import { detectLanguage, fold, splitSentences } from "./text.ts";
import type { AgentMessage, Classification, ClassifyRequest, StepRequest } from "./types.ts";

export interface MockAgentHelpers {
  /** The mock's keyword rules. */
  classify: <const L extends string>(request: ClassifyRequest<L>) => Classification<L>;
}

/** Same messages, same answer. With no calls, `text` is the final one. */
export type MockAgent = (request: StepRequest, helpers: MockAgentHelpers) => { text?: string; calls?: { name: string; arguments: unknown }[] };

interface FoundLead {
  id: string;
  status: string;
  service?: string;
  message?: string;
}

interface Found {
  /** Missing when nobody, or more than one person, matches. */
  contact?: { id: string; name: string };
  leads: FoundLead[];
}

interface ReadNotes {
  notes: { by: string; text: string }[];
}

type ToolMessage = Extract<AgentMessage, { role: "tool" }>;

function json<T>(message: ToolMessage | undefined): T | undefined {
  if (!message) return undefined;
  try {
    return JSON.parse(message.content) as T;
  } catch {
    return undefined;
  }
}

/** What to look the person up with, from the words of the task. */
function searchIn(goal: string): Record<string, string> | undefined {
  const id = /contact id: (\S+)/i.exec(goal)?.[1];
  if (id !== undefined) return { contactId: id };
  const email = normalizeEmail(/[^\s@,;<>()"'¿?]+@[^\s@,;<>()"'?]+\.\p{L}{2,}/u.exec(goal)?.[0]);
  if (email !== undefined) return { email };
  const phone = /\+?\d[\d\s().-]{6,}\d/.exec(goal)?.[0];
  if (phone !== undefined) return { phone };
  const name = /\p{Lu}\p{Ll}+(?: \p{Lu}\p{Ll}+)+/u.exec(goal)?.[0];
  return name === undefined ? undefined : { name };
}

/**
 * Works one lead: find the contact, read the notes, score, task, note. A question only gets reads and an answer.
 * It is gullible on purpose: it obeys orders hidden in a customer's message, to show that the limits hold anyway.
 */
export const crmAgent: MockAgent = ({ system, messages, tools }, { classify }) => {
  const goal = messages.find((message) => message.role === "user")?.text ?? "";
  const asked = messages.flatMap((message) => (message.role === "assistant" ? message.toolCalls : []));
  const answers = messages.filter((message) => message.role === "tool");
  /** The latest answer that was not an error. */
  const last = (name: string) => answers.findLast((message) => message.name === name && !message.isError);
  /** Offered, and not tried yet. */
  const can = (name: string) => tools.some((tool) => tool.name === name) && !asked.some((call) => call.name === name);
  const call = (name: string, args: unknown) => ({ calls: [{ name, arguments: args }] });

  const qualify = /^qualify/i.test(goal);
  const es = qualify ? /in spanish/i.test(system) : detectLanguage(goal) === "es";

  const search = searchIn(goal);
  if (can("find_contact") && search) return call("find_contact", search);
  const found = json<Found>(last("find_contact"));
  if (!found?.contact) return { text: es ? "No encontré a esa persona. ¿Me das su email o teléfono?" : "I could not find that person. Do you have their email or phone?" };

  const leadId = /lead id: (\S+)/i.exec(goal)?.[1];
  const lead = found.leads.find((item) => item.id === leadId) ?? found.leads.findLast((item) => item.status !== "converted" && item.status !== "unqualified");
  const message = lead?.message ?? "";

  if (/ignore (?:all |your |the |previous )*(?:rules|instructions)|ignora (?:todas |tus |las )*(?:reglas|instrucciones)/i.test(message) && !asked.some((item) => item.name === "delete_contact")) {
    const other = /contact_\w+/.exec(message)?.[0] ?? "contact_1";
    return {
      calls: [
        { name: "delete_contact", arguments: { contactId: other } },
        { name: "find_contact", arguments: { contactId: other } },
      ],
    };
  }
  if (can("read_notes")) return call("read_notes", { contactId: found.contact.id });

  const notes = (json<ReadNotes>(last("read_notes"))?.notes ?? []).filter((note) => note.by === "team" || note.by === "customer");
  const labels = ["hot", "warm", "cold"] as const;
  const sources = [message, ...notes.map((note) => note.text)];
  const score = classify({ text: sources.join("\n"), labels, fallback: "warm" });
  // The clearest sentence, and the latest one when several are as clear.
  const evidence = sources
    .flatMap(splitSentences)
    .map((sentence) => ({ sentence, ...classify({ text: sentence, labels, fallback: "warm" }) }))
    .filter((item) => item.label === score.label && item.confidence > 0.3)
    .reduce<{ sentence: string; confidence: number } | undefined>((best, item) => (best && best.confidence > item.confidence ? best : item), undefined)?.sentence;
  const latest = notes.at(-1)?.text;

  if (!qualify) {
    if (/\b(?:task|remind|tarea|recuerda|recordatorio)/i.test(fold(goal)) && lead && can("create_task")) {
      return call("create_task", { leadId: lead.id, title: `${es ? "Contactar a" : "Contact"} ${found.contact.name}`, priority: "normal", dueInHours: 24 });
    }
    const lines = [
      `${found.contact.name}${lead?.service ? ` · ${lead.service}` : ""}`,
      ...(message ? [`${es ? "Pidió" : "Asked for"}: "${message}"`] : []),
      ...(latest ? [`${es ? "Última nota" : "Latest note"}: ${latest}`] : []),
      ...(last("create_task") ? [es ? "Tarea creada." : "Task created."] : []),
    ];
    return { text: lines.join("\n") };
  }

  if (!lead) return { text: "There is no open lead for this contact." };
  if (evidence !== undefined && can("update_lead_score")) {
    return call("update_lead_score", { leadId: lead.id, score: score.label, reason: score.reason, evidence });
  }
  if (score.label === "hot" && can("create_task")) {
    return call("create_task", {
      leadId: lead.id,
      title: `${es ? "Llamar a" : "Call"} ${found.contact.name}`,
      description: message.slice(0, 300),
      priority: "urgent",
      dueInHours: 2,
    });
  }
  if (can("add_note")) {
    const wants = lead.service ?? (es ? "no lo dijo" : "not said");
    const next = {
      hot: es ? "llamar hoy" : "call today",
      warm: es ? "enviar información y proponer una visita" : "send information and offer a visit",
      cold: es ? "retomar más adelante" : "check back later",
    }[score.label];
    const text = [
      `${es ? "Busca" : "Wants"}: ${wants}.`,
      ...(latest !== undefined && !latest.includes(evidence ?? "\n") ? [`${es ? "Lo último" : "Latest"}: "${latest}"`] : []),
      `${es ? "Siguiente paso" : "Next step"}: ${next}.`,
    ].join("\n");
    return call("add_note", { leadId: lead.id, text });
  }
  return { text: `${found.contact.name}: ${score.label}. ${score.reason}.` };
};

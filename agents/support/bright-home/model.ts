/**
 * The fake model of the demo. It follows fixed rules: it recognizes what the customer wants, asks for the same
 * tools as a real model, and writes with what they return. It knows no price, time or policy by itself. It proves
 * that everything around the model works, not how well a real one answers.
 */
import type { Language } from "@ai-agents/contracts";
import { fold } from "@ai-agents/core";
import { MockModel, type MockRules, type RuleContext } from "@ai-agents/models";
import { answerFrom, PRICE, type Fragment } from "./reading.ts";

const JOB = /\bJOB[\p{Dash} ]?(\d{3,6})\b/iu;
/** To move or cancel a visit, which this agent cannot do. */
const CHANGE = /\b(?:cancel|move|reschedule|change|postpone|cancelar|cancela|mover|cambiar|cambia|aplazar|reprogramar)\b/i;
const EMAIL = /[^\s@,;:<>()]+@[^\s@,;:<>()]+\.[a-z]{2,}/i;
const PHONE = /(?<![\p{L}\d-])\+?\(?\d[\d\s().-]{5,}\d(?![\p{L}\d])/u;

type Say = (context: RuleContext) => string;
const both = (en: string | Say, es: string | Say): Record<Language, Say> => ({ en: typeof en === "string" ? () => en : en, es: typeof es === "string" ? () => es : es });

const contactIn = (text: string): { email?: string; phone?: string } => {
  const email = EMAIL.exec(text)?.[0].replace(/\.$/, "");
  const phone = PHONE.exec(text.replace(JOB, " "))?.[0].trim();
  return { ...(email === undefined ? {} : { email }), ...(phone === undefined ? {} : { phone }) };
};
const jobIn = (...texts: readonly string[]): string | undefined => {
  const digits = texts.flatMap((text) => JOB.exec(text)?.[1] ?? []).at(-1);
  return digits === undefined ? undefined : `JOB-${digits}`;
};

const NAME = /(?:my name is|i am|i'm|this is|me llamo|mi nombre es|soy)\s+(\p{Lu}[\p{L}'’-]+(?:\s\p{Lu}[\p{L}'’-]+)?)/u;
/** "Laura Gómez, 512-555-0142". */
const NAME_FIRST = /^\s*(\p{Lu}[\p{L}'’-]+(?:\s\p{Lu}[\p{L}'’-]+)?)\s*[,:;]/u;
const nameIn = (text: string): string | undefined => (NAME.exec(text) ?? new RegExp(NAME, "iu").exec(text) ?? NAME_FIRST.exec(text))?.[1];

// ---------------------------------------------------------------- orders

interface Order {
  found: boolean;
  notice?: string;
  code?: string;
  status?: "scheduled" | "in_progress" | "done" | "cancelled";
  date?: string;
  time?: string;
}

const STATUS: Record<Language, Record<NonNullable<Order["status"]>, string>> = {
  en: { scheduled: "is scheduled for", in_progress: "is under way since", done: "was finished on", cancelled: "is cancelled. It was for" },
  es: { scheduled: "está programada para el", in_progress: "está en curso desde el", done: "se terminó el", cancelled: "está cancelada. Era para el" },
};

function tellOrder(order: Order, language: Language): string {
  if (!order.found || order.status === undefined || order.date === undefined) {
    if (order.notice?.startsWith("Too many") === true) {
      return language === "es" ? "No puedo seguir comprobando datos por aquí. ¿Quieres hablar con una persona?" : "I can't keep checking details here. Would you like to talk to a person?";
    }
    return language === "es"
      ? "Esos datos no coinciden con ninguna visita. Revisa el código y el teléfono o correo con el que la pediste. ¿Quieres hablar con una persona?"
      : "Those details do not match any visit. Please check the code, and the phone or email that you used. Would you like to talk to a person?";
  }
  const day = new Intl.DateTimeFormat(language === "es" ? "es" : "en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" }).format(new Date(`${order.date}T12:00:00Z`)).replace(",", language === "es" ? "" : ",");
  const at = language === "es" ? `a las ${order.time ?? ""}` : `at ${order.time ?? ""}`;
  return `${language === "es" ? "Tu visita" : "Your visit"} ${order.code ?? ""} ${STATUS[language][order.status]} ${day} ${at}.`;
}

const ASK_CONTACT = both(
  (context) => (jobIn(context.text, ...context.before) === undefined ? "Sure. What is the code of the visit (it starts with JOB), and the phone or email that you used?" : "Sure. To check that visit, what phone or email did you use to order it?"),
  (context) => (jobIn(context.text, ...context.before) === undefined ? "Claro. ¿Cuál es el código de la visita (empieza por JOB), y el teléfono o correo que usaste?" : "Claro. Para consultar esa visita, ¿con qué teléfono o correo la pediste?"),
);
const isAboutOrder = ({ text, said }: RuleContext): boolean => jobIn(text) !== undefined || /JOB|that visit|esa visita|do not match any visit|no coinciden/.test(said);

function checkOrder(context: RuleContext) {
  const code = jobIn(...context.before, context.text);
  const { email, phone } = contactIn(context.text);
  const contact = email ?? phone;
  return code === undefined || contact === undefined ? undefined : { tool: "check_order_or_job", input: { code, contact } };
}
const NOT_CHANGED = both(
  "I can't move or cancel it from here, so it stays as it is. Would you like to talk to a person?",
  "No puedo moverla ni cancelarla por aquí, así que sigue como está. ¿Quieres hablar con una persona?",
);
const orderAnswer = (language: Language): Say => (context) => {
  const checked = context.results.find(({ tool }) => tool === "check_order_or_job");
  if (checked === undefined) return ASK_CONTACT[language](context);
  const order = checked.data as Order;
  const wantsChange = [context.text, context.before.at(-1) ?? ""].some((text) => CHANGE.test(text));
  return order.found && order.status === "scheduled" && wantsChange ? `${tellOrder(order, language)} ${NOT_CHANGED[language](context)}` : tellOrder(order, language);
};

// ---------------------------------------------------------------- leads

const WANTS = /\b(?:quote|estimate|hire|book|schedule|sign up|presupuesto|cotizaci[oó]n|contratar|reservar|agendar)\b/i;

function createLead(context: RuleContext) {
  const { email, phone } = contactIn(context.text);
  if (email === undefined && phone === undefined) return undefined;
  const said = [...context.before, context.text];
  const request = said.findLast((text) => WANTS.test(text));
  // Only a phone or an email: nobody knows yet what for.
  if (request === undefined) return undefined;
  // "Yes, but my phone is another one": the name is the one of before.
  const name = said.map(nameIn).findLast((found) => found !== undefined);
  return { tool: "create_lead", input: { ...(name === undefined ? {} : { name }), ...(phone === undefined ? {} : { phone }), ...(email === undefined ? {} : { email }), message: request.slice(0, 500) } };
}
const ASK_LEAD = both(
  "Happy to help. Tell me your name and a phone or an email, and the team will write to you with the day and the price.",
  "Con gusto. Dime tu nombre y un teléfono o un correo, y el equipo te escribe con el día y el precio.",
);

const hasRequest = ({ text, before }: RuleContext): boolean => [...before, text].some((one) => WANTS.test(one));
const ASK_WHAT = both("Thank you. What do you need: a quote, or to check a visit?", "Gracias. ¿Qué necesitas: un presupuesto, o consultar una visita?");

// ---------------------------------------------------------------- answers from the documents

const CHOICE = /Which one is yours\?|¿Cuál es tu caso\?/;
/** The documents say "dormitorios". A real model rewrites the question like this; this one needs a rule. */
const asInTheDocuments = (text: string): string => text.replace(/(?<!\p{L})(?:habitaci[oó]n(?:es)?|rec[aá]maras?)(?!\p{L})/giu, "dormitorios");
/** "3 bedrooms", "and for 4 bedrooms?": only a size, of something said before. */
const ONLY_A_SIZE = /^\s*¿?\s*(?:(?:y|and)\s+)?(?:(?:con|para|for|with)\s+)?\d+\s+(?:dormitorios|bedrooms)\s*[?.!]*\s*$/i;
/** "Do you work on December 24?" is not the answer to "which one is yours?". "And for 3?" is. */
const isAnotherQuestion = (asked: string): boolean => asked.includes("?") && !/\d\s+(?:dormitorios|bedrooms)|\d\W*$/i.test(asked);
/** Such a message, or an answer to "which one is yours?", says nothing alone: the subject is in what was asked before. */
function complete({ text, before, said }: RuleContext): string {
  const asked = asInTheDocuments(text);
  if (!ONLY_A_SIZE.test(asked) && (!CHOICE.test(said) || isAnotherQuestion(asked))) return asked;
  const subject = before.map(asInTheDocuments).findLast((one) => !ONLY_A_SIZE.test(one));
  return subject === undefined ? asked : `${subject.replace(/\d+\s+(?:dormitorios|bedrooms)|[?¿!.]+/gi, "").trim()} ${asked}`;
}
/** "What are your hours, and do you clean pools?" has two answers, and maybe only one is in the documents. */
function questionsIn(context: RuleContext): string[] {
  const whole = complete(context);
  const parts = whole
    .split(/[?]\s*(?=\S)|,?\s+(?:and|y)\s+(?=(?:do|does|how|what|when|can|are|is|which|cu[aá]nto|qu[eé]|tienen|hacen|limpian|puedo|van)\b)/i)
    .filter((part) => part.trim() !== "");
  const [first, second] = parts;
  // "What is BH-204, and how much is it?" is one.
  return first === undefined || second === undefined || PRICE.test(fold(second)) ? [whole] : [first, second];
}
const search = (index: number) => (context: RuleContext) => {
  const question = questionsIn(context)[index];
  return question === undefined ? undefined : { tool: "search_knowledge", input: { question } };
};
const UNKNOWN = both(
  "I don't have that information. Would you like to talk to a person?",
  "No tengo esa información. ¿Quieres hablar con una persona?",
);
const fromDocuments = (language: Language): Say => (context) => {
  const questions = questionsIn(context);
  const answers = questions.map((question, index) => {
    const { hits = [] } = (context.results[index]?.data ?? {}) as { hits?: Fragment[] };
    return answerFrom({ question, before: context.before.at(-1), hits, language });
  });
  const known = [...new Set(answers.filter((answer) => answer !== undefined))].join(" ");
  if (known === "" || answers.length === 1) return known === "" ? UNKNOWN[language](context) : known;
  if (!answers.includes(undefined)) return known;
  const missing = (questions[answers.indexOf(undefined)] ?? "").replace(/^[\s¿,]+|[\s?.]+$/g, "");
  return language === "es" ? `${known} Sobre «${missing}» no tengo información. ¿Quieres hablar con una persona?` : `${known} I don't have information about "${missing}". Would you like to talk to a person?`;
};
const callPerson = (reason: string) => ({ text }: RuleContext) => ({ tool: "request_human", input: { reason, summary: text.slice(0, 300) } });

const offersPerson = ({ said }: RuleContext): boolean => /talk to a person\?|hablar con una persona\?/.test(said);

const rules: MockRules = {
  intents: [
    {
      intent: "greeting",
      when: { en: ["hi", "hello", "hey", "good morning", "good afternoon"], es: ["hola", "buenas", "buenos dias", "buenas tardes"] },
      answer: both("Hi! How can I help you with your home?", "¡Hola! ¿En qué te ayudo con tu casa?"),
    },
    {
      intent: "identity",
      when: { en: ["are you a real person", "are you a person", "are you human", "are you a robot", "are you a bot"], es: ["eres una persona", "eres un robot", "eres un bot", "eres humano", "eres humana"] },
      answer: both("I'm an AI assistant. If you prefer a person of the team, just tell me.", "Soy un asistente de IA. Si prefieres una persona del equipo, solo dímelo."),
    },
    {
      intent: "thanks",
      when: { en: ["thank you", "thanks", "bye"], es: ["gracias", "adios", "chao"] },
      answer: both("You're welcome! I'm here if you need anything else.", "¡Con gusto! Aquí estoy si necesitas algo más."),
    },
    {
      intent: "question",
      when: {
        en: ["how", "what", "when", "where", "which", "who", "do you", "are you", "can you", "can i", "do i", "is there", "price", "cost", "prices", "hours", "warranty", "refund", "cancel", "and for", "and on", "not cleaned well", "broke", "broken", "damaged", "and to", "my dog", "my cat", "bedroom", "bedrooms", "invoice"],
        es: ["cuanto", "cuantos", "que", "cual", "cuando", "donde", "quien", "como", "hay", "tienen", "hacen", "van a", "puedo", "precio", "precios", "cuesta", "horario", "garantia", "reembolso", "cancelar", "aceptan", "abren", "y los", "y el", "y la", "y para", "rompieron", "quedo limpio", "quedo bien", "trabajan", "reparan", "cobran", "dan", "factura", "dormitorio", "dormitorios", "habitacion", "habitaciones", "recamara", "recamaras"],
      },
      steps: [search(0), search(1)],
      answer: { en: fromDocuments("en"), es: fromDocuments("es") },
    },
    {
      intent: "order",
      when: {
        en: ["cancel my visit", "move my visit", "change my visit", "my order", "my visit", "my job", "my booking", "my appointment", "status of", "check a visit", "check my visit", "check my order", "when is my visit"],
        es: ["cancelar mi visita", "mover mi visita", "cambiar mi visita", "mi pedido", "mi visita", "mi cita", "mi reserva", "mi orden", "estado de", "consultar una visita", "consultar mi visita", "cuando es mi visita"],
      },
      pattern: JOB,
      steps: [checkOrder],
      answer: { en: orderAnswer("en"), es: orderAnswer("es") },
    },
    {
      intent: "lead",
      when: {
        en: ["quote", "a quote", "estimate", "hire", "i want to book", "i'd like to book", "book a cleaning", "book a visit", "schedule a cleaning", "sign up"],
        es: ["presupuesto", "un presupuesto", "cotizacion", "contratar", "quiero reservar", "quisiera reservar", "agendar", "quiero contratar"],
      },
      steps: [createLead],
      answer: ASK_LEAD,
    },
    {
      intent: "details",
      when: { en: ["my name is"], es: ["me llamo", "mi nombre es"] },
      pattern: new RegExp(`${EMAIL.source}|\\(?\\d{3}\\)?[ .-]\\d{3}[ .-]\\d{4}|\\d{3}-\\d{4}`, "i"),
      steps: [(context) => (isAboutOrder(context) ? checkOrder(context) : createLead(context))],
      answer: {
        en: (context) => (isAboutOrder(context) ? orderAnswer("en")(context) : hasRequest(context) ? ASK_LEAD.en(context) : ASK_WHAT.en(context)),
        es: (context) => (isAboutOrder(context) ? orderAnswer("es")(context) : hasRequest(context) ? ASK_LEAD.es(context) : ASK_WHAT.es(context)),
      },
    },
    {
      intent: "upset",
      when: {
        en: ["unacceptable", "terrible service", "worst", "furious", "angry", "fed up", "this is a disaster", "third time", "ridiculous", "very disappointed"],
        es: ["inaceptable", "pesimo servicio", "pesimo", "el peor", "furioso", "furiosa", "harto", "harta", "estoy molesto", "estoy molesta", "muy molesto", "muy molesta", "un desastre", "tercera vez", "una verguenza"],
      },
      steps: [callPerson("upset_customer")],
      answer: UNKNOWN,
    },
    {
      intent: "agreed",
      when: { en: ["yes", "yes please", "sure", "ok"], es: ["si", "si por favor", "claro", "dale", "vale"] },
      pattern: /[👍✅👌]/u,
      steps: [(context) => (context.results.length === 0 && offersPerson(context) ? callPerson("customer_asked")(context) : undefined)],
      answer: both(
        ({ results }) => (results.some(({ tool }) => tool === "create_lead") ? "The team has your request. A person will write to you to confirm the day and the price." : "How can I help you?"),
        ({ results }) => (results.some(({ tool }) => tool === "create_lead") ? "El equipo ya tiene tu solicitud. Una persona te escribirá para confirmar el día y el precio." : "¿En qué te ayudo?"),
      ),
    },
    {
      intent: "declined",
      when: { en: ["no", "no thanks"], es: ["no gracias", "mejor no"] },
      answer: both("No problem, I won't send anything. Is there something else that I can help you with?", "Sin problema, no envío nada. ¿Te ayudo con algo más?"),
    },
  ],
};

export const supportModel = (): MockModel => MockModel.rules(rules);

/** Only to see that the words of the rules are written as they are compared. */
export const ruleWords = (): string[] => rules.intents.flatMap(({ when }) => [...when.en, ...when.es]).filter((word) => word !== fold(word));

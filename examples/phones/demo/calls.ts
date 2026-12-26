/**
 * The calls of the demo. What the caller says, and what the model of the platform decides, are written here; what the
 * server answers to each request, what it books and what it writes to somebody happen when it runs.
 */
import type { ScriptAnswer, ScriptLine } from "@ai-agents/voice/testing";

export interface DemoCall {
  business: string;
  title: { es: string; en: string };
  from: string;
  /** When it comes. */
  now: string;
  lines: readonly ScriptLine[];
  durationSeconds?: number;
}

const firstFree = (answers: readonly ScriptAnswer[]): string => (answers[0]?.data?.result as { options: { startsAt: string }[] } | undefined)?.options[0]?.startsAt ?? "";

export const CALLS: readonly DemoCall[] = [
  {
    business: "pinturas-olmo",
    title: { es: "Pinturas Olmo solo toma recados", en: "Pinturas Olmo only takes messages" },
    from: "+16045550142",
    now: "2026-07-20T17:00:00.000Z",
    durationSeconds: 65,
    lines: [
      { caller: "Hola, quiero pintar la cerca de mi casa. ¿Cuánto cuesta?" },
      { agent: "El precio lo da el equipo después de medir, y la visita para medir es gratis. ¿Quieres que te llamen?" },
      { caller: "Sí, por favor." },
      { agent: "¿Cómo te llamas?" },
      { caller: "Laura Gómez." },
      { agent: "¿Y a qué teléfono te llamamos?" },
      { caller: "Al seis cero cuatro, cinco cinco cinco, cero uno cuatro dos." },
      { asks: "take_message", with: { about: "Quiere pintar la cerca de su casa. Pide una visita para medir.", name: "Laura Gómez", phone: "604 555 0142" } },
      { caller: "No, eso es todo. Gracias." },
      { asks: "end_call", with: { reason: "finished" } },
    ],
  },
  {
    business: "limpieza-arce",
    title: { es: "Limpieza Arce agenda, recuerda la visita y pregunta cómo fue", en: "Limpieza Arce books, reminds of the visit and asks how it went" },
    from: "+16045550171",
    now: "2026-07-20T17:30:00.000Z",
    durationSeconds: 140,
    lines: [
      { caller: "Hola, necesito una limpieza profunda el viernes a las dos de la tarde." },
      { asks: "find_times", with: { service: "Limpieza profunda", when: "el viernes a las dos de la tarde" } },
      { caller: "Sí, por favor." },
      { agent: "¿A nombre de quién?" },
      { caller: "Marcos Rey." },
      { agent: "¿Un teléfono y la dirección?" },
      { caller: "Seis cero cuatro, cinco cinco cinco, cero uno siete uno. Calle Alder quince." },
      { agent: "¿Te mando un mensaje de texto para recordarte la visita?" },
      { caller: "Sí, está bien." },
      { asks: "book_visit", with: (answers) => ({ service: "Limpieza profunda", startsAt: firstFree(answers), name: "Marcos Rey", phone: "604 555 0171", address: "15 Alder Street", mayText: true }) },
      { caller: "Sí." },
      { asks: "confirm_action" },
      { caller: "Nada más, gracias." },
      { asks: "end_call", with: { reason: "finished" } },
    ],
  },
  {
    business: "limpieza-arce",
    title: { es: "Alguien llama a Limpieza Arce y cuelga", en: "Somebody calls Limpieza Arce and hangs up" },
    from: "+16045550188",
    now: "2026-07-20T22:00:00.000Z",
    lines: [{ caller: "¿Aló?" }],
  },
  {
    business: "techos-cumbre",
    title: { es: "Techos Cumbre, a las tres de la mañana, con agua entrando", en: "Techos Cumbre, at three in the morning, with water coming in" },
    from: "+12145550134",
    now: "2026-07-21T08:00:00.000Z",
    durationSeconds: 50,
    lines: [
      { caller: "Water is coming in through my living room ceiling!" },
      { agent: "I'm sorry. What is the address, and a phone where they can reach you?" },
      { caller: "22 Cedar Lane, Dallas. Two one four, five five five, zero one three four." },
      // She speaks English, and this team reads Spanish.
      { asks: "take_message", with: { about: "Le entra agua por el techo de la sala, en 22 Cedar Lane, Dallas", phone: "214 555 0134", isUrgent: true } },
      { caller: "Can I talk to somebody right now?" },
      { asks: "request_human", with: { reason: "customer_asked" } },
    ],
  },
];

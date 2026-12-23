/** What the website of Bright Home says, in its two languages. The same facts as its documents: a test compares the prices. */
export type Language = "en" | "es";

export interface Price {
  code: string;
  name: Record<Language, string>;
  usd: number;
  per?: Record<Language, string>;
}

const window = { en: "per window", es: "por ventana" };
const room = { en: "per room", es: "por habitación" };
const hour = { en: "per hour", es: "por hora" };

export const PRICES: readonly { title: Record<Language, string>; note: Record<Language, string>; prices: readonly Price[] }[] = [
  {
    title: { en: "Cleaning", es: "Limpieza" },
    note: { en: "Products and tools included", es: "Productos y herramientas incluidos" },
    prices: [
      { code: "BH-101", name: { en: "Standard, up to 2 bedrooms", es: "Estándar, hasta 2 dormitorios" }, usd: 120 },
      { code: "BH-102", name: { en: "Standard, 3 bedrooms", es: "Estándar, 3 dormitorios" }, usd: 150 },
      { code: "BH-110", name: { en: "Deep, up to 2 bedrooms", es: "Profunda, hasta 2 dormitorios" }, usd: 210 },
      { code: "BH-111", name: { en: "Deep, 3 bedrooms", es: "Profunda, 3 dormitorios" }, usd: 265 },
      { code: "BH-120", name: { en: "Move-out, up to 2 bedrooms", es: "Por mudanza, hasta 2 dormitorios" }, usd: 240 },
      { code: "BH-104", name: { en: "Weekly plan, each visit", es: "Plan semanal, cada visita" }, usd: 99 },
    ],
  },
  {
    title: { en: "Repairs", es: "Reparaciones" },
    note: { en: "90 days of warranty", es: "90 días de garantía" },
    prices: [
      { code: "BH-200", name: { en: "Diagnostic visit, discounted from the repair", es: "Diagnóstico, se descuenta de la reparación" }, usd: 49 },
      { code: "BH-206", name: { en: "Leak under the sink", es: "Fuga bajo el fregadero" }, usd: 135 },
      { code: "BH-204", name: { en: "Water heater inspection", es: "Revisión del calentador" }, usd: 89 },
      { code: "BH-212", name: { en: "Ceiling fan installation", es: "Instalación de ventilador" }, usd: 145 },
      { code: "BH-220", name: { en: "Door lock replacement", es: "Cambio de cerradura" }, usd: 115 },
      { code: "BH-241", name: { en: "TV wall mounting", es: "Televisor en la pared" }, usd: 105 },
    ],
  },
  {
    title: { en: "Add to a visit", es: "Para añadir" },
    note: { en: "While we are already there", es: "Ya que estamos allí" },
    prices: [
      { code: "BH-151", name: { en: "Oven", es: "Horno" }, usd: 38 },
      { code: "BH-152", name: { en: "Refrigerator", es: "Refrigerador" }, usd: 32 },
      { code: "BH-141", name: { en: "Sofa, 3 seats", es: "Sofá de 3 plazas" }, usd: 85 },
      { code: "BH-150", name: { en: "Windows, both sides", es: "Ventanas, por los dos lados" }, usd: 9, per: window },
      { code: "BH-140", name: { en: "Carpets", es: "Alfombras" }, usd: 45, per: room },
      { code: "BH-302", name: { en: "Ironing", es: "Planchado" }, usd: 30, per: hour },
    ],
  },
];

export const TAGS = ["BH-142", "BH-150", "BH-203", "BH-241", "BH-141", "BH-151"] as const;
/** What is written on each part of the house, and what the chat is asked when it is touched. */
export const HOUSE: Record<(typeof TAGS)[number], { usd: number; label: Record<Language, string>; question: Record<Language, string> }> = {
  "BH-142": { usd: 60, label: { en: "Mattress", es: "Colchón" }, question: { en: "How much is mattress cleaning?", es: "¿Cuánto cuesta la limpieza de colchón?" } },
  "BH-150": { usd: 9, label: { en: "Each window", es: "Cada ventana" }, question: { en: "How much is window cleaning?", es: "¿Cuánto cuesta la limpieza de ventanas?" } },
  "BH-203": { usd: 125, label: { en: "Toilet repair", es: "Inodoro" }, question: { en: "How much is a toilet repair?", es: "¿Cuánto cuesta la reparación de inodoro?" } },
  "BH-241": { usd: 105, label: { en: "TV on the wall", es: "TV en la pared" }, question: { en: "How much is TV wall mounting?", es: "¿Cuánto cuesta instalar un televisor en la pared?" } },
  "BH-141": { usd: 85, label: { en: "Sofa", es: "Sofá" }, question: { en: "How much is sofa cleaning?", es: "¿Cuánto cuesta la limpieza de sofá?" } },
  "BH-151": { usd: 38, label: { en: "Oven", es: "Horno" }, question: { en: "How much is oven cleaning?", es: "¿Cuánto cuesta la limpieza de horno?" } },
};

export const AREAS: readonly { name: string; fee: number; days: Record<Language, string> }[] = [
  { name: "Riverton", fee: 0, days: { en: "Monday to Saturday", es: "Lunes a sábado" } },
  { name: "Oakdale", fee: 10, days: { en: "Monday to Saturday", es: "Lunes a sábado" } },
  { name: "Maple Heights", fee: 10, days: { en: "Monday to Friday", es: "Lunes a viernes" } },
  { name: "Lakeside", fee: 18, days: { en: "Tuesday and Thursday", es: "Martes y jueves" } },
  { name: "Pine Valley", fee: 25, days: { en: "Wednesday", es: "Miércoles" } },
];

export const TEXTS = {
  en: {
    title: "Bright Home, cleaning and repairs in Riverton",
    description: "Home cleaning and small repairs in Riverton and the towns around it, with the price before the visit.",
    skip: "Skip to the content",
    nav: { prices: "Prices", promises: "Our promises", areas: "Where we go", contact: "Contact" },
    other: { language: "es", href: "/es/", label: "Español" },
    headline: "A clean home where everything works",
    lead: "One team for the cleaning and for the small repairs that never get done. You know the price before we ring the bell.",
    ask: "Ask us anything",
    see: "See the prices",
    houseHint: "Touch a price in the house to ask about it",
    houseLabel: "A house seen from inside: a bedroom and a bathroom above, a living room and a kitchen below",
    pricesTitle: "The price is the one you see",
    pricesLead: "In US dollars, for the whole service, with taxes. These are the most asked for. The chat knows the rest.",
    promisesTitle: "If it is not right, we come back",
    promises: [
      ["48 hours", "Something was not cleaned well? Send us a photo in the next 48 hours, and we clean it again at no cost."],
      ["90 days", "Every repair has a warranty of 90 days, for the work and for the parts that we bring."],
      ["24 hours", "Plans change. Cancel or move your visit for free up to 24 hours before it starts."],
      ["$5,000", "We are insured. If we break something, the insurance pays up to that amount for each accident."],
    ],
    areasTitle: "Riverton and the towns around it",
    areasLead: "The travel fee is for the visit, not for each hour. We do not go to other towns.",
    free: "No fee",
    contactTitle: "Talk to us",
    contactLead: "The assistant in the corner answers at any time, and passes you to a person when you ask for one.",
    hours: [["Monday to Friday", "8:00 am to 6:00 pm"], ["Saturday", "9:00 am to 2:00 pm"], ["Sunday", "Closed"]],
    office: "Office",
    leak: "Water leak, every day until 10:00 pm",
    invented: "Bright Home is an invented company. This website is a demo of a support agent, and its model is a mock.",
    chat: { title: "Bright Home", suggestions: ["How much is a deep cleaning?", "How late can I cancel for free?", "When is my visit JOB-1042?"] },
  },
  es: {
    title: "Bright Home, limpieza y reparaciones en Riverton",
    description: "Limpieza del hogar y pequeñas reparaciones en Riverton y sus alrededores, con el precio antes de la visita.",
    skip: "Ir al contenido",
    nav: { prices: "Precios", promises: "Lo que prometemos", areas: "Dónde trabajamos", contact: "Contacto" },
    other: { language: "en", href: "/", label: "English" },
    headline: "Una casa limpia donde todo funciona",
    lead: "Un solo equipo para la limpieza y para esas pequeñas reparaciones que siempre quedan pendientes. Sabes el precio antes de que toquemos el timbre.",
    ask: "Pregúntanos",
    see: "Ver los precios",
    houseHint: "Toca un precio de la casa para preguntar por él",
    houseLabel: "Una casa vista por dentro: un dormitorio y un baño arriba, una sala y una cocina abajo",
    pricesTitle: "El precio es el que ves",
    pricesLead: "En dólares, por el servicio completo y con impuestos. Estos son los más pedidos. El chat conoce los demás.",
    promisesTitle: "Si no quedó bien, volvemos",
    promises: [
      ["48 horas", "¿Algo no quedó limpio? Envíanos una foto en las siguientes 48 horas y lo limpiamos otra vez sin costo."],
      ["90 días", "Cada reparación tiene 90 días de garantía, por el trabajo y por las piezas que ponemos nosotros."],
      ["24 horas", "Los planes cambian. Cancela o mueve tu visita gratis hasta 24 horas antes de que empiece."],
      ["$5,000", "Tenemos seguro. Si rompemos algo, el seguro paga hasta esa cantidad por cada accidente."],
    ],
    areasTitle: "Riverton y sus alrededores",
    areasLead: "El desplazamiento se cobra por visita, no por hora. No vamos a otras localidades.",
    free: "Sin cargo",
    contactTitle: "Habla con nosotros",
    contactLead: "El asistente de la esquina responde a cualquier hora, y te pasa con una persona cuando la pides.",
    hours: [["Lunes a viernes", "8:00 a 18:00"], ["Sábado", "9:00 a 14:00"], ["Domingo", "Cerrado"]],
    office: "Oficina",
    leak: "Fuga de agua, todos los días hasta las 22:00",
    invented: "Bright Home es una empresa inventada. Esta web es la demo de un agente de soporte, y su modelo es de mentira.",
    chat: { title: "Bright Home", suggestions: ["¿Cuánto cuesta una limpieza profunda?", "¿Hasta cuándo puedo cancelar gratis?", "Quiero consultar mi visita JOB-1042"] },
  },
} as const;

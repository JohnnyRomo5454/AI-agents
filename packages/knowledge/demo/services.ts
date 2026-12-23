/** The price list of Bright Home, an invented company. The PDF, the CSV and the old list come from here. */
export interface Service {
  code: string;
  en: string;
  es: string;
  usd: number;
  /** Per hour, per window… Absent: for the whole service. */
  per?: { en: string; es: string };
}

const HOUR = { en: "hour", es: "hora" };
const WINDOW = { en: "window", es: "ventana" };
const ROOM = { en: "room", es: "habitación" };

export const CLEANING: readonly Service[] = [
  { code: "BH-101", en: "Standard cleaning, up to 2 bedrooms", es: "Limpieza estándar, hasta 2 dormitorios", usd: 120 },
  { code: "BH-102", en: "Standard cleaning, 3 bedrooms", es: "Limpieza estándar, 3 dormitorios", usd: 150 },
  { code: "BH-103", en: "Standard cleaning, 4 bedrooms", es: "Limpieza estándar, 4 dormitorios", usd: 185 },
  { code: "BH-104", en: "Weekly cleaning plan, each visit", es: "Plan de limpieza semanal, cada visita", usd: 99 },
  { code: "BH-105", en: "Two-week cleaning plan, each visit", es: "Plan de limpieza quincenal, cada visita", usd: 108 },
  { code: "BH-110", en: "Deep cleaning, up to 2 bedrooms", es: "Limpieza profunda, hasta 2 dormitorios", usd: 210 },
  { code: "BH-111", en: "Deep cleaning, 3 bedrooms", es: "Limpieza profunda, 3 dormitorios", usd: 265 },
  { code: "BH-112", en: "Deep cleaning, 4 bedrooms", es: "Limpieza profunda, 4 dormitorios", usd: 320 },
  { code: "BH-120", en: "Move-out cleaning, up to 2 bedrooms", es: "Limpieza por mudanza, hasta 2 dormitorios", usd: 240 },
  { code: "BH-121", en: "Move-out cleaning, 3 bedrooms", es: "Limpieza por mudanza, 3 dormitorios", usd: 310 },
  { code: "BH-130", en: "Cleaning after building work", es: "Limpieza de final de obra", usd: 58, per: HOUR },
  { code: "BH-140", en: "Carpet cleaning", es: "Limpieza de alfombras", usd: 45, per: ROOM },
  { code: "BH-141", en: "Sofa cleaning, 3 seats", es: "Limpieza de sofá de 3 plazas", usd: 85 },
  { code: "BH-142", en: "Mattress cleaning", es: "Limpieza de colchón", usd: 60 },
  { code: "BH-150", en: "Window cleaning, inside and outside", es: "Limpieza de ventanas, por dentro y por fuera", usd: 9, per: WINDOW },
  { code: "BH-151", en: "Oven cleaning", es: "Limpieza de horno", usd: 38 },
  { code: "BH-152", en: "Refrigerator cleaning", es: "Limpieza de refrigerador", usd: 32 },
];

export const REPAIRS: readonly Service[] = [
  { code: "BH-200", en: "Diagnostic visit, discounted from the repair", es: "Visita de diagnóstico, se descuenta de la reparación", usd: 49 },
  { code: "BH-201", en: "Faucet replacement, without the faucet", es: "Cambio de grifo, sin incluir el grifo", usd: 95 },
  { code: "BH-202", en: "Unclogging a sink or a shower", es: "Desatasco de lavabo o ducha", usd: 110 },
  { code: "BH-203", en: "Toilet repair", es: "Reparación de inodoro", usd: 125 },
  { code: "BH-204", en: "Water heater inspection", es: "Revisión del calentador de agua", usd: 89 },
  { code: "BH-205", en: "Water heater installation, without the heater", es: "Instalación del calentador de agua, sin incluir el aparato", usd: 480 },
  { code: "BH-206", en: "Leak repair under the sink", es: "Reparación de fuga bajo el fregadero", usd: 135 },
  { code: "BH-210", en: "Outlet or switch replacement", es: "Cambio de enchufe o interruptor", usd: 65 },
  { code: "BH-211", en: "Ceiling lamp installation", es: "Instalación de lámpara de techo", usd: 90 },
  { code: "BH-212", en: "Ceiling fan installation", es: "Instalación de ventilador de techo", usd: 145 },
  { code: "BH-220", en: "Door lock replacement", es: "Cambio de cerradura", usd: 115 },
  { code: "BH-221", en: "Interior door adjustment", es: "Ajuste de puerta interior", usd: 70 },
  { code: "BH-230", en: "Drywall repair, up to 1 square meter", es: "Reparación de pared de yeso, hasta 1 metro cuadrado", usd: 130 },
  { code: "BH-231", en: "Interior painting, walls only", es: "Pintura interior, solo paredes", usd: 220, per: ROOM },
  { code: "BH-240", en: "Furniture assembly", es: "Montaje de muebles", usd: 55, per: HOUR },
  { code: "BH-241", en: "TV wall mounting", es: "Instalación de televisor en la pared", usd: 105 },
];

export const EXTRAS: readonly Service[] = [
  { code: "BH-301", en: "Laundry, wash and fold", es: "Lavado y doblado de ropa", usd: 28 },
  { code: "BH-302", en: "Ironing", es: "Planchado", usd: 30, per: HOUR },
  { code: "BH-303", en: "Balcony or patio cleaning", es: "Limpieza de balcón o patio", usd: 50 },
  { code: "BH-304", en: "Eco products for the whole visit", es: "Productos ecológicos para toda la visita", usd: 12 },
  { code: "BH-310", en: "Visit outside of office hours", es: "Visita fuera del horario de atención", usd: 60 },
];

export const SECTIONS: readonly { en: string; services: readonly Service[] }[] = [
  { en: "Cleaning", services: CLEANING },
  { en: "Repairs", services: REPAIRS },
  { en: "Extras", services: EXTRAS },
];

export const priceIn = ({ usd, per }: Service, language: "en" | "es"): string => (per === undefined ? `$${usd}` : `$${usd} ${language === "en" ? "per" : "por"} ${per[language]}`);

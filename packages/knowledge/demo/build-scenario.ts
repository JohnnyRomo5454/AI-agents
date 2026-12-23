/** Writes the PDF, Word and CSV files of `scenarios/bright-home`. The rest are written by hand. */
import { writeFileSync } from "node:fs";
import { argv } from "node:process";
import { fileURLToPath } from "node:url";
import { heading, item, makeDocx, makePdf, paragraph, table, type PdfPage, type PdfText } from "./make-files.ts";
import { priceIn, SECTIONS } from "./services.ts";

const COLUMNS = [60, 130, 440];
const TOP = 720;
const BOTTOM = 80;
const ROW = 18;

/** A table that goes on in the next page, with its titles again and the footer in every page, as real ones do. */
function priceList(): Uint8Array {
  const pages: PdfText[][] = [];
  let y = 0;
  const write = (cells: readonly string[], size = 10): void => {
    cells.forEach((text, index) => pages.at(-1)?.push({ text, x: COLUMNS[index] ?? 60, y, size }));
    y -= ROW;
  };
  const newPage = (): void => {
    pages.push([{ text: `Bright Home - Services and prices 2026 - ${pages.length + 1}`, x: 60, y: 40, size: 8 }]);
    y = TOP;
  };
  const titles = ["Code", "Service", "Price"];

  newPage();
  write(["Services and prices 2026"], 20);
  y -= ROW;
  write(["Prices in US dollars, taxes included. Products and tools are included unless the list says otherwise."]);
  for (const { en, services } of SECTIONS) {
    y -= ROW;
    if (y < BOTTOM + 3 * ROW) newPage();
    write([en], 14);
    y -= 6;
    write(titles);
    for (const service of services) {
      if (y < BOTTOM) {
        newPage();
        write(titles);
      }
      write([service.code, service.en, priceIn(service, "en")]);
    }
  }
  return makePdf(pages.map((texts): PdfPage => ({ texts })));
}

/** As a spreadsheet in Spanish saves it: with semicolons and a BOM. */
const listInSpanish = (): string =>
  `\uFEFFCódigo;Servicio;Precio\r\n${SECTIONS.flatMap(({ services }) => services.map((service) => `${service.code};${/[;"]/.test(service.es) ? `"${service.es}"` : service.es};${priceIn(service, "es")}`)).join("\r\n")}\r\n`;

/** It has expired, and its prices look as good as the new ones. */
const oldList = (): Uint8Array =>
  makeDocx(
    heading("Services and prices 2024") +
      paragraph("Prices in US dollars, valid until December 31, 2025.") +
      table([
        ["Code", "Service", "Price"],
        ["BH-101", "Standard cleaning, up to 2 bedrooms", "$95"],
        ["BH-110", "Deep cleaning, up to 2 bedrooms", "$170"],
        ["BH-120", "Move-out cleaning, up to 2 bedrooms", "$205"],
        ["BH-204", "Water heater inspection", "$72"],
        ["BH-151", "Oven cleaning", "$30"],
      ]),
  );

const cancellation = (): Uint8Array =>
  makeDocx(
    heading("Cancellation policy") +
      heading("Cancel or change a visit", 2) +
      paragraph("You can cancel or change your visit for free up to 24 hours before it starts.") +
      paragraph("With less than 24 hours, the late cancellation fee is $40.") +
      heading("If you are not at home", 2) +
      paragraph("The team waits 15 minutes at the door and calls you twice. After that, the visit counts as a late cancellation.") +
      heading("If we cancel", 2) +
      paragraph("When we have to cancel, you choose:") +
      item("a new visit in the next 3 business days, or") +
      item("your money back, complete."),
  );

const cancellationInSpanish = (): Uint8Array =>
  makeDocx(
    heading("Política de cancelación") +
      heading("Cancelar o cambiar una visita", 2) +
      paragraph("Puedes cancelar o cambiar tu visita gratis hasta 24 horas antes de que empiece.") +
      paragraph("Con menos de 24 horas, el cargo por cancelación tardía es de $40.") +
      heading("Si no estás en casa", 2) +
      paragraph("El equipo espera 15 minutos en la puerta y te llama dos veces. Después, la visita cuenta como cancelación tardía.") +
      heading("Si cancelamos nosotros", 2) +
      paragraph("Cuando tenemos que cancelar, tú eliges:") +
      item("una visita nueva en los próximos 3 días hábiles, o") +
      item("la devolución completa de tu dinero."),
  );

export const buildFiles = (): Record<string, Uint8Array> => ({
  "services-and-prices-2026.pdf": priceList(),
  "lista-de-precios-2026.csv": new TextEncoder().encode(listInSpanish()),
  "services-and-prices-2024.docx": oldList(),
  "cancellation-policy.docx": cancellation(),
  "politica-de-cancelacion.docx": cancellationInSpanish(),
});

if (argv[1] === fileURLToPath(import.meta.url)) {
  for (const [name, content] of Object.entries(buildFiles())) writeFileSync(new URL(`../../../scenarios/bright-home/documents/${name}`, import.meta.url), content);
}

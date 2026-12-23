/*
 * The invented documents, written from their data: the right answer of each one is what it was written from.
 * Every line is one text, or the cells of a row.
 */
export type Row = string | readonly string[];

export type Values = Record<string, unknown>;

export interface Written {
  pages: Row[][];
  values: Values;
}

export interface Bill {
  layout: "classic" | "modern" | "spanish";
  supplier: string;
  number: string;
  issued: string;
  due?: string;
  currency: string;
  order?: string;
  taxId?: string;
  lines: readonly (readonly [string, number, number])[];
  discount?: number;
  taxRate?: number;
  /** "CREDIT NOTE": everything is negative. */
  isCredit?: boolean;
  /** What the total says instead of the right one. */
  total?: number;
  /** Lines of this many go to a second page. */
  split?: number;
}

const MONTHS_EN = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const parts = (iso: string): [string, number, string] => [iso.slice(0, 4), Number(iso.slice(5, 7)), iso.slice(8)];

const DATES: Record<Bill["layout"], (iso: string) => string> = {
  classic: (iso) => {
    const [year, month, day] = parts(iso);
    return `${MONTHS_EN[month - 1]} ${Number(day)}, ${year}`;
  },
  modern: (iso) => {
    const [year, month, day] = parts(iso);
    return `${Number(day)} ${MONTHS_EN[month - 1]} ${year}`;
  },
  spanish: (iso) => {
    const [year, month, day] = parts(iso);
    return `${day}/${String(month).padStart(2, "0")}/${year}`;
  },
};

export const amount = (value: number, style: "en" | "es"): string => {
  const [whole = "", cents = ""] = Math.abs(value).toFixed(2).split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+$)/g, style === "en" ? "," : ".");
  return `${value < 0 ? "-" : ""}${grouped}${style === "en" ? "." : ","}${cents}`;
};

const round = (value: number): number => Math.round(value * 100) / 100;

const WORDS = {
  classic: { title: "INVOICE", credit: "CREDIT NOTE", supplier: "From", number: "Invoice No", creditNumber: "Credit note No", issued: "Date", due: "Due date", order: "PO", taxId: "Tax ID", to: "Bill to", header: ["Description", "Qty", "Unit price", "Amount"], subtotal: "Subtotal", discount: "Discount", tax: "Tax", total: "Total" },
  modern: { title: "TAX INVOICE", credit: "CREDIT NOTE", supplier: "Vendor", number: "Invoice #", creditNumber: "Credit note No", issued: "Issued", due: "Payment due", order: "Purchase order", taxId: "VAT ID", to: "Billed to", header: ["Item", "Quantity", "Price", "Line total"], subtotal: "Sub total", discount: "Discount", tax: "VAT", total: "Amount due" },
  spanish: { title: "FACTURA", credit: "NOTA DE CRÉDITO", supplier: "Proveedor", number: "Factura No", creditNumber: "Nota de crédito No", issued: "Fecha", due: "Vencimiento", order: "Orden de compra", taxId: "RFC", to: "Cliente", header: ["Concepto", "Cant", "Precio unitario", "Importe"], subtotal: "Subtotal", discount: "Descuento", tax: "IVA", total: "Total a pagar" },
};

export function bill(data: Bill): Written {
  const words = WORDS[data.layout];
  const style = data.layout === "spanish" ? "es" : "en";
  const date = DATES[data.layout];
  const sign = data.isCredit === true ? -1 : 1;
  const rows = data.lines.map(([description, quantity, price]) => ({ description, quantity, price: price * sign, amount: round(quantity * price * sign) }));
  const subtotal = round(rows.reduce((total, row) => total + row.amount, 0));
  const discount = data.discount === undefined ? 0 : data.discount;
  const tax = data.taxRate === undefined ? undefined : round((subtotal - sign * discount) * data.taxRate);
  const total = data.total ?? round(subtotal - sign * discount + (tax ?? 0));

  const head: Row[] = [
    data.isCredit === true ? words.credit : words.title,
    `${words.supplier}: ${data.supplier}`,
    ...(data.taxId === undefined ? [] : [`${words.taxId}: ${data.taxId}`]),
    `${data.isCredit === true ? words.creditNumber : words.number}: ${data.number}`,
    `${words.issued}: ${date(data.issued)}`,
    ...(data.due === undefined ? [] : [`${words.due}: ${date(data.due)}`]),
    `${data.layout === "spanish" ? "Moneda" : "Currency"}: ${data.currency}`,
    ...(data.order === undefined ? [] : [`${words.order}: ${data.order}`]),
    `${words.to}: Bright Home Cleaning`,
  ];
  const table: Row[] = rows.map((row) => [row.description, String(row.quantity), amount(row.price, style), amount(row.amount, style)]);
  const foot: Row[] = [
    [words.subtotal, amount(subtotal, style)],
    ...(data.discount === undefined ? [] : [[words.discount, amount(discount, style)]]),
    ...(tax === undefined ? [] : [[words.tax, amount(tax, style)]]),
    [words.total, amount(total, style)],
  ];
  const at = data.split ?? table.length;
  const pages =
    data.split === undefined
      ? [[...head, words.header, ...table, ...foot]]
      : [
          [...head, words.header, ...table.slice(0, at)],
          [words.header, ...table.slice(at), ...foot],
        ];

  const values: Values = {
    supplier: data.supplier,
    number: data.number,
    issueDate: data.issued,
    currency: data.currency,
    subtotal,
    total,
    ...(data.taxId === undefined ? {} : { supplierTaxId: data.taxId }),
    ...(data.due === undefined ? {} : { dueDate: data.due }),
    ...(data.order === undefined ? {} : { purchaseOrder: data.order }),
    ...(data.discount === undefined ? {} : { discount }),
    ...(tax === undefined ? {} : { tax }),
  };
  for (const [index, row] of rows.entries()) {
    Object.assign(values, { [`lines.${index}.description`]: row.description, [`lines.${index}.quantity`]: row.quantity, [`lines.${index}.unitPrice`]: row.price, [`lines.${index}.amount`]: row.amount });
  }
  return { pages, values };
}

export interface Order {
  buyer: string;
  supplier: string;
  number: string;
  date: string;
  currency: string;
  lines: readonly (readonly [string, number, number])[];
  isSpanish?: boolean;
}

export function order(data: Order): Written {
  const style = data.isSpanish === true ? "es" : "en";
  const date = DATES[data.isSpanish === true ? "spanish" : "classic"];
  const rows = data.lines.map(([description, quantity, price]) => ({ description, quantity, price, amount: round(quantity * price) }));
  const total = round(rows.reduce((sum, row) => sum + row.amount, 0));
  const labels = data.isSpanish === true
    ? { title: "ORDEN DE COMPRA", buyer: "Comprador", supplier: "Proveedor", number: "Orden de compra No", date: "Fecha", currency: "Moneda", header: ["Concepto", "Cant", "Precio unitario", "Importe"] }
    : { title: "PURCHASE ORDER", buyer: "Buyer", supplier: "Supplier", number: "PO number", date: "Date", currency: "Currency", header: ["Description", "Qty", "Unit price", "Amount"] };
  const page: Row[] = [
    labels.title,
    `${labels.buyer}: ${data.buyer}`,
    `${labels.supplier}: ${data.supplier}`,
    `${labels.number}: ${data.number}`,
    `${labels.date}: ${date(data.date)}`,
    `${labels.currency}: ${data.currency}`,
    labels.header,
    ...rows.map((row) => [row.description, String(row.quantity), amount(row.price, style), amount(row.amount, style)]),
    ["Total", amount(total, style)],
  ];
  const values: Values = { buyer: data.buyer, supplier: data.supplier, number: data.number, date: data.date, currency: data.currency, total };
  for (const [index, row] of rows.entries()) {
    Object.assign(values, { [`lines.${index}.description`]: row.description, [`lines.${index}.quantity`]: row.quantity, [`lines.${index}.unitPrice`]: row.price, [`lines.${index}.amount`]: row.amount });
  }
  return { pages: [page], values };
}

export interface Form {
  name: string;
  phone: string;
  email?: string;
  address?: string;
  date?: string;
  boxes: { deepCleaning: boolean; windows: boolean; carpet: boolean; pets: boolean };
  notes?: string;
  isSpanish?: boolean;
}

export function form(data: Form): Written {
  const spanish = data.isSpanish === true;
  const mark = (value: boolean): string => (value ? "[X]" : "[ ]");
  const names = spanish
    ? { deepCleaning: "Limpieza profunda", windows: "Ventanas", carpet: "Alfombra", pets: "Mascotas" }
    : { deepCleaning: "Deep cleaning", windows: "Windows", carpet: "Carpet", pets: "Pets" };
  const page: Row[] = [
    spanish ? "SOLICITUD DE SERVICIO" : "SERVICE REQUEST FORM",
    `${spanish ? "Nombre" : "Name"}: ${data.name}`,
    `${spanish ? "Teléfono" : "Phone"}: ${data.phone}`,
    ...(data.email === undefined ? [] : [`${spanish ? "Correo" : "Email"}: ${data.email}`]),
    ...(data.address === undefined ? [] : [`${spanish ? "Dirección" : "Address"}: ${data.address}`]),
    ...(data.date === undefined ? [] : [`${spanish ? "Fecha preferida" : "Preferred date"}: ${(spanish ? DATES.spanish : DATES.classic)(data.date)}`]),
    ...(Object.keys(names) as (keyof typeof names)[]).map((key) => `${mark(data.boxes[key])} ${names[key]}`),
    ...(data.notes === undefined ? [] : [`${spanish ? "Notas" : "Notes"}: ${data.notes}`]),
  ];
  const values: Values = {
    name: data.name,
    phone: data.phone,
    ...(data.email === undefined ? {} : { email: data.email }),
    ...(data.address === undefined ? {} : { address: data.address }),
    ...(data.date === undefined ? {} : { preferredDate: data.date }),
    ...data.boxes,
    ...(data.notes === undefined ? {} : { notes: data.notes }),
  };
  return { pages: [page], values };
}

export interface Contract {
  provider: string;
  client: string;
  number: string;
  start: string;
  end: string;
  renews: boolean;
  fee: number;
  currency: string;
  noticeDays?: number;
  renewalMonths?: number;
  isSpanish?: boolean;
  /** How the dates are written instead. */
  written?: readonly [string, string];
}

export function contract(data: Contract): Written {
  const spanish = data.isSpanish === true;
  const date = spanish ? DATES.spanish : DATES.classic;
  const [start, end] = data.written ?? [date(data.start), date(data.end)];
  const page: Row[] = [
    spanish ? "CONTRATO DE SERVICIOS" : "SERVICE AGREEMENT",
    `${spanish ? "Contrato No" : "Agreement No"}: ${data.number}`,
    `${spanish ? "Proveedor" : "Provider"}: ${data.provider}`,
    `${spanish ? "Cliente" : "Client"}: ${data.client}`,
    `${spanish ? "Fecha de inicio" : "Start date"}: ${start}`,
    `${spanish ? "Fecha de término" : "End date"}: ${end}`,
    data.renews
      ? spanish
        ? "Este contrato se renueva automáticamente al terminar."
        : "This agreement renews automatically at the end of its term."
      : spanish
        ? "Este contrato no se renueva al terminar."
        : "This agreement does not renew automatically.",
    ...(data.renewalMonths === undefined ? [] : [`${spanish ? "Plazo de renovación (meses)" : "Renewal term (months)"}: ${data.renewalMonths}`]),
    ...(data.noticeDays === undefined ? [] : [`${spanish ? "Preaviso (días)" : "Notice period (days)"}: ${data.noticeDays}`]),
    `${spanish ? "Cuota" : "Monthly fee"}: ${amount(data.fee, spanish ? "es" : "en")} ${data.currency}`,
  ];
  const values: Values = {
    provider: data.provider,
    client: data.client,
    number: data.number,
    startDate: data.start,
    endDate: data.end,
    autoRenews: data.renews,
    amount: data.fee,
    currency: data.currency,
    ...(data.noticeDays === undefined ? {} : { noticeDays: data.noticeDays }),
    ...(data.renewalMonths === undefined ? {} : { renewalMonths: data.renewalMonths }),
  };
  return { pages: [page], values };
}

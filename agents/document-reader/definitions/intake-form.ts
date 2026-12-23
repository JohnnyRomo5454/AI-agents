import { defineDocument, type FieldSpec } from "@ai-agents/documents";

export interface IntakeForm {
  name: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  preferredDate: string | null;
  deepCleaning: boolean | null;
  windows: boolean | null;
  carpet: boolean | null;
  pets: boolean | null;
  notes: string | null;
}

const box = (description: string, labels: string[]): FieldSpec => ({ kind: "checkbox", description: `Box of "${description}": give the mark, such as [X] or [ ]`, labels });

export const intakeForm = defineDocument<IntakeForm>({
  type: "intake-form",
  version: 1,
  description: "A form that a customer fills in to ask for a service, with boxes to mark, sometimes by hand",
  fields: {
    name: { kind: "text", description: "Name of the customer", labels: ["name", "nombre"] },
    phone: { kind: "code", description: "Phone", labels: ["phone", "teléfono", "tel"] },
    email: { kind: "code", description: "Email", optional: true, labels: ["email", "e-mail", "correo"] },
    address: { kind: "text", description: "Address", optional: true, labels: ["address", "dirección", "domicilio"] },
    preferredDate: { kind: "date", description: "Day they would like", optional: true, labels: ["preferred date", "fecha preferida"] },
    deepCleaning: box("Deep cleaning", ["deep cleaning", "limpieza profunda"]),
    windows: box("Windows", ["windows", "ventanas"]),
    carpet: box("Carpet", ["carpet", "alfombra"]),
    pets: box("Pets at home", ["pets", "mascotas"]),
    notes: { kind: "text", description: "Comments, often written by hand", optional: true, labels: ["notes", "comments", "notas", "comentarios"] },
  },
  rules: [
    { id: "phone", fields: ["phone"], check: ({ phone }) => phone === null || /^\+?[\d\s().-]{7,20}$/.test(phone) || "That is not a phone number" },
    { id: "email", fields: ["email"], check: ({ email }) => email === null || /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(email) || "That is not an email" },
  ],
  // The same person can ask twice for the same thing: the same file is already recognized.
  duplicateKey: () => null,
});

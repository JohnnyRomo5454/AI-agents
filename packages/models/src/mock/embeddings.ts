import { AppError, type EmbeddingProvider, type EmbeddingResult } from "@ai-agents/contracts";
import { fold } from "@ai-agents/core";

/** Words that count as the same one. The first of each group represents the rest. */
const SYNONYMS: readonly (readonly string[])[] = [
  ["price", "prices", "cost", "costs", "rate", "fee", "precio", "precios", "costo", "costos", "cuesta", "cuestan", "tarifa", "vale"],
  ["schedule", "hours", "open", "opening", "close", "horario", "horarios", "abren", "abierto", "cierran"],
  ["appointment", "booking", "book", "reservation", "reserve", "cita", "citas", "reserva", "reservar", "agendar"],
  ["refund", "refunds", "reimbursement", "reembolso", "reembolsos", "devolucion", "devoluciones"],
  ["cancel", "cancellation", "cancelar", "cancelacion", "anular"],
  ["cleaning", "clean", "limpieza", "limpiar"],
  ["payment", "pay", "pago", "pagos", "pagar"],
  ["guarantee", "warranty", "garantia"],
  ["house", "home", "casa", "hogar"],
];

/** They appear in every text, so they would make all of them look alike. */
const STOP_WORDS = new Set(
  "a an and are at be by can do does for from how i in is it my of on or that the this to we what when which with you your al como con cual cuando de del el en es esta la las lo los me mi o para por que se son su tu un una y".split(
    " ",
  ),
);

const WORD_WEIGHT = 1;
const GRAM_WEIGHT = 0.5;

/** FNV-1a: the same text gives the same number in any machine and version. */
function hash(text: string): number {
  let value = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(text)) value = Math.imul(value ^ byte, 0x01000193) >>> 0;
  return value;
}

const grams = (word: string): string[] => {
  const padded = `<${word}>`;
  return Array.from({ length: Math.max(0, padded.length - 2) }, (_, start) => padded.slice(start, start + 3));
};

/**
 * Embeddings without a network: words and pieces of words, counted in a vector.
 *
 * Its limit: it compares how texts are written, not what they mean. Beyond a short list of synonyms,
 * two ways to say the same thing with other words look different, and "we open" looks like "we do not open".
 * Good to prove that search works; useless to measure how good search is.
 */
export class MockEmbeddings implements EmbeddingProvider {
  readonly name = "mock";
  readonly model: string;
  readonly dimensions: number;
  readonly #canonical: ReadonlyMap<string, string>;

  constructor(options: { dimensions?: number; synonyms?: readonly (readonly string[])[] } = {}) {
    this.dimensions = options.dimensions ?? 256;
    if (!Number.isInteger(this.dimensions) || this.dimensions < 8) {
      throw new AppError("invalid_input", "MockEmbeddings: dimensions must be an integer >= 8");
    }
    this.model = `mock-ngrams-${this.dimensions}`;
    this.#canonical = new Map(
      [...SYNONYMS, ...(options.synonyms ?? [])].flatMap((group) => group.map((word) => [fold(word), fold(group[0] ?? word)])),
    );
  }

  async embed(texts: readonly string[], _purpose: "document" | "query"): Promise<EmbeddingResult> {
    // The usual rough estimate: four characters per token.
    return { vectors: texts.map((text) => this.#vector(text)), inputTokens: texts.reduce((total, text) => total + Math.ceil(text.length / 4), 0) };
  }

  #vector(text: string): number[] {
    if (text.trim() === "") throw new AppError("invalid_input", "An empty text has no embedding");
    const vector = new Array<number>(this.dimensions).fill(0);
    const add = (feature: string, weight: number): void => {
      const value = hash(feature);
      const position = value % this.dimensions;
      // Half of the features subtract, so collisions cancel out instead of making texts look alike.
      vector[position] = (vector[position] ?? 0) + (value & 0x40000000 ? -weight : weight);
    };

    const words = fold(text).match(/[\p{L}\p{N}]+/gu) ?? [];
    const meaningful = words.filter((word) => !STOP_WORDS.has(word));
    for (const word of meaningful.length > 0 ? meaningful : words) {
      const canonical = this.#canonical.get(word) ?? word;
      add(`word:${canonical}`, WORD_WEIGHT);
      for (const gram of grams(canonical)) add(`gram:${gram}`, GRAM_WEIGHT);
    }

    const length = Math.hypot(...vector);
    if (length === 0) {
      // "???" has no words, and still needs a vector that can be compared.
      add(`text:${text}`, 1);
      return vector;
    }
    return vector.map((value) => value / length);
  }
}

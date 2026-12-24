import { serve, type Fixture } from "./serve.ts";

export const words = (text: string): string[] => text.toLowerCase().match(/\p{L}+/gu) ?? [];

/** A small local rule in place of the model: texts that share words get vectors that are close. */
export function vectorOf(text: string, dimensions: number): number[] {
  const vector = Array.from({ length: dimensions }, () => 0.001);
  for (const word of words(text)) {
    const place = [...word].reduce((sum, letter) => (sum * 31 + (letter.codePointAt(0) ?? 0)) % dimensions, 7);
    vector[place] = (vector[place] ?? 0) + 1;
  }
  return vector;
}

/** A `fetch` for the embedding endpoints, which answers about whatever texts it is asked. */
export const embeddingFetch =
  (textsOf: (body: unknown) => string[], answerOf: (texts: string[]) => Fixture): typeof fetch =>
  (url, init) =>
    serve(answerOf(textsOf(JSON.parse(init?.body as string) as unknown)), { chunk: 4096 })(url, init);

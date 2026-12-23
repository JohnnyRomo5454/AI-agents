import type { ChannelCapabilities } from "@ai-agents/contracts";

/** For a channel, or a message, that cannot have buttons: the customer answers with the word or the number. */
export const numberedList = (options: readonly string[]): string => options.map((option, index) => `${index + 1}. ${option}`).join("\n");

export const withList = (text: string, options: readonly string[]): string => (options.length === 0 ? text : `${text}\n\n${numberedList(options)}`);

/** Where to cut, best first: a paragraph, a line, the end of a sentence, a space. */
const BREAKS = [/\n\n/g, /\n/g, /[.!?…]\s/g, /\s/g];

/** Pieces of at most `max` characters, cut where a person would. Nothing is lost but the spaces at each cut. */
export function splitText(text: string, max: number): string[] {
  const pieces: string[] = [];
  let rest = text.trim();
  while (rest.length > max) {
    const window = rest.slice(0, max + 1);
    let cut = 0;
    for (const pattern of BREAKS) {
      for (const match of window.matchAll(pattern)) {
        const end = match.index + match[0].trimEnd().length;
        if (end > 0 && end <= max) cut = end;
      }
      // A cut near the start would leave many tiny messages.
      if (cut > max / 2) break;
    }
    if (cut === 0) cut = max;
    // Never in the middle of a character that takes two units, such as an emoji.
    if (/[\uD800-\uDBFF]/.test(rest.charAt(cut - 1))) cut--;
    pieces.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  if (rest !== "") pieces.push(rest);
  return pieces;
}

export interface Piece {
  text: string;
  options?: string[];
}

/** The messages that one answer becomes in a channel. The options go with the last one, and fit also as a list. */
export function splitForChannel(text: string, options: readonly string[], { maxTextLength }: ChannelCapabilities): Piece[] {
  const room = options.length === 0 ? maxTextLength : maxTextLength - numberedList(options).length - 2;
  const pieces: Piece[] = splitText(text, room).map((piece) => ({ text: piece }));
  const last = pieces.at(-1);
  if (last !== undefined && options.length > 0) last.options = [...options];
  return pieces;
}
